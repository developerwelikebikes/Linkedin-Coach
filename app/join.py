"""Join flow: the Join form, then scrape + Coach questions in the background; GET /api/me."""

import asyncio
import logging
from datetime import datetime, timezone

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Response

from app import coach, db, scrapers
from app.models import JoinForm

router = APIRouter()
log = logging.getLogger(__name__)

SCRAPE_TIMEOUT = 30  # seconds; after that the Coach goes on without LinkedIn
FALLBACK_QUESTIONS = [
    "What are you hoping to find at this event?",
    "What's something from your work that you're proud of?",
]
# When the Coach thinks the profile already says enough, still ask one easy question.
NO_QUESTIONS_DEFAULT = "What are you currently building?"


def _ended(ends_at: str) -> bool:
    if not ends_at:
        return False
    end = datetime.fromisoformat(ends_at)
    if end.tzinfo is None:
        end = end.replace(tzinfo=timezone.utc)
    return end < datetime.now(timezone.utc)


@router.post("/api/events/{event_id}/join")
def join(event_id: int, form: JoinForm, response: Response, background_tasks: BackgroundTasks):
    with db.transaction() as data:
        event = db.event(data, event_id)
        if event is None:
            raise HTTPException(status_code=404, detail="Event not found")
        if _ended(event["ends_at"]):
            raise HTTPException(status_code=409, detail="This event has ended")
        person = db.add_person(
            data,
            event_id=event_id,
            name=form.name,
            intent=form.intent,
            background=form.background,
            job_ad=form.job_ad,
            linkedin_url=form.linkedin_url,
            status="scraping",
        )
        person_id, token = person["id"], person["token"]
    db.set_login_cookie(response, token)
    background_tasks.add_task(get_to_know, person_id, form)
    return {"id": person_id, "status": "scraping"}


async def get_to_know(person_id: int, form: JoinForm) -> None:
    """Scrape LinkedIn, then get the Coach's questions. Every failure has a fallback,
    so the person always reaches `asking`."""
    profile = None
    if form.linkedin_url:
        try:
            profile = await asyncio.wait_for(scrapers.scrape_linkedin(form.linkedin_url), SCRAPE_TIMEOUT)
        except Exception:
            log.exception("LinkedIn scrape failed or timed out for person %s", person_id)
    with db.transaction() as data:
        person = db.person(data, person_id)
        if person is None:
            return  # they left meanwhile
        person["linkedin"] = profile.model_dump() if profile else None

    try:
        questions = await coach.ask_questions(form, profile)
    except Exception:
        log.exception("ask_questions failed for person %s; using fallback questions", person_id)
        questions = FALLBACK_QUESTIONS
    with db.transaction() as data:
        person = db.person(data, person_id)
        if person is None:
            return
        person["questions"] = list(questions) or [NO_QUESTIONS_DEFAULT]
        person["status"] = "asking"


@router.get("/api/me")
def me(person: dict = Depends(db.current_person)):
    return {k: person[k] for k in ("id", "event_id", "name", "intent", "background", "status", "questions")}
