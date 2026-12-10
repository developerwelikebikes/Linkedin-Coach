import pytest

from app import coach, db, matching
from tests.conftest import fake_build_profile
from tests.test_join import HANS, make_event, stored_person

ANNA = {"name": "Anna", "intent": "recruiter", "job_ad": "Bike mechanic at BikeCo", "consent": True}


def join_as(client, body):
    """Join the event; the client's cookie is now this person's. Returns their id."""
    return client.post("/api/events/1/join", json=body).json()["id"]


def suggestions_of(person_id):
    with db.read() as data:
        return [dict(s) for s in data["suggestions"] if s["person_id"] == person_id]


@pytest.mark.parametrize(
    "intent, with_recruiter, scores",
    [
        ("job_seeker", True, [{"job_ad_id": 1, "before": 50}]),
        ("job_seeker", False, []),
        ("networker", True, []),
    ],
)
def test_answering_ends_ready_with_summary_and_suggestions(client, intent, with_recruiter, scores):
    make_event()
    if with_recruiter:
        join_as(client, ANNA)
    me = join_as(client, {**HANS, "intent": intent})
    r = client.post("/api/me/answers", json={"answers": ["  A bike mechanic job  "]})
    assert r.status_code == 200
    assert r.json() == {"status": "thinking"}

    person = stored_person(me)
    assert person["status"] == "ready"
    assert person["answers"] == ["A bike mechanic job"]
    assert person["summary"]["looking_for"] == "A bike mechanic job"
    assert person["summary_before"]["headline"] == "Mechanic"  # as the Coach wrote it
    assert person["summary"]["headline"] == "Hans | sharper headline"  # with every Suggestion accepted
    assert person["scores"] == scores
    points = [{"job_ad_id": 1, "points": 15}] if with_recruiter else []
    assert suggestions_of(me)[0] == {
        "id": 1,
        "person_id": me,
        "field": "headline",
        "text": "Hans | sharper headline",
        "points": points,
        "state": "accepted",
    }
    assert [s["id"] for s in suggestions_of(me)] == [1, 2]


def test_my_own_job_ad_is_never_scored_against(client, monkeypatch):
    seen = []

    async def recording(form, profile, answers, job_ads):
        seen.extend(j.id for j in job_ads)
        return await fake_build_profile(form, profile, answers, job_ads)

    monkeypatch.setattr(coach, "build_profile", recording)
    make_event()
    other = join_as(client, ANNA)
    join_as(client, {**ANNA, "name": "Bob", "job_ad": "Sales lead at Radhaus"})
    client.post("/api/me/answers", json={"answers": ["Hiring a mechanic"]})
    assert seen == [other]


def test_answering_when_not_asking_is_409(client):
    make_event()
    join_as(client, HANS)
    assert client.post("/api/me/answers", json={"answers": ["Hi"]}).status_code == 200
    assert client.post("/api/me/answers", json={"answers": ["Again"]}).status_code == 409


@pytest.mark.parametrize("answers", [["a", "b", "c"], [], ["   "], ["x" * 1001]])
def test_bad_answers_are_422(client, answers):
    make_event()
    join_as(client, HANS)
    assert client.post("/api/me/answers", json={"answers": answers}).status_code == 422


def test_more_answers_than_questions_is_422(client, monkeypatch):
    async def one_question(form, profile):
        return ["Just one?"]

    monkeypatch.setattr(coach, "ask_questions", one_question)
    make_event()
    me = join_as(client, HANS)
    assert client.post("/api/me/answers", json={"answers": ["a", "b"]}).status_code == 422
    assert stored_person(me)["status"] == "asking"


def test_answers_without_cookie_is_401(client):
    make_event()
    assert client.post("/api/me/answers", json={"answers": ["Hi"]}).status_code == 401


def test_failing_build_profile_still_ends_ready_with_form_summary(client, monkeypatch):
    async def broken(*args):
        raise RuntimeError("OpenAI is down")

    monkeypatch.setattr(coach, "build_profile", broken)
    make_event()
    me = join_as(client, {**HANS, "linkedin_url": None})
    client.post("/api/me/answers", json={"answers": ["A bike mechanic job"]})
    person = stored_person(me)
    assert person["status"] == "ready"
    assert person["summary"] == {
        "headline": "Job seeker",
        "company": "",
        "about": "",
        "interests": [],
        "looking_for": "A bike mechanic job",
    }
    assert person["scores"] == []
    assert suggestions_of(me) == []


def test_matches_are_recomputed_for_my_event(client, monkeypatch):
    calls = []

    async def recorder(event_id):
        calls.append(event_id)

    monkeypatch.setattr(matching, "recompute_matches", recorder)
    make_event()
    join_as(client, HANS)
    client.post("/api/me/answers", json={"answers": ["Hi"]})
    assert calls == [1]


def test_person_who_left_during_the_profile_step_is_not_recreated(client, monkeypatch):
    async def leaves_meanwhile(form, profile, answers, job_ads):
        with db.transaction() as data:
            db.delete_person(data, 1)
        return await fake_build_profile(form, profile, answers, job_ads)

    monkeypatch.setattr(coach, "build_profile", leaves_meanwhile)
    make_event()
    join_as(client, HANS)
    client.post("/api/me/answers", json={"answers": ["Hi"]})
    with db.read() as data:
        assert data["people"] == [] and data["suggestions"] == []
