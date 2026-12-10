"""MOCK scrapers. The real Apify versions replace these bodies and keep the signatures.

Call as `scrapers.scrape_linkedin(...)` so the test fakes apply.
"""

import asyncio
import os
import re
from pathlib import Path

from app.models import EventItem, LinkedInProfile

LINKEDIN_MOCKS = Path(__file__).resolve().parent.parent / "mocks" / "linkedin"
# The slug is used as a file name, so only letters, digits, "-", "_" and "%" get through (no path tricks).
PROFILE_URL = re.compile(r"(?:https?://)?(?:[\w-]+\.)?linkedin\.com/in/([\w%-]+)/?(?:[?#].*)?", re.IGNORECASE)


# MOCK: replace with the Apify actor; keep this signature
async def scrape_linkedin(url: str) -> LinkedInProfile | None:
    """MOCK of the Apify LinkedIn scraper. None = not a LinkedIn profile URL."""
    found = PROFILE_URL.fullmatch(url.strip())
    if not found:
        return None
    path = LINKEDIN_MOCKS / f"{found[1].lower()}.json"
    if not path.exists():
        path = LINKEDIN_MOCKS / "default.json"
    await asyncio.sleep(float(os.environ.get("MOCK_SCRAPE_SECONDS", "15")))  # the real scrape takes ~15 s
    return LinkedInProfile.model_validate_json(path.read_text(encoding="utf-8"))


async def fetch_events(city: str, days: int = 30) -> list[EventItem]:
    """MOCK of the daily events scrape: events in `city` in the next `days` days. Task 19."""
    raise NotImplementedError
