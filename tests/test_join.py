import asyncio
from datetime import datetime, timedelta, timezone

import pytest

from app import coach, db, join, scrapers
from app.models import JoinForm
from tests.conftest import FAKE_QUESTIONS

HANS = {
    "name": "Hans",
    "background": ["b2c"],
    "intent": "job_seeker",
    "linkedin_url": "https://www.linkedin.com/in/hans/",
    "consent": True,
}


def make_event(ends_in=timedelta(hours=48)):
    with db.transaction() as data:
        data["events"].append(
            {
                "id": 1,
                "name": "Demo",
                "city": "Munich",
                "starts_at": db.now_iso(),
                "ends_at": (datetime.now(timezone.utc) + ends_in).isoformat(),
            }
        )


def stored_person(person_id):
    with db.read() as data:
        return dict(db.person(data, person_id))


def test_event_info_needs_no_cookie(client):
    make_event()
    assert client.get("/api/events/1").json() == {"id": 1, "name": "Demo", "city": "Munich", "ended": False}
    assert client.get("/api/events/9").status_code == 404


def test_join_sets_cookie_and_reaches_asking(client):
    make_event()
    r = client.post("/api/events/1/join", json=HANS)
    assert r.status_code == 200
    assert r.json() == {"id": 1, "status": "scraping"}
    cookie = r.headers["set-cookie"].lower()
    assert "token=" in cookie and "httponly" in cookie and "samesite=lax" in cookie

    me = client.get("/api/me").json()  # TestClient runs background tasks before post() returns
    assert me == {
        "id": 1,
        "event_id": 1,
        "name": "Hans",
        "intent": "job_seeker",
        "background": ["b2c"],
        "status": "asking",
        "questions": FAKE_QUESTIONS,
    }
    assert len(me["questions"]) == 2
    assert stored_person(1)["linkedin"]["current_company"] == "Radhaus"


def test_join_without_linkedin_skips_the_scrape(client, monkeypatch):
    async def must_not_run(url):
        raise AssertionError("scraped without a LinkedIn link")

    monkeypatch.setattr(scrapers, "scrape_linkedin", must_not_run)
    make_event()
    client.post("/api/events/1/join", json={**HANS, "linkedin_url": None})
    assert client.get("/api/me").json()["status"] == "asking"
    assert stored_person(1)["linkedin"] is None


def test_recruiter_without_job_ad_is_rejected(client):
    make_event()
    r = client.post("/api/events/1/join", json={**HANS, "intent": "recruiter"})
    assert r.status_code == 422


def test_consent_false_is_rejected(client):
    make_event()
    assert client.post("/api/events/1/join", json={**HANS, "consent": False}).status_code == 422


def test_unknown_event_is_404(client):
    make_event()
    assert client.post("/api/events/99/join", json=HANS).status_code == 404


def test_ended_event_is_409(client):
    make_event(ends_in=timedelta(minutes=-1))
    assert client.post("/api/events/1/join", json=HANS).status_code == 409


def test_me_without_cookie_is_401(client):
    assert client.get("/api/me").status_code == 401


def test_slow_scrape_still_ends_asking(client, monkeypatch):
    async def slow_scrape(url):
        await asyncio.sleep(5)

    monkeypatch.setattr(scrapers, "scrape_linkedin", slow_scrape)
    monkeypatch.setattr(join, "SCRAPE_TIMEOUT", 0.05)
    make_event()
    client.post("/api/events/1/join", json=HANS)
    assert client.get("/api/me").json()["status"] == "asking"
    assert stored_person(1)["linkedin"] is None


def test_failing_questions_step_uses_fallback_questions(client, monkeypatch):
    async def broken(form, profile):
        raise RuntimeError("OpenAI is down")

    monkeypatch.setattr(coach, "ask_questions", broken)
    make_event()
    client.post("/api/events/1/join", json=HANS)
    me = client.get("/api/me").json()
    assert me["status"] == "asking"
    assert me["questions"] == join.FALLBACK_QUESTIONS


@pytest.mark.parametrize("from_coach, expected", [
    ([], join.FALLBACK_QUESTIONS),
    (["Just one?"], ["Just one?", join.FALLBACK_QUESTIONS[0]]),
    ([join.FALLBACK_QUESTIONS[0]], join.FALLBACK_QUESTIONS),  # no question twice
])
def test_the_coach_always_asks_two_questions(client, monkeypatch, from_coach, expected):
    async def few(form, profile):
        return list(from_coach)

    monkeypatch.setattr(coach, "ask_questions", few)
    make_event()
    client.post("/api/events/1/join", json=HANS)
    assert client.get("/api/me").json()["questions"] == expected


def test_person_who_left_meanwhile_is_not_recreated(client):
    make_event()
    asyncio.run(join.get_to_know(42, JoinForm(**HANS)))
    with db.read() as data:
        assert data["people"] == []
