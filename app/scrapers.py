"""LinkedIn scraper (Apify with APIFY_TOKEN, a mock without it) and the MOCK events scraper.

Call as `scrapers.scrape_linkedin(...)` so the test fakes apply.
"""

import asyncio
import contextlib
import os
import re
from datetime import date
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


async def scrape_linkedin(url: str) -> LinkedInProfile | None:
    """One person's own public LinkedIn profile. None = not a LinkedIn profile URL.

    With APIFY_TOKEN: the Apify actor; any failure raises. Without: mocks/linkedin/<slug>.json."""
    found = PROFILE_URL.fullmatch(url.strip())
    if not found:
        return None
    token = os.environ.get("APIFY_TOKEN")
    if token:
        items = await _run_actor(token, {"profileScraperMode": MODE, "queries": [f"https://www.linkedin.com/in/{found[1]}"]})
        if not items:
            raise LookupError("Apify returned no profile (is it public?)")
        return to_profile(items[0])
    # MOCK: tests and offline dev
    path = LINKEDIN_MOCKS / f"{found[1].lower()}.json"
    if not path.exists():
        path = LINKEDIN_MOCKS / "default.json"
    await asyncio.sleep(float(os.environ.get("MOCK_SCRAPE_SECONDS", "15")))  # the real scrape takes ~15 s
    return LinkedInProfile.model_validate_json(path.read_text(encoding="utf-8"))


async def _run_actor(token: str, actor_input: dict) -> list[dict]:
    """Run the actor, read its dataset, then delete the dataset so Apify keeps no copy."""
    async with httpx.AsyncClient(
        base_url=APIFY, headers={"Authorization": f"Bearer {token}"}, timeout=WAIT_SECS + 5
    ) as client:
        r = await client.post(
            f"/acts/{ACTOR}/runs",
            params={"waitForFinish": WAIT_SECS, "maxTotalChargeUsd": MAX_CHARGE_USD},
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
            # ponytail: a run still going after WAIT_SECS loses its dataset and fails; abort it first if that ever costs.
            with contextlib.suppress(httpx.HTTPError):
                await client.delete(f"/datasets/{dataset}")


def to_profile(p: dict) -> LinkedInProfile:
    """Map the actor's output onto LinkedInProfile.

    The actor leaves out a section (skills, experience, …) when the person has none, and
    sends null for an empty `about`, so every read tolerates both. Interests aren't mapped:
    LinkedInProfile has no field for them, and their "Top Voices"/"People" groups are people
    the person follows, not topics."""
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
    )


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


async def fetch_events(city: str, days: int = 30) -> list[EventItem]:
    """MOCK of the daily events scrape: events in `city` in the next `days` days. Task 19."""
    raise NotImplementedError
