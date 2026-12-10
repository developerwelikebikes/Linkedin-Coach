import asyncio
import json
import logging
import traceback
from datetime import date
from pathlib import Path

import httpx
import pytest

from app import join, scrapers
from app.models import Experience

# Trimmed real output of harvestapi~linkedin-profile-scraper, copied from Hans's PR #1.
APIFY_ITEMS = json.loads((Path(__file__).parent / "fixtures" / "apify_linkedin_profiles.json").read_text(encoding="utf-8"))
TOKEN = "apify_api_SECRET123"


@pytest.fixture(autouse=True)
def no_wait(monkeypatch):
    monkeypatch.setenv("MOCK_SCRAPE_SECONDS", "0")
    monkeypatch.delenv("APIFY_TOKEN", raising=False)  # a real .env must not make these tests call Apify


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


# ---------- Mapping the actor's output onto LinkedInProfile ----------


def test_maps_a_profile_whose_empty_sections_are_left_out():
    p = scrapers.to_profile(APIFY_ITEMS["gates"])  # no skills section at all, about is null
    assert p.full_name == "Bill Gates"
    assert p.headline == "Chair, Gates Foundation and Founder, Breakthrough Energy"
    assert p.about == ""
    assert p.location == "Seattle, Washington, United States"
    assert p.current_company == "Gates Foundation"
    assert p.experience == [
        Experience(title="Co-chair", company="Gates Foundation", years=27.0),
        Experience(title="Co-founder", company="Microsoft", years=52.0),
    ]
    assert p.skills == []
    assert p.education == ["Harvard University"]
    assert p.photo_url == "https://media.licdn.com/x.jpg"
    # "Top Voices" are people he follows, not interests; nothing of them may leak into the profile.
    assert "Narendra Modi" not in p.model_dump_json()


def test_names_are_trimmed():  # a live run sent "Breakthrough Energy " with a trailing space
    p = scrapers.to_profile({"firstName": " Bill", "experience": [{"position": "Founder ", "companyName": "Breakthrough Energy "}]})
    assert (p.full_name, p.current_company, p.experience[0].title) == ("Bill", "Breakthrough Energy", "Founder")


def test_maps_a_profile_with_skills_and_no_experience():
    p = scrapers.to_profile(APIFY_ITEMS["pharmacist"])
    assert p.full_name == "Towhid Rahman"
    assert p.skills == ["Drug Therapy Optimization", "Medication Safety", "Workload Prioritization"]
    assert (p.experience, p.education, p.current_company, p.location) == ([], [], "", "")
    assert p.photo_url == "https://media.licdn.com/y.jpg"  # from profilePicture.url when photo is null


@pytest.mark.parametrize(
    ("job", "years"),
    [
        ({"duration": "2 yrs 6 mos"}, 2.5),
        ({"duration": "8 mos"}, 0.7),
        ({"duration": "1 yr", "startDate": {"year": 2000}}, 1.0),  # the duration wins
        ({"startDate": {"year": 2015}, "endDate": {"year": 2020}}, 5.0),
        ({"startDate": {"year": 2020}, "endDate": {"text": "Present"}}, float(date.today().year - 2020)),
        ({"duration": "less than a year"}, None),
        ({}, None),
    ],
)
def test_years_from_duration_or_dates(job, years):
    assert scrapers._years(job) == years


# ---------- The Apify calls (faked, no network) ----------


def fake_apify(monkeypatch, handler):
    """Route every httpx call in scrapers to `handler`; return the requests it got."""
    monkeypatch.setenv("APIFY_TOKEN", TOKEN)
    calls = []

    def record(request):
        calls.append(request)
        return handler(request)

    real_client = httpx.AsyncClient
    monkeypatch.setattr(
        scrapers.httpx, "AsyncClient", lambda **kw: real_client(transport=httpx.MockTransport(record), **kw)
    )
    return calls


def apify(run_status="SUCCEEDED", items=(APIFY_ITEMS["gates"],), run_http=201):
    def handler(request):
        if request.method == "POST":
            return httpx.Response(run_http, json={"data": {"status": run_status, "defaultDatasetId": "ds1"}})
        if request.method == "GET":
            return httpx.Response(200, json=list(items))
        return httpx.Response(204)

    return handler


def test_apify_runs_reads_then_deletes_the_dataset(monkeypatch):
    calls = fake_apify(monkeypatch, apify())
    profile = scrape("https://de.linkedin.com/in/williamhgates/?utm_source=share")
    assert profile.full_name == "Bill Gates"
    assert [(c.method, c.url.path) for c in calls] == [
        ("POST", "/v2/acts/harvestapi~linkedin-profile-scraper/runs"),
        ("GET", "/v2/datasets/ds1/items"),
        ("DELETE", "/v2/datasets/ds1"),
    ]
    run = calls[0]
    assert run.url.params["maxTotalChargeUsd"] == "0.05"
    assert int(run.url.params["waitForFinish"]) < join.SCRAPE_TIMEOUT
    assert json.loads(run.content) == {
        "profileScraperMode": "Profile details no email ($4 per 1k)",
        "queries": ["https://www.linkedin.com/in/williamhgates"],
    }
    assert all(c.headers["Authorization"] == f"Bearer {TOKEN}" for c in calls)
    assert all(TOKEN not in str(c.url) for c in calls)


@pytest.mark.parametrize(
    ("handler", "deletes"),
    [
        (apify(run_http=401), False),  # bad token: no run, so no dataset
        (apify(run_status="FAILED"), True),
        (apify(run_status="RUNNING"), True),  # still going after WAIT_SECS
        (apify(items=()), True),  # profile not found or not public
    ],
)
def test_apify_failure_raises_without_leaking_the_token(monkeypatch, caplog, handler, deletes):
    caplog.set_level(logging.DEBUG)
    calls = fake_apify(monkeypatch, handler)
    with pytest.raises(Exception) as failure:
        scrape("https://www.linkedin.com/in/williamhgates")
    assert ("DELETE" in [c.method for c in calls]) == deletes
    shown = "".join(traceback.format_exception(failure.value)) + caplog.text  # what join's log.exception prints
    assert TOKEN not in shown


def test_non_linkedin_url_never_calls_apify(monkeypatch):
    calls = fake_apify(monkeypatch, apify())
    assert scrape("https://example.com/in/hans") is None
    assert calls == []


# ---------- Luma (faked, no network) ----------


def luma_item(slug, start, **kw):
    return {"url": f"https://lu.ma/{slug}", "name": slug.title(), "startAt": start, "city": "München", **kw}


def test_fetch_events_reads_both_feeds_merges_and_sorts(monkeypatch):
    general = [luma_item("run", "2030-01-02T18:00:00Z"), luma_item("ai-night", "2030-01-01T18:00:00Z")]
    topical = [luma_item("ai-night", "2030-01-01T18:00:00Z", categories=["AI"]), {"name": "no link"}]

    def handler(request):
        if request.method == "POST":
            feed = "topical" if "categories" in json.loads(request.content) else "general"
            return httpx.Response(201, json={"data": {"status": "SUCCEEDED", "defaultDatasetId": feed}})
        if request.method == "GET":
            return httpx.Response(200, json=topical if "topical" in request.url.path else general)
        return httpx.Response(204)

    calls = fake_apify(monkeypatch, handler)
    events = asyncio.run(scrapers.fetch_events("Munich"))
    assert [(e.id, e.city, e.categories) for e in events] == [("ai-night", "Munich", ["AI"]), ("run", "Munich", [])]
    runs = [json.loads(c.content) for c in calls if c.method == "POST"]
    assert sorted("categories" in r for r in runs) == [False, True] and all(r["cities"] == ["Munich"] for r in runs)
    assert {c.url.params["maxTotalChargeUsd"] for c in calls if c.method == "POST"} == {"0.05"}
    assert sorted(c.url.path for c in calls if c.method == "DELETE") == ["/v2/datasets/general", "/v2/datasets/topical"]


def test_fetch_luma_event_asks_for_one_event_by_its_link(monkeypatch):
    calls = fake_apify(monkeypatch, apify(items=[luma_item("claude-yioz", "2026-12-10T08:00:00Z", venue={"name": "KI-Campus"})]))
    event = asyncio.run(scrapers.fetch_luma_event("lu.ma/Claude-YIOZ?tk=1"))
    assert (event.id, event.url, event.venue) == ("claude-yioz", "https://luma.com/claude-yioz", "KI-Campus")
    assert json.loads(calls[0].content)["startUrls"] == ["https://luma.com/claude-yioz"]
    assert asyncio.run(scrapers.fetch_luma_event("https://example.com/x")) is None  # never calls Apify
    assert len(calls) == 3


def test_keeps_interests_but_never_people_they_follow_and_a_clean_profile_url():
    p = scrapers.to_profile(APIFY_ITEMS["gates"])
    assert p.interests == ["Microsoft", "LinkedIn", "The Monthly Tech-In", "Lakeside School"]  # no "Top Voices"
    assert p.industry == "Philanthropic Fundraising Services"
    assert p.profile_url == "https://www.linkedin.com/in/williamhgates"
    assert (p.open_to_work, p.hiring) == (False, False)


def test_keeps_top_skills_languages_and_certifications():
    p = scrapers.to_profile(APIFY_ITEMS["pharmacist"])
    assert p.top_skills == ["Pharmacology", "Patient Counseling"]
    assert p.languages == ["Bengali", "English"]
    assert p.certifications == ["Excel Essential Training (Microsoft 365)", "Registered Pharmacist License"]
    assert p.profile_url == "https://www.linkedin.com/in/towhid-rahman"  # from publicIdentifier
    assert scrapers.to_profile({"topSkills": "SQL, Python"}).top_skills == ["SQL", "Python"]


@pytest.mark.parametrize(
    ("url", "clean"),
    [
        ("linkedin.com/in/anna-k/", "https://www.linkedin.com/in/anna-k"),
        ("https://de.linkedin.com/in/anna?trk=x", "https://www.linkedin.com/in/anna"),
        ("https://evil.example.com/in/anna", None),
        ("javascript:alert(1)", None),
        (None, None),
    ],
)
def test_clean_profile_url(url, clean):
    assert scrapers.clean_profile_url(url) == clean
