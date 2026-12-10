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


def make_event(ends_in=timedelta(hours=48), luma_id=None, city="Munich"):
    """Event 1 (the next free id): ours, already in the app."""
    with db.transaction() as data:
        event_id = db.next_id(data, "events")
        data["events"].append(
            {
                "id": event_id,
                "name": "Demo",
                "city": city,
                "starts_at": db.now_iso(),
                "ends_at": (datetime.now(timezone.utc) + ends_in).isoformat(),
                "luma_id": luma_id,
            }
        )
    return event_id


def stored_person(person_id):
    with db.read() as data:
        return dict(db.person(data, person_id))


def test_join_sets_cookie_and_reaches_asking(client):
    r = client.post("/api/join", json=HANS)
    assert r.status_code == 200
    assert r.json() == {"id": 1, "status": "scraping"}
    cookie = r.headers["set-cookie"].lower()
    assert "token=" in cookie and "httponly" in cookie and "samesite=lax" in cookie

    me = client.get("/api/me").json()  # TestClient runs background tasks before post() returns
    assert me == {
        "id": 1,
        "event_id": None,  # picked after the profile
        "name": "Hans",
        "intent": "job_seeker",
        "background": ["b2c"],
        "status": "asking",
        "questions": FAKE_QUESTIONS,
        "event": None,
    }
    assert len(me["questions"]) == 2
    assert stored_person(1)["linkedin"]["current_company"] == "Radhaus"


def test_join_without_linkedin_skips_the_scrape(client, monkeypatch):
    async def must_not_run(url):
        raise AssertionError("scraped without a LinkedIn link")

    monkeypatch.setattr(scrapers, "scrape_linkedin", must_not_run)
    client.post("/api/join", json={**HANS, "linkedin_url": None})
    assert client.get("/api/me").json()["status"] == "asking"
    assert stored_person(1)["linkedin"] is None


def test_join_without_a_name_takes_it_from_linkedin_else_guest(client):
    form = {"intent": "networker", "linkedin_url": "https://www.linkedin.com/in/hans/", "consent": True}
    client.post("/api/join", json=form)
    assert client.get("/api/me").json()["name"] == "Hans Test"  # the scraped full name
    client.cookies.clear()
    client.post("/api/join", json={**form, "linkedin_url": None})
    assert client.get("/api/me").json()["name"] == "Guest"


def test_recruiter_without_job_ad_is_rejected(client):
    r = client.post("/api/join", json={**HANS, "intent": "recruiter"})
    assert r.status_code == 422


def test_consent_false_is_rejected(client):
    assert client.post("/api/join", json={**HANS, "consent": False}).status_code == 422


def test_me_without_cookie_is_401(client):
    assert client.get("/api/me").status_code == 401


def test_slow_scrape_still_ends_asking(client, monkeypatch):
    async def slow_scrape(url):
        await asyncio.sleep(5)

    monkeypatch.setattr(scrapers, "scrape_linkedin", slow_scrape)
    monkeypatch.setattr(join, "SCRAPE_TIMEOUT", 0.05)
    client.post("/api/join", json=HANS)
    assert client.get("/api/me").json()["status"] == "asking"
    assert stored_person(1)["linkedin"] is None


def test_failing_questions_step_uses_fallback_questions(client, monkeypatch):
    async def broken(form, profile):
        raise RuntimeError("OpenAI is down")

    monkeypatch.setattr(coach, "ask_questions", broken)
    client.post("/api/join", json=HANS)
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
    client.post("/api/join", json=HANS)
    assert client.get("/api/me").json()["questions"] == expected


def test_person_who_left_meanwhile_is_not_recreated(client):
    asyncio.run(join.get_to_know(42, JoinForm(**HANS)))
    with db.read() as data:
        assert data["people"] == []
