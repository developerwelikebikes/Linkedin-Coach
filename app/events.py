"""The event picker, after the profile: public Luma events in a city, the Coach's picks for me first.
Picking one puts me in that event (made on its first pick) and computes everyone's Matches there."""

import asyncio
import logging
import os
import re
import time
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from typing import Literal

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from pydantic import BaseModel, Field, model_validator

from app import coach, db, matching, scrapers
from app.models import EventItem

router = APIRouter()
log = logging.getLogger(__name__)

City = Literal["Munich", "Berlin", "Hamburg", "Cologne", "Frankfurt", "Vienna", "Zurich", "London"]
CACHE_SECONDS = 6 * 3600  # one Luma scrape per city per 6 h, shared by everyone

# ponytail: in memory, so a restart scrapes each city again (about $0.08); keep it in the db file if that matters.
_cache: dict[str, tuple[float, list[EventItem]]] = {}
_locks: dict[str, asyncio.Lock] = defaultdict(asyncio.Lock)  # 20 people opening the list at once = one scrape


def ended(ends_at: str) -> bool:
    if not ends_at:
        return False
    end = datetime.fromisoformat(ends_at)
    if end.tzinfo is None:
        end = end.replace(tzinfo=timezone.utc)
    return end < datetime.now(timezone.utc)


def end_of(e: EventItem) -> str:
    """Luma leaves out the end of some events; count those as 4 hours long."""
    return e.ends_at or (datetime.fromisoformat(e.starts_at) + timedelta(hours=4)).isoformat()


async def city_events(city: str) -> tuple[list[EventItem], str | None]:
    """The city's upcoming Luma events, from the cache when fresh, and an error to show, if any."""
    async with _locks[city]:
        hit = _cache.get(city)
        if hit and time.monotonic() - hit[0] < CACHE_SECONDS:
            return hit[1], None
        try:
            events = await scrapers.fetch_events(city)
        except Exception:
            log.exception("Luma scrape failed for %s", city)
            return [], "Luma is not answering right now. Paste the event's Luma link instead."
        _cache[city] = (time.monotonic(), events)
        return events, None


def _ready(me: dict) -> None:
    if me["status"] != "ready":
        raise HTTPException(status_code=409, detail="The Coach is still writing your profile")


# Words that say an event is good for my Intent, when the Coach can't rank (no AI key, or it failed).
INTENT_WORDS = {
    "job_seeker": ("career", "careers", "job", "jobs", "hiring", "recruiting", "workshop"),
    "recruiter": ("talent", "hiring", "career", "careers", "jobs", "students"),
    "partner_seeker": ("founder", "founders", "startup", "startups", "investor", "investors", "pitch"),
    "networker": ("meetup", "networking", "community", "mixer"),
}
INTENT_REASON = {
    "job_seeker": "good for meeting employers",
    "recruiter": "good for meeting candidates",
    "partner_seeker": "good for meeting founders",
    "networker": "a good crowd to meet",
}
_SKIP = {"and", "the", "with", "for", "from", "who", "your", "our", "at", "in", "of", "to", "a", "an", "&"}
# too common to say an event fits: "Customer service" must not pick every event that mentions "service"
_GENERIC = _SKIP | {
    "service", "services", "customer", "customers", "system", "systems", "management", "skills", "work", "team",
    "teams", "building", "development", "tools", "business", "communication", "event", "events", "networking",
}


def _hit(text: str, term: str) -> str | None:
    """The term itself if the event mentions it, else its first telling word ("E-bike" of "E-bike diagnostics")."""
    if _has(text, term):
        return term
    return next((w for w in re.findall(r"[^\W_][\w-]{2,}", term) if w.lower() not in _GENERIC and _has(text, w)), None)


def _has(text: str, term: str) -> bool:
    """Whole words only: "AI" must not match "trAIning"."""
    return re.search(rf"(?<!\w){re.escape(term)}(?!\w)", text, re.I) is not None


def fallback_picks(me: dict, events: list[EventItem]) -> list[dict]:
    """Up to 5 picks without AI: the event mentions my skills or interests, or fits my Intent.
    Only used when coach.pick_events fails, and never cached, so the Coach is asked again next time."""
    summary, li = me.get("summary") or {}, me.get("linkedin") or {}
    mine = [*summary.get("interests", []), *li.get("top_skills", []), *li.get("skills", []), *li.get("interests", [])]
    mine = [t.strip() for t in mine if isinstance(t, str) and len(t.strip()) > 1 and t.strip().lower() not in _SKIP]
    scored = []
    for e in events:
        text = " ".join([e.title, *e.categories, e.about])
        hits = list(dict.fromkeys(h for h in (_hit(text, t) for t in mine) if h))
        fits = any(_has(text, w) for w in INTENT_WORDS.get(me.get("intent"), ()))
        score = 2 * len(hits) + fits
        if score:
            reason = f"Mentions {', '.join(hits[:3])}" if hits else ""
            if fits:
                why = INTENT_REASON[me["intent"]]
                reason = f"{reason}, and {why}" if reason else why[0].upper() + why[1:]
            scored.append((-score, e.starts_at, {"event_id": e.id, "reason": reason}))
    return [p for *_, p in sorted(scored, key=lambda x: x[:2])][:5]


@router.get("/api/me/events")
async def my_events(city: City = "Munich", me: dict = Depends(db.current_person)):
    _ready(me)
    luma, error = await city_events(city)
    luma = [e for e in luma if not ended(end_of(e))]  # the cache can be 6 h old

    picks = me["event_picks"] if (me["event_picks"] or {}).get("city") == city else None  # cached per city
    if luma and picks is None:
        with db.read() as data:
            brief = db.load_brief(data, me["id"])
        try:
            found = await coach.pick_events(brief, luma)
        except Exception:
            log.exception("pick_events failed for person %s; picking by skills and interests", me["id"])
        else:
            picks = {"city": city, "picks": [p.model_dump() for p in found]}
            with db.transaction() as data:
                if person := db.person(data, me["id"]):
                    person["event_picks"] = picks
    picked = picks["picks"] if picks else fallback_picks(me, luma)
    reasons = {p["event_id"]: p["reason"] for p in picked}
    rank = {p["event_id"]: n for n, p in enumerate(picked)}

    with db.read() as data:
        people = Counter(p["event_id"] for p in data["people"] if p["status"] == "ready")
        ours = [dict(e) for e in data["events"] if not ended(e["ends_at"]) and e["city"].lower() == city.lower()]
    by_luma = {e["luma_id"]: e for e in ours if e.get("luma_id")}
    items = []
    for e in luma:
        here = by_luma.get(e.id)
        items.append({
            "key": e.id, "event_id": here["id"] if here else None, "title": e.title, "url": e.url,
            "starts_at": e.starts_at, "ends_at": e.ends_at, "city": e.city, "cover_url": e.cover_url,
            "venue": e.venue or (here or {}).get("venue", ""),
            "people": people[here["id"]] if here else 0, "reason": reasons.get(e.id),
        })
    listed = {e.id for e in luma}
    for e in ours:  # our events that the Luma list doesn't have (seeded, or opened from a link)
        if e.get("luma_id") not in listed:
            items.append({
                "key": f"event-{e['id']}", "event_id": e["id"], "title": e["name"],
                "url": f"https://luma.com/{e['luma_id']}" if e.get("luma_id") else None,
                "starts_at": e["starts_at"], "ends_at": e["ends_at"], "city": e["city"], "venue": e.get("venue", ""),
                "cover_url": None, "people": people[e["id"]], "reason": None,
            })
    # People here first, then the Coach's picks, then the rest by date.
    items.sort(key=lambda i: (-i["people"], rank.get(i["key"], len(rank)), i["starts_at"]))
    source = "luma" if os.environ.get("APIFY_TOKEN") else "example"
    return {"city": city, "source": source, "error": error, "events": items}


class Pick(BaseModel):
    event_id: int | None = None
    url: str | None = Field(default=None, max_length=300)

    @model_validator(mode="after")
    def one_of_them(self):
        if (self.event_id is None) == (self.url is None):
            raise ValueError("Send an event id or a Luma link")
        if self.url is not None and not scrapers.luma_slug(self.url):
            raise ValueError("That is not a Luma event link")
        return self


@router.post("/api/me/event")
async def pick_event(body: Pick, background: BackgroundTasks, me: dict = Depends(db.current_person)):
    _ready(me)
    if me["event_id"] is not None:
        raise HTTPException(status_code=409, detail="You already picked an event")
    slug = scrapers.luma_slug(body.url) if body.url else None
    found = None
    if slug:
        with db.read() as data:
            known = any(e.get("luma_id") == slug for e in data["events"])
        if not known:
            found = next((e for _, events in _cache.values() for e in events if e.id == slug), None)
        if not known and found is None:
            # ponytail: no rate limit; each new link is one Apify run (about $0.0025). Add one if it's ever abused.
            try:
                found = await scrapers.fetch_luma_event(body.url)
            except Exception:
                log.exception("Luma lookup failed for %s", slug)
                raise HTTPException(status_code=502, detail="Luma is not answering right now. Try again.")
            if found is None:
                raise HTTPException(status_code=404, detail="No public Luma event at this link")

    with db.transaction() as data:
        person = db.person(data, me["id"])
        if person is None or person["event_id"] is not None:
            raise HTTPException(status_code=409, detail="You already picked an event")
        if body.event_id is not None:
            event = db.event(data, body.event_id)
        else:
            event = next((e for e in data["events"] if e.get("luma_id") == slug), None)  # opened by someone meanwhile
            if event is None and found is not None:
                event = {"id": db.next_id(data, "events"), "name": found.title, "city": found.city or "",
                         "starts_at": found.starts_at, "ends_at": end_of(found), "luma_id": found.id, "venue": found.venue}
                if not ended(event["ends_at"]):
                    data["events"].append(event)
        if event is None:
            raise HTTPException(status_code=404, detail="Event not found")
        if ended(event["ends_at"]):
            raise HTTPException(status_code=409, detail="This event has ended")
        person["event_id"] = event["id"]
        out = {k: event[k] for k in ("id", "name", "city", "starts_at", "ends_at")}
    background.add_task(matching.recompute_matches, out["id"])
    return {"event": out}
