import pytest

from app import coach, db, matching
from tests.conftest import fake_build_profile
from tests.test_join import HANS, stored_person

def join_as(client, body):
    """Join the event; the client's cookie is now this person's. Returns their id."""
    return client.post("/api/join", json=body).json()["id"]


def suggestions_of(person_id):
    with db.read() as data:
        return [dict(s) for s in data["suggestions"] if s["person_id"] == person_id]


@pytest.mark.parametrize("intent", ["job_seeker", "networker"])
def test_answering_ends_ready_with_summary_suggestions_and_a_score(client, intent):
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
    assert person["score"] == 50  # everyone gets one, not only Job seekers
    assert person["event_id"] is None
    assert suggestions_of(me)[0] == {
        "id": 1,
        "person_id": me,
        "field": "headline",
        "text": "Hans | sharper headline",
        "points": 15,
        "state": "accepted",
    }
    assert [s["id"] for s in suggestions_of(me)] == [1, 2]


def test_answering_when_not_asking_is_409(client):
    join_as(client, HANS)
    assert client.post("/api/me/answers", json={"answers": ["Hi"]}).status_code == 200
    assert client.post("/api/me/answers", json={"answers": ["Again"]}).status_code == 409


@pytest.mark.parametrize("answers", [["a", "b", "c"], [], ["   "], ["x" * 1001]])
def test_bad_answers_are_422(client, answers):
    join_as(client, HANS)
    assert client.post("/api/me/answers", json={"answers": answers}).status_code == 422


def test_answers_without_cookie_is_401(client):
    assert client.post("/api/me/answers", json={"answers": ["Hi"]}).status_code == 401


def test_failing_build_profile_still_ends_ready_with_form_summary(client, monkeypatch):
    async def broken(*args):
        raise RuntimeError("OpenAI is down")

    monkeypatch.setattr(coach, "build_profile", broken)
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
    assert person["score"] is None  # the form-based Summary is never scored
    assert suggestions_of(me) == []


def test_no_matches_before_an_event_is_picked(client, monkeypatch):
    calls = []

    async def recorder(event_id):
        calls.append(event_id)

    monkeypatch.setattr(matching, "recompute_matches", recorder)
    join_as(client, HANS)
    client.post("/api/me/answers", json={"answers": ["Hi"]})
    assert calls == []


def test_person_who_left_during_the_profile_step_is_not_recreated(client, monkeypatch):
    async def leaves_meanwhile(form, profile, answers):
        with db.transaction() as data:
            db.delete_person(data, 1)
        return await fake_build_profile(form, profile, answers)

    monkeypatch.setattr(coach, "build_profile", leaves_meanwhile)
    join_as(client, HANS)
    client.post("/api/me/answers", json={"answers": ["Hi"]})
    with db.read() as data:
        assert data["people"] == [] and data["suggestions"] == []
