"""Coach tests. No network: `coach._llm` is replaced by FakeLLM, so only our prompts and cleanup run."""

import asyncio
from typing import get_args

from app import coach
from app.models import (
    Background,
    Icebreaker,
    Intent,
    JobAd,
    JobAdPoints,
    JobAdScore,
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


def sugg(*points, field="headline"):
    return SuggestionOut(field=field, text="new text", points=[JobAdPoints(job_ad_id=i, points=p) for i, p in points])


def result(suggestions, scores):
    return ProfileResult(summary=SUMMARY, suggestions=suggestions, scores=[JobAdScore(job_ad_id=i, before=b) for i, b in scores])


def match(person_id):
    ice = Icebreaker(common="bikes", starters=["a", "b", "c"], note_draft="Hi!")
    return MatchOut(person_id=person_id, reason="fits", icebreaker=ice)


def brief(id, intent="networker", **kw):
    return PersonBrief(
        id=id, name=f"P{id}", intent=intent, background=[], summary=SUMMARY, job_ad=None, scores=[], is_sample=False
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


def test_clean_profile_clamps_before_scores_and_points():
    r = result([sugg((2, -5)), sugg((3, 250))], [(2, -10), (3, 150)])
    cleaned = coach.clean_profile(r, [2, 3], "job_seeker")
    assert [(s.job_ad_id, s.before) for s in cleaned.scores] == [(2, 0), (3, 100)]
    assert [p.points for s in cleaned.suggestions for p in s.points] == [0, 0]  # 100 before leaves no room


def test_clean_profile_drops_unknown_job_ads_and_points_without_a_score():
    r = result([sugg((2, 10), (99, 10), (3, 10))], [(2, 40), (99, 40)])
    cleaned = coach.clean_profile(r, [2, 3], "job_seeker")
    assert [s.job_ad_id for s in cleaned.scores] == [2]
    assert [p.job_ad_id for p in cleaned.suggestions[0].points] == [2]


def test_clean_profile_keeps_the_first_score_per_job_ad():
    cleaned = coach.clean_profile(result([], [(2, 40), (2, 90)]), [2], "job_seeker")
    assert [(s.job_ad_id, s.before) for s in cleaned.scores] == [(2, 40)]


def test_clean_profile_scales_points_down_to_fit_under_100():
    r = result([sugg((2, 30)), sugg((2, 40))], [(2, 50)])
    cleaned = coach.clean_profile(r, [2], "job_seeker")
    points = [s.points[0].points for s in cleaned.suggestions]
    assert points == [21, 28]  # 30 * 50 // 70, 40 * 50 // 70
    assert 50 + sum(points) <= 100


def test_clean_profile_leaves_points_alone_when_they_fit():
    r = result([sugg((2, 12)), sugg((2, 20))], [(2, 48)])
    cleaned = coach.clean_profile(r, [2], "job_seeker")
    assert [s.points[0].points for s in cleaned.suggestions] == [12, 20]


def test_clean_profile_scales_each_job_ad_on_its_own():
    r = result([sugg((2, 40), (3, 40))], [(2, 80), (3, 10)])
    cleaned = coach.clean_profile(r, [2, 3], "job_seeker")
    assert [(p.job_ad_id, p.points) for p in cleaned.suggestions[0].points] == [(2, 20), (3, 40)]


def test_clean_profile_gives_no_scores_to_anyone_but_job_seekers():
    for intent in ("recruiter", "partner_seeker", "networker"):
        cleaned = coach.clean_profile(result([sugg((2, 10))], [(2, 50)]), [2], intent)
        assert cleaned.scores == []
        assert cleaned.suggestions[0].points == []
        assert cleaned.summary == SUMMARY


def test_clean_profile_keeps_at_most_5_suggestions():
    r = ProfileResult.model_construct(summary=SUMMARY, suggestions=[sugg(field="about")] * 7, scores=[])
    assert len(coach.clean_profile(r, [], "networker").suggestions) == 5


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


def test_build_profile_cleans_scores_for_a_job_seeker(monkeypatch):
    llm = fake_llm(monkeypatch, result([sugg((2, 20), (99, 5))], [(2, 90), (99, 50)]))
    ads = [JobAd(id=2, text="Bike mechanic at BikeCo")]
    out = asyncio.run(coach.build_profile(form(), None, ["Ich suche einen Job"], ads))
    assert [(s.job_ad_id, s.before) for s in out.scores] == [(2, 90)]
    assert [(p.job_ad_id, p.points) for p in out.suggestions[0].points] == [(2, 10)]
    assert llm.effort == "medium" and llm.schema is ProfileResult
    assert "[job ad id 2]\nBike mechanic at BikeCo" in llm.prompt()
    assert "Ich suche einen Job" in llm.prompt()


def test_build_profile_gives_a_networker_no_scores_and_no_job_ads(monkeypatch):
    llm = fake_llm(monkeypatch, result([sugg((2, 20))], [(2, 50)]))
    ads = [JobAd(id=2, text="Bike mechanic at BikeCo")]
    out = asyncio.run(coach.build_profile(form(intent="networker"), None, [], ads))
    assert out.scores == [] and out.suggestions[0].points == []
    assert "Bike mechanic at BikeCo" not in llm.prompt()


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
