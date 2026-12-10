"""Leave event / Start over, and deleting every event's data 24 hours after it ends."""

import asyncio
import logging
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, BackgroundTasks, Depends, Response

from app import db, matching

router = APIRouter()
log = logging.getLogger(__name__)

INTERVAL_SECONDS = 600


@router.delete("/api/me", status_code=204)
def leave(response: Response, background: BackgroundTasks, me: dict = Depends(db.current_person)) -> None:
    """Leave event and Start over: delete me and everything that hangs off me."""
    with db.transaction() as data:
        db.delete_person(data, me["id"])
    response.delete_cookie("token")
    if me["event_id"] is not None:
        background.add_task(matching.recompute_matches, me["event_id"])


def _utc(iso: str) -> datetime:
    # ends_at is UTC; a string without an offset would otherwise crash the comparison with `now`.
    dt = datetime.fromisoformat(iso)
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def purge_expired(now: datetime) -> int:
    """Delete every event that ended more than 24 hours before `now`, with all its data, and everyone
    who joined more than 24 hours ago but never picked an event. Returns how many events."""
    cutoff = now - timedelta(hours=24)
    with db.transaction() as data:
        expired = [e["id"] for e in data["events"] if e["ends_at"] and _utc(e["ends_at"]) < cutoff]
        for event_id in expired:
            db.delete_event(data, event_id)
        for p in [p for p in data["people"] if p["event_id"] is None and _utc(p["created_at"]) < cutoff]:
            db.delete_person(data, p["id"])
    return len(expired)


async def loop() -> None:
    """Purge at startup, then every INTERVAL_SECONDS, forever; one failed run doesn't stop it."""
    while True:
        # Called directly, not in a thread: it only holds the lock for a moment, and at startup
        # it finishes before the app takes requests, so it never races a test's setup.
        try:
            purge_expired(datetime.now(timezone.utc))
        except Exception:
            log.exception("Cleanup run failed; trying again in %s s", INTERVAL_SECONDS)
        await asyncio.sleep(INTERVAL_SECONDS)
