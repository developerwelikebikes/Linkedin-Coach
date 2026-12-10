"""Shared test fixtures.

- `fake_ai`: replaces every OpenAI / scraper call with a fast, deterministic fake.
  Works because the app calls them as `coach.x(...)`, `voice.x(...)`, `scrapers.x(...)`.
- `client`: a TestClient on a fresh, temporary JSON database, with `fake_ai` on.
"""

import asyncio
import os
from collections import defaultdict

import pytest
from fastapi.testclient import TestClient

# Tests must never call OpenAI or Apify with the real keys. app.main runs load_dotenv(), which
# never overrides a variable that already exists, so empty ones here keep a real .env out.
os.environ.update(OPENAI_API_KEY="", APIFY_TOKEN="")

from app import coach, events, scrapers, voice
from app.models import (
    EventItem,
    EventPick,
    Icebreaker,
    LinkedInProfile,
    MatchOut,
    ProfileResult,
    SuggestionOut,
    Summary,
)

FAKE_QUESTIONS = ["What kind of job are you looking for?", "What are you most proud of at work?"]


async def fake_ask_questions(form, profile):
    return list(FAKE_QUESTIONS)


async def fake_build_profile(form, profile, answers):
    summary = Summary(
        headline=profile.headline if profile else form.name,
        company=profile.current_company if profile else "",
        about=profile.about if profile else "",
        interests=["bikes", "tech", "people"],
        looking_for=answers[0] if answers else "",
    )
    suggestions = [
        SuggestionOut(
            field="headline",
            text=f"{form.name} | sharper headline",
            points=15,
        ),
        SuggestionOut(
            field="skills",
            text="Customer service",
            points=10,
        ),
    ]
    return ProfileResult(summary=summary, suggestions=suggestions, score=50)


async def fake_pick_matches(me, others):
    """Recruiters first for a Job seeker (so the demo's Anna comes out #1), then by id."""

    def order(o):
        recruiter_first = me.intent == "job_seeker" and o.intent == "recruiter"
        return (0 if recruiter_first else 1, o.id)

    return [
        MatchOut(
            person_id=o.id,
            reason=f"Fake reason for {o.name}",
            icebreaker=Icebreaker(
                common="You both like bikes",
                starters=["Hi!", "What brings you here?", "How do you know the host?"],
                note_draft=f"Hi {o.name}, great to meet you!",
            ),
        )
        for o in sorted((o for o in others if o.id != me.id), key=order)[:3]
    ]


async def fake_pick_events(me, events):
    return [EventPick(event_id=e.id, reason="Fake reason") for e in events[:2]]


async def fake_scrape_linkedin(url):
    if "linkedin.com/in/" not in url:
        return None
    return LinkedInProfile(full_name="Hans Test", headline="Mechanic", current_company="Radhaus", location="Munich")


FAKE_EVENTS = [
    EventItem(id="e1", title="Bike Tech Meetup", url="https://luma.com/e1", starts_at="2030-01-05T18:00:00+00:00", city="Munich"),
    EventItem(id="e2", title="Career Fair", url="https://luma.com/e2", starts_at="2030-01-10T17:00:00+00:00", city="Munich"),
    EventItem(id="e3", title="Old Meetup", url="https://luma.com/e3", starts_at="2020-01-10T17:00:00+00:00", city="Munich"),
]


async def fake_fetch_events(city, days=30):
    return [e.model_copy(update={"city": city}) for e in FAKE_EVENTS]


async def fake_fetch_luma_event(url):
    """Only luma.com/new-event exists, besides the city list."""
    if scrapers.luma_slug(url) != "new-event":
        return None
    return EventItem(id="new-event", title="New Event", url="https://luma.com/new-event", starts_at="2030-02-01T18:00:00+00:00", city="Munich")


async def fake_transcribe(audio, filename):
    return "fake transcript"


async def fake_speak(text):
    return b"fake-mp3"


async def fake_live_token():
    return "ek_fake"


@pytest.fixture
def fake_ai(monkeypatch):
    monkeypatch.setattr(coach, "ask_questions", fake_ask_questions)
    monkeypatch.setattr(coach, "build_profile", fake_build_profile)
    monkeypatch.setattr(coach, "pick_matches", fake_pick_matches)
    monkeypatch.setattr(coach, "pick_events", fake_pick_events)
    monkeypatch.setattr(scrapers, "scrape_linkedin", fake_scrape_linkedin)
    monkeypatch.setattr(scrapers, "fetch_events", fake_fetch_events)
    monkeypatch.setattr(scrapers, "fetch_luma_event", fake_fetch_luma_event)
    monkeypatch.setattr(events, "_cache", {})  # every test scrapes afresh
    monkeypatch.setattr(events, "_locks", defaultdict(asyncio.Lock))
    monkeypatch.setattr(voice, "transcribe", fake_transcribe)
    monkeypatch.setattr(voice, "speak", fake_speak)
    monkeypatch.setattr(voice, "live_token", fake_live_token)


@pytest.fixture
def db_path(tmp_path, monkeypatch):
    path = tmp_path / "db.json"
    monkeypatch.setenv("DB_PATH", str(path))
    from app import db

    db.init_db()
    return path


@pytest.fixture
def client(db_path, fake_ai):
    from app.main import app

    with TestClient(app) as c:  # runs the lifespan: init_db on the temp file, cleanup loop
        yield c
