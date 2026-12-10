"""LinkedIn and Luma scrapers: Apify with APIFY_TOKEN, mocks without it.

Call as `scrapers.scrape_linkedin(...)`, `scrapers.fetch_events(...)` so the test fakes apply.
"""

import asyncio
import contextlib
import os
import re
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import httpx

from app.models import EventItem, Experience, LinkedInProfile

LINKEDIN_MOCKS = Path(__file__).resolve().parent.parent / "mocks" / "linkedin"
# The slug is used as a file name, so only letters, digits, "-", "_" and "%" get through (no path tricks).
PROFILE_URL = re.compile(r"(?:https?://)?(?:[\w-]+\.)?linkedin\.com/in/([\w%-]+)/?(?:[?#].*)?", re.IGNORECASE)

APIFY = "https://api.apify.com/v2"
ACTOR = "harvestapi~linkedin-profile-scraper"  # needs no LinkedIn login cookie (ADR 0001); about $0.004 a profile
MODE = "Profile details no email ($4 per 1k)"
MAX_CHARGE_USD = 0.05  # hard spend cap per run
WAIT_SECS = 25  # join.py gives up after 30 s; this leaves time to read and delete the dataset

# Luma, ported from Hans's server/luma.mjs and events.mjs (PR #5). We keep only event facts, never host or guest data.
LUMA_ACTOR = "data_daemon~luma-events-scraper"  # about $0.0015 an event
LUMA_URL = re.compile(r"(?:https?://)?(?:www\.)?(?:lu\.ma|luma\.com)/([\w-]+)/?(?:[?#].*)?", re.IGNORECASE)
LUMA_MAX_EVENTS = 30  # per feed, two feeds: a city costs at most $0.10, once per 6 h (events.py caches it)
# Luma's city name in the local spelling -> the English one the event picker uses
CITY_NAMES = {"münchen": "Munich", "köln": "Cologne", "wien": "Vienna", "zürich": "Zurich", "frankfurt am main": "Frankfurt"}


async def scrape_linkedin(url: str) -> LinkedInProfile | None:
    """One person's own public LinkedIn profile. None = not a LinkedIn profile URL.

    With APIFY_TOKEN: the Apify actor; any failure raises. Without: mocks/linkedin/<slug>.json."""
    found = PROFILE_URL.fullmatch(url.strip())
    if not found:
        return None
    token = os.environ.get("APIFY_TOKEN")
    if token:
        items = await _run_actor(token, ACTOR, {"profileScraperMode": MODE, "queries": [f"https://www.linkedin.com/in/{found[1]}"]})
        if not items:
            raise LookupError("Apify returned no profile (is it public?)")
        return to_profile(items[0])
    # MOCK: tests and offline dev
    path = LINKEDIN_MOCKS / f"{found[1].lower()}.json"
    if not path.exists():
        path = LINKEDIN_MOCKS / "default.json"
    await asyncio.sleep(float(os.environ.get("MOCK_SCRAPE_SECONDS", "15")))  # the real scrape takes ~15 s
    return LinkedInProfile.model_validate_json(path.read_text(encoding="utf-8"))


async def _run_actor(
    token: str, actor: str, actor_input: dict, wait: int = WAIT_SECS, max_charge: float = MAX_CHARGE_USD
) -> list[dict]:
    """Run the actor, read its dataset, then delete the dataset so Apify keeps no copy."""
    async with httpx.AsyncClient(
        base_url=APIFY, headers={"Authorization": f"Bearer {token}"}, timeout=wait + 5
    ) as client:
        r = await client.post(
            f"/acts/{actor}/runs",
            params={"waitForFinish": wait, "maxTotalChargeUsd": max_charge},
            json=actor_input,
        )
        r.raise_for_status()
        run = r.json()["data"]
        dataset = run["defaultDatasetId"]
        try:
            if run["status"] != "SUCCEEDED":
                raise RuntimeError(f"Apify run ended {run['status']}")
            r = await client.get(f"/datasets/{dataset}/items", params={"clean": "true"})
            r.raise_for_status()
            return r.json()
        finally:
            # ponytail: a run still going after `wait` loses its dataset and fails; abort it first if that ever costs.
            with contextlib.suppress(httpx.HTTPError):
                await client.delete(f"/datasets/{dataset}")


def to_profile(p: dict) -> LinkedInProfile:
    """Map the actor's output onto LinkedInProfile.

    The actor leaves out a section (skills, experience, …) when the person has none, and
    sends null for an empty `about`, so every read tolerates both. Interests come in groups; the
    "Top Voices"/"People" groups are people the person follows, not topics, so they are left out
    (as in Hans's server/linkedin.mjs)."""
    jobs = p.get("experience") or []
    current = next((e for e in jobs if not (e.get("endDate") or {}).get("year")), {})  # "Present" has no year
    s = lambda v: (v or "").strip()  # noqa: E731  (live runs send e.g. "Breakthrough Energy ")
    return LinkedInProfile(
        full_name=" ".join(filter(None, [s(p.get("firstName")), s(p.get("lastName"))])),
        headline=s(p.get("headline")),
        about=s(p.get("about")),
        location=s((p.get("location") or {}).get("linkedinText")),
        current_company=s(current.get("companyName")),
        experience=[
            Experience(title=s(e.get("position") or e.get("title")), company=s(e.get("companyName")), years=_years(e))
            for e in jobs
        ],
        skills=[n for n in (s.get("name") if isinstance(s, dict) else s for s in p.get("skills") or []) if n],
        education=[
            ", ".join(filter(None, [e.get("degree"), e.get("fieldOfStudy"), e.get("schoolName") or e.get("title")]))
            for e in p.get("education") or []
        ],
        photo_url=p.get("photo") or (p.get("profilePicture") or {}).get("url"),
        industry=s(_name(p.get("industry"))),
        interests=[
            n for g in p.get("interests") or []
            if str(g.get("interestName") or "").strip().lower() not in PERSON_INTEREST_GROUPS
            for n in (s(_name(e)) for e in g.get("elements") or []) if n
        ][:12],
        top_skills=[s(x) for x in _list(p.get("topSkills")) if s(x)],
        languages=[n for n in (s(_name(x)) for x in p.get("languages") or []) if n],
        certifications=[n for n in (s(_name(x)) for x in p.get("certifications") or []) if n],
        open_to_work=p.get("openToWork") if isinstance(p.get("openToWork"), bool) else None,
        hiring=p.get("hiring") if isinstance(p.get("hiring"), bool) else None,
        profile_url=clean_profile_url(p.get("linkedinUrl") or "")
        or (f"https://www.linkedin.com/in/{p['publicIdentifier']}" if PROFILE_SLUG.fullmatch(str(p.get("publicIdentifier") or "")) else None),
    )


PERSON_INTEREST_GROUPS = {"top voices", "people"}
PROFILE_SLUG = re.compile(r"[\w%-]{1,100}")


def clean_profile_url(url: str | None) -> str | None:
    """'linkedin.com/in/anna/?x=1' → 'https://www.linkedin.com/in/anna'; anything else → None."""
    found = PROFILE_URL.fullmatch((url or "").strip())
    return f"https://www.linkedin.com/in/{found[1]}" if found else None


def _name(v) -> str:
    """The actor sends some lists as strings and some as {name} / {title} objects."""
    return v if isinstance(v, str) else (v or {}).get("name") or (v or {}).get("title") or "" if isinstance(v, dict) else ""


def _list(v) -> list:
    """topSkills comes as a list or as one comma-separated string."""
    return v if isinstance(v, list) else [x.strip() for x in v.split(",")] if isinstance(v, str) else []


def _years(e: dict) -> float | None:
    """'2 yrs 6 mos' → 2.5; without a duration, end year − start year ("Present" = this year)."""
    duration = e.get("duration") or ""
    y, m = re.search(r"(\d+)\s*yr", duration), re.search(r"(\d+)\s*mo", duration)
    if y or m:
        return round(int(y[1] if y else 0) + int(m[1] if m else 0) / 12, 1)
    start = (e.get("startDate") or {}).get("year")
    if not start:
        return None
    return float(((e.get("endDate") or {}).get("year") or date.today().year) - start)


def luma_slug(url: str) -> str | None:
    """'https://lu.ma/abc?x' and 'luma.com/abc' -> 'abc', Luma's short id for the event. None = not a Luma link."""
    found = LUMA_URL.fullmatch((url or "").strip())
    return found[1].lower() if found else None


async def fetch_events(city: str, days: int = 30) -> list[EventItem]:
    """Upcoming public Luma events in `city`. Without APIFY_TOKEN: the example events."""
    token = os.environ.get("APIFY_TOKEN")
    if not token:
        return example_events(city)
    feed = {"cities": [city], "daysAhead": days, "includeDetails": True, "eventFormat": "any", "maxEvents": LUMA_MAX_EVENTS}
    # Two runs, as in Hans's events.mjs: the city's general feed (mostly social), and its AI / tech / climate
    # feeds, which the actor only reads when categories are set (and then it skips the general one).
    general, topical = await asyncio.gather(
        _run_actor(token, LUMA_ACTOR, feed, wait=90, max_charge=0.05),
        _run_actor(token, LUMA_ACTOR, {**feed, "categories": ["ai", "tech", "climate"], "maxEventsPerSource": 15},
                   wait=90, max_charge=0.05),
    )
    events = {e.id: e for e in map(to_event, [*general, *topical]) if e}  # the topical copy has the categories
    return sorted(events.values(), key=lambda e: e.starts_at)


async def fetch_luma_event(url: str) -> EventItem | None:
    """One public Luma event from its link. None = not a Luma link, or no public event there."""
    slug = luma_slug(url)
    if not slug:
        return None
    token = os.environ.get("APIFY_TOKEN")
    if not token:
        return next((e for e in example_events("Munich") if e.id == slug), None)
    actor_input = {"cities": [], "startUrls": [f"https://luma.com/{slug}"], "maxEvents": 1, "includeDetails": False}
    items = await _run_actor(token, LUMA_ACTOR, actor_input, wait=60, max_charge=0.02)
    return next((e for e in map(to_event, items) if e), None)


def to_event(e: dict) -> EventItem | None:
    """Map one item of the Luma actor onto EventItem. None when it has no link, name or start."""
    slug = luma_slug(e.get("url") or "")
    if not (slug and e.get("name") and e.get("startAt")):
        return None
    venue = e.get("venue") or ""
    return EventItem(
        id=slug,
        title=str(e["name"])[:160],
        url=f"https://luma.com/{slug}",
        starts_at=e["startAt"],
        ends_at=e.get("endAt"),
        city=CITY_NAMES.get((e.get("city") or "").lower(), e.get("city") or ""),
        venue=str(venue.get("name") or "" if isinstance(venue, dict) else venue)[:120],
        categories=[str(c) for c in e.get("categories") or []][:6],
        cover_url=e.get("coverUrl"),
        about=str(e.get("description") or "")[:1500],
    )


def example_events(city: str) -> list[EventItem]:
    """Made-up events, clearly marked, for tests and for running without APIFY_TOKEN."""
    today = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0)
    at = lambda days, hour: (today + timedelta(days=days)).replace(hour=hour).isoformat()  # noqa: E731
    rows = [
        ("example-ai-builders", "AI Builders Meetup (example)", 3, 17, ["AI", "Tech"],
         "Short talks and demos from people building with AI agents, then drinks and networking."),
        ("example-founders-night", "Founders Night (example)", 5, 18, ["Business"],
         "Founders, small business owners and investors meet. Find a co-founder or a business partner."),
        ("example-tech-careers", "Tech Career Evening (example)", 8, 17, ["Tech", "Career"],
         "Companies hiring in software, data and product meet candidates. Bring your CV."),
        ("example-data-workshop", "Hands-on Workshop: Dashboards with Python (example)", 10, 16, ["Tech", "Data"],
         "Build a dashboard from real data with Python and SQL. Bring a laptop."),
        ("example-ebike-mobility", "E-Bike & Mobility Meetup (example)", 13, 18, ["Mobility"],
         "Bike shops, mechanics and mobility startups swap stories and jobs."),
    ]
    return [
        EventItem(id=i, title=t, url=f"https://luma.com/{i}", starts_at=at(d, h), ends_at=at(d, h + 3), city=city,
                  venue="Example venue", categories=c, about=a)
        for i, t, d, h, c, a in rows
    ]
