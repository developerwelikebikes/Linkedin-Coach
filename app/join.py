"""Join flow: the Join form (no event yet), then scrape + Coach questions in the background; GET /api/me;
the answers, then the Coach's Profile step in the background. The event is picked after that (events.py)."""

import asyncio
import logging
from typing import Annotated

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Response
from pydantic import BaseModel, Field, StringConstraints

from app import coach, db, scrapers
from app.models import JoinForm, LinkedInProfile, ProfileResult, Summary
from app.profile import with_suggestions

router = APIRouter()
log = logging.getLogger(__name__)

SCRAPE_TIMEOUT = 30  # seconds; after that the Coach goes on without LinkedIn
# Used when the Coach fails, and to top its questions up to two: everyone answers exactly two.
FALLBACK_QUESTIONS = [
    "What are you hoping to find at this event?",
    "What's something from your work that you're proud of?",
]


@router.post("/api/join")
def join(form: JoinForm, response: Response, background_tasks: BackgroundTasks):
    with db.transaction() as data:
        person = db.add_person(
            data,
            name=form.name.strip() or "Guest",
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
        if profile and not form.name.strip() and profile.full_name.strip():
            person["name"] = profile.full_name.strip()[:80]

    try:
        questions = await coach.ask_questions(form, profile)
    except Exception:
        log.exception("ask_questions failed for person %s; using fallback questions", person_id)
        questions = FALLBACK_QUESTIONS
    with db.transaction() as data:
        person = db.person(data, person_id)
        if person is None:
            return
        person["questions"] = (list(questions) + [q for q in FALLBACK_QUESTIONS if q not in questions])[:2]
        person["status"] = "asking"


@router.get("/api/me")
def me(person: dict = Depends(db.current_person)):
    out = {k: person[k] for k in ("id", "event_id", "name", "intent", "background", "status", "questions")}
    with db.read() as data:
        event = db.event(data, person["event_id"])
        out["event"] = {k: event[k] for k in ("id", "name", "city", "starts_at", "ends_at")} if event else None
    return out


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
    return ProfileResult(summary=summary, suggestions=[], score=0)


async def build_my_profile(person_id: int) -> None:
    """The Coach's Profile step. A failing Coach falls back to a form-based Summary,
    so the person always reaches `ready`."""
    with db.read() as data:
        me = db.person(data, person_id)
        if me is None:
            return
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

    score = None  # no score when the Coach failed: the form-based Summary was never scored
    try:
        result = await coach.build_profile(form, profile, answers)
        score = result.score
    except Exception:
        log.exception("build_profile failed for person %s; using a form-based Summary", person_id)
        result = fallback_profile(form, profile, answers)

    with db.transaction() as data:
        me = db.person(data, person_id)
        if me is None:
            return  # they left meanwhile
        me["score"] = score
        for s in result.suggestions:
            data["suggestions"].append(
                {
                    "id": db.next_id(data, "suggestions"),
                    "person_id": person_id,
                    "field": s.field,
                    "text": s.text,
                    "points": s.points,
                    "state": "accepted",  # accepted from the start; the person can only deny one (profile.py)
                }
            )
        mine = [s for s in data["suggestions"] if s["person_id"] == person_id]
        me["summary_before"] = result.summary.model_dump()  # as the Coach wrote it; denying falls back to it
        me["summary"] = with_suggestions(me["summary_before"], mine)
        me["status"] = "ready"  # next: they pick their event, which computes their Matches (events.py)
