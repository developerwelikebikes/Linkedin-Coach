"""Recompute every real person's Matches in an event. Task 14."""

import asyncio
import logging

from app import coach, db

log = logging.getLogger(__name__)


async def recompute_matches(event_id: int) -> None:
    with db.read() as data:
        briefs = db.ready_briefs(data, event_id)
    real = [me for me in briefs if not me.is_sample]  # Sample people never open the app
    results = await asyncio.gather(
        *(coach.pick_matches(me, [o for o in briefs if o.id != me.id]) for me in real),
        return_exceptions=True,
    )
    # ponytail: two runs at once means the last write wins; fine at about 20 people.
    with db.transaction() as data:
        alive = {p["id"] for p in data["people"]}  # someone may have left during the AI calls
        for me, result in zip(real, results):
            if isinstance(result, BaseException):
                log.error("pick_matches failed for person %s; keeping old Matches", me.id, exc_info=result)
                continue
            if me.id not in alive:
                continue
            data["matches"] = [m for m in data["matches"] if m["person_id"] != me.id]
            data["matches"] += [
                {"person_id": me.id, "other_id": m.person_id, "rank": rank, "reason": m.reason,
                 "icebreaker": m.icebreaker.model_dump()}
                for rank, m in enumerate((m for m in result if m.person_id in alive), 1)
            ]
