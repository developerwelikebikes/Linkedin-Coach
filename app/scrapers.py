"""MOCK scrapers. The real Apify versions replace these bodies and keep the signatures.

Call as `scrapers.scrape_linkedin(...)` so the test fakes apply.
"""

from app.models import EventItem, LinkedInProfile


async def scrape_linkedin(url: str) -> LinkedInProfile | None:
    """MOCK of the Apify LinkedIn scraper. None = not a LinkedIn profile URL. Task 4."""
    raise NotImplementedError


async def fetch_events(city: str, days: int = 30) -> list[EventItem]:
    """MOCK of the daily events scrape: events in `city` in the next `days` days. Task 19."""
    raise NotImplementedError
