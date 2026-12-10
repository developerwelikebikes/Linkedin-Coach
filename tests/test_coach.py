"""Coach tests. No network: `coach._llm` is replaced by FakeLLM, so only our prompts and cleanup run."""

import asyncio
from typing import get_args

from app import coach
from app.models import (
    Background,
    EventItem,
    EventPick,
    EventPicks,
    Icebreaker,
    Intent,
    JoinForm,
    LinkedInProfile,
    Matches,
    MatchOut,
    PersonBrief,
    ProfileResult,
    Questions,
    SuggestionOut,
    Summary,
)

SUMMARY = Summary(headline="Bike mechanic", company="Radhaus", about="", interests=["e-bikes"], looking_for="a job")


class FakeLLM:
    """Stands in for ChatOpenAI: `.with_structured_output(schema).ainvoke(messages)` returns `result`."""

    def __init__(self, result):
        self.result = result
        self.messages = None

    def __call__(self, effort):
        self.effort = effort
        return self

    def with_structured_output(self, schema):
        self.schema = schema
        return self

    async def ainvoke(self, messages):
        self.messages = messages
        return self.result

    def prompt(self):
        return "\n".join(text for _, text in self.messages)


def fake_llm(monkeypatch, result):
    llm = FakeLLM(result)
    monkeypatch.setattr(coach, "_llm", llm)
    return llm


def form(**kw):
    return JoinForm(**({"name": "Hans", "intent": "job_seeker", "consent": True} | kw))


def sugg(points, field="headline"):
    return SuggestionOut(field=field, text="new text", points=points)


def result(suggestions, score):
    return ProfileResult(summary=SUMMARY, suggestions=suggestions, score=score)


def match(person_id):
    ice = Icebreaker(common="bikes", starters=["a", "b", "c"], note_draft="Hi!")
    return MatchOut(person_id=person_id, reason="fits", icebreaker=ice)


def brief(id, intent="networker", **kw):
    return PersonBrief(
        id=id, name=f"P{id}", intent=intent, background=[], summary=SUMMARY, job_ad=None, is_sample=False
    ).model_copy(update=kw)


# ---------- tailoring_for ----------


def headings(text):
    return [line for line in text.splitlines() if line.startswith("## ")]


def test_there_is_one_paragraph_per_background_and_intent():
    assert set(coach.TAILORING) == set(get_args(Background)) | set(get_args(Intent))
    assert set(coach.MATCH_PRIORITIES) == set(get_args(Intent))


def test_tailoring_for_intent_only():
    assert coach.tailoring_for([], "recruiter") == coach.TAILORING["recruiter"]


def test_tailoring_for_returns_exactly_the_paragraphs_that_apply():
    text = coach.tailoring_for(["student", "new_in_germany"], "job_seeker")
    assert headings(text) == ["## Student", "## New in Germany", "## Job seeker"]
    for key in ("student", "new_in_germany", "job_seeker"):
        assert coach.TAILORING[key] in text


# ---------- clean_profile ----------


def test_clean_profile_clamps_the_score_and_points():
    assert coach.clean_profile(result([sugg(-5)], -10)).score == 0
    cleaned = coach.clean_profile(result([sugg(30), sugg(-5)], 140))
    assert cleaned.score == 100
    assert [s.points for s in cleaned.suggestions] == [0, 0]  # 100 before leaves no room


def test_clean_profile_scales_points_down_to_fit_under_100():
    points = [s.points for s in coach.clean_profile(result([sugg(30), sugg(40)], 50)).suggestions]
    assert points == [21, 28]  # 30 * 50 // 70, 40 * 50 // 70
    assert 50 + sum(points) <= 100


def test_clean_profile_leaves_points_alone_when_they_fit():
    assert [s.points for s in coach.clean_profile(result([sugg(12), sugg(20)], 45)).suggestions] == [12, 20]


def test_clean_profile_keeps_at_most_5_suggestions():
    r = ProfileResult.model_construct(summary=SUMMARY, suggestions=[sugg(5, field="about")] * 7, score=40)
    assert len(coach.clean_profile(r).suggestions) == 5


# ---------- clean_matches ----------


def test_clean_matches_drops_unknown_me_and_duplicates_and_keeps_order():
    ms = [match(i) for i in (99, 1, 4, 3, 4, 2)]
    cleaned = coach.clean_matches(ms, allowed_ids={1, 2, 3, 4}, me_id=1)
    assert [m.person_id for m in cleaned] == [4, 3, 2]


def test_clean_matches_keeps_at_most_3():
    cleaned = coach.clean_matches([match(i) for i in (2, 3, 4, 5)], allowed_ids={2, 3, 4, 5}, me_id=1)
    assert [m.person_id for m in cleaned] == [2, 3, 4]


def test_clean_matches_can_return_nothing():
    assert coach.clean_matches([match(1), match(99)], allowed_ids={2}, me_id=1) == []


# ---------- the AI steps, end to end with a fake LLM ----------


def test_ask_questions_strips_drops_empty_and_cuts_to_2(monkeypatch):
    # model_construct skips the model's own cut, so this proves ask_questions cleans up by itself
    llm = fake_llm(monkeypatch, Questions.model_construct(questions=[" Q1? ", "", "   ", "Q2?", "Q3?"]))
    questions = asyncio.run(coach.ask_questions(form(background=["new_in_germany"]), None))
    assert questions == ["Q1?", "Q2?"]
    assert llm.effort == "low" and llm.schema is Questions
    assert coach.TAILORING["new_in_germany"] in llm.prompt()
    assert coach.TAILORING["job_seeker"] in llm.prompt()
    assert coach.TAILORING["student"] not in llm.prompt()
    assert "No LinkedIn profile." in llm.prompt()


def test_ask_questions_sends_the_linkedin_profile(monkeypatch):
    llm = fake_llm(monkeypatch, Questions(questions=[]))
    profile = LinkedInProfile(full_name="Hans Huber", headline="Mechanic at Radhaus")
    assert asyncio.run(coach.ask_questions(form(), profile)) == []
    assert "Mechanic at Radhaus" in llm.prompt()


def test_build_profile_scores_and_cleans(monkeypatch):
    llm = fake_llm(monkeypatch, result([sugg(30), sugg(40)], 50))
    out = asyncio.run(coach.build_profile(form(), None, ["Ich suche einen Job"]))
    assert out.score == 50 and [s.points for s in out.suggestions] == [21, 28]
    assert llm.effort == "medium" and llm.schema is ProfileResult
    assert "Ich suche einen Job" in llm.prompt()
    assert "Profile score" in llm.prompt()


def test_pick_matches_cleans_the_ai_answer(monkeypatch):
    llm = fake_llm(monkeypatch, Matches(matches=[match(1), match(99), match(2)]))
    me = brief(1, intent="job_seeker")
    others = [brief(2, intent="recruiter", job_ad="Bike mechanic at BikeCo"), brief(3)]
    out = asyncio.run(coach.pick_matches(me, others))
    assert [m.person_id for m in out] == [2]
    assert llm.effort == "medium" and llm.schema is Matches
    assert coach.MATCH_PRIORITIES["job_seeker"] in llm.prompt()
    assert "Bike mechanic at BikeCo" in llm.prompt()


def test_pick_matches_with_nobody_else_skips_the_ai(monkeypatch):
    llm = fake_llm(monkeypatch, Matches(matches=[match(2)]))
    assert asyncio.run(coach.pick_matches(brief(1), [])) == []
    assert llm.messages is None


# ---------- Event picks ----------


def event(id):
    return EventItem(id=id, title=f"Event {id}", url=f"https://luma.com/{id}", starts_at="2030-01-05T18:00:00+00:00",
                     categories=["AI"], about="Line one\nline two")


def test_pick_events_keeps_known_events_once_and_at_most_5(monkeypatch):
    picks = [EventPick(event_id=i, reason="fits") for i in ["a", "zz", "a", "b", "c", "d", "e", "f"]]
    llm = fake_llm(monkeypatch, EventPicks.model_construct(picks=picks))
    out = asyncio.run(coach.pick_events(brief(1, intent="job_seeker"), [event(i) for i in "abcdef"]))
    assert [p.event_id for p in out] == ["a", "b", "c", "d", "e"]
    assert llm.effort == "low" and llm.schema is EventPicks
    assert "[a] Event a | 2030-01-05 | AI | Line one line two" in llm.prompt()


def test_pick_events_with_no_events_skips_the_ai(monkeypatch):
    llm = fake_llm(monkeypatch, EventPicks(picks=[]))
    assert asyncio.run(coach.pick_events(brief(1), [])) == []
    assert llm.messages is None
