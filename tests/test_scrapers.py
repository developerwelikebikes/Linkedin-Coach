import asyncio

import pytest

from app import scrapers


@pytest.fixture(autouse=True)
def no_wait(monkeypatch):
    monkeypatch.setenv("MOCK_SCRAPE_SECONDS", "0")


def scrape(url):
    return asyncio.run(scrapers.scrape_linkedin(url))


@pytest.mark.parametrize(
    "url",
    [
        "https://www.linkedin.com/in/hans",
        "linkedin.com/in/hans",
        "http://de.linkedin.com/in/Hans/",
        "https://www.linkedin.com/in/hans?utm_source=share",
    ],
)
def test_known_slug_returns_its_file(url):
    profile = scrape(url)
    assert profile.full_name == "Hans"
    assert profile.current_company == "Radhaus"
    assert profile.headline == "Mechanic"


def test_unknown_slug_returns_the_default_profile():
    assert scrape("https://www.linkedin.com/in/someone-else-123/").full_name == "Alex Weber"


@pytest.mark.parametrize(
    "url",
    [
        "https://example.com/in/hans",
        "https://www.linkedin.com/company/radhaus",
        "https://www.linkedin.com/in/",
        "https://evil.com/?linkedin.com/in/hans",
        r"https://www.linkedin.com/in/..\..\requirements",
        "not a url",
        "",
    ],
)
def test_non_linkedin_profile_url_returns_none(url):
    assert scrape(url) is None


@pytest.mark.parametrize(("env", "expected"), [("2.5", 2.5), (None, 15.0)])
def test_wait_comes_from_mock_scrape_seconds(monkeypatch, env, expected):
    if env is None:
        monkeypatch.delenv("MOCK_SCRAPE_SECONDS")
    else:
        monkeypatch.setenv("MOCK_SCRAPE_SECONDS", env)
    waits = []

    async def fake_sleep(seconds):
        waits.append(seconds)

    monkeypatch.setattr(scrapers.asyncio, "sleep", fake_sleep)
    scrape("linkedin.com/in/hans")
    assert waits == [expected]
