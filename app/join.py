"""Join flow: the Join form, then scrape + Coach questions in the background; GET /api/me;
the answers, then the Coach's Profile step in the background."""

import asyncio
import logging
from datetime import datetime, timezone
from typing import Annotated

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Response
from pydantic import BaseModel, Field, StringConstraints

from app import coach, db, matching, scrapers
from app.models import JobAd, JoinForm, LinkedInProfile, ProfileResult, Summary
from app.profile import with_suggestions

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


@router.get("/api/events/{event_id}")
def event_info(event_id: int):
    """What the Join screen shows before anyone has a cookie: the event's name and city."""
    with db.read() as data:
        event = db.event(data, event_id)
        if event is None:
            raise HTTPException(status_code=404, detail="Event not found")
        return {"id": event["id"], "name": event["name"], "city": event["city"], "ended": _ended(event["ends_at"])}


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


Answer = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)]


class AnswersBody(BaseModel):
    answers: list[Answer] = Field(min_length=1, max_length=2)


@router.post("/api/me/answers")
def answer(body: AnswersBody, background_tasks: BackgroundTasks, me: dict = Depends(db.current_person)):
    # Check and set the status in one transaction, so a double submit can't start two Profile steps.
    with db.transaction() as data:
        person = db.person(data, me["id"])
        if person is None or person["status"] != "asking":
            raise HTTPException(status_code=409, detail="The Coach isn't waiting for answers")
        if len(body.answers) > len(person["questions"]):
            raise HTTPException(status_code=422, detail="More answers than questions")
        person["answers"] = body.answers
        person["status"] = "thinking"
    background_tasks.add_task(build_my_profile, me["id"])
    return {"status": "thinking"}


def fallback_profile(form: JoinForm, profile: LinkedInProfile | None, answers: list[str]) -> ProfileResult:
    p = profile or LinkedInProfile(full_name=form.name)
    summary = Summary(
        headline=p.headline or form.intent.replace("_", " ").capitalize(),  # "Job seeker"
        company=p.current_company,
        about=p.about,
        interests=p.skills[:3],
        looking_for=answers[0] if answers else "",
    )
    return ProfileResult(summary=summary, suggestions=[], scores=[])


async def build_my_profile(person_id: int) -> None:
    """The Coach's Profile step. A failing Coach falls back to a form-based Summary,
    so the person always reaches `ready`."""
    with db.read() as data:
        me = db.person(data, person_id)
        if me is None:
            return
        event_id = me["event_id"]
        answers = list(me["answers"])
        form = JoinForm(
            name=me["name"],
            background=me["background"],
            intent=me["intent"],
            job_ad=me["job_ad"],
            linkedin_url=me["linkedin_url"],
            consent=True,
        )
        profile = LinkedInProfile.model_validate(me["linkedin"]) if me["linkedin"] else None
        job_ads = [
            JobAd(id=p["id"], text=p["job_ad"])
            for p in data["people"]
            if p["event_id"] == event_id and p["intent"] == "recruiter" and p["id"] != person_id and p["job_ad"]
        ]

    try:
        result = await coach.build_profile(form, profile, answers, job_ads)
    except Exception:
        log.exception("build_profile failed for person %s; using a form-based Summary", person_id)
        result = fallback_profile(form, profile, answers)

    with db.transaction() as data:
        me = db.person(data, person_id)
        if me is None:
            return  # they left meanwhile
        me["scores"] = [s.model_dump() for s in result.scores]
        for s in result.suggestions:
            data["suggestions"].append(
                {
                    "id": db.next_id(data, "suggestions"),
                    "person_id": person_id,
                    "field": s.field,
                    "text": s.text,
                    "points": [p.model_dump() for p in s.points],
                    "state": "accepted",  # accepted from the start; the person can only deny one (profile.py)
                }
            )
        mine = [s for s in data["suggestions"] if s["person_id"] == person_id]
        me["summary_before"] = result.summary.model_dump()  # as the Coach wrote it; denying falls back to it
        me["summary"] = with_suggestions(me["summary_before"], mine)
        me["status"] = "ready"
    await matching.recompute_matches(event_id)
