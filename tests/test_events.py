from datetime import timedelta

import pytest

from app import coach, db, matching, scrapers
from tests.conftest import fake_pick_events
from tests.test_join import HANS, make_event, stored_person


def ready(client, name="Hans"):
    """Join and answer, so the client's cookie is a ready person without an event. Returns their id."""
    person_id = client.post("/api/join", json={**HANS, "name": name}).json()["id"]
    client.post("/api/me/answers", json={"answers": ["Hi"]})
    return person_id


@pytest.fixture
def calls(monkeypatch):
    """Counts the Luma scrapes, the Coach's picks and the Matches runs."""
    seen = {"scrape": 0, "picks": 0, "matches": []}
    real_fetch = scrapers.fetch_events

    async def fetch(city, days=30):
        seen["scrape"] += 1
        return await real_fetch(city, days)

    async def picks(me, events):
        seen["picks"] += 1
        return await fake_pick_events(me, events)

    async def matches(event_id):
        seen["matches"].append(event_id)

    monkeypatch.setattr(scrapers, "fetch_events", fetch)
    monkeypatch.setattr(coach, "pick_events", picks)
    monkeypatch.setattr(matching, "recompute_matches", matches)
    return seen


def test_the_list_needs_a_ready_profile_and_a_known_city(client):
    assert client.get("/api/me/events").status_code == 401
    client.post("/api/join", json=HANS)
    with db.transaction() as data:
        db.person(data, 1)["status"] = "thinking"
    assert client.get("/api/me/events").status_code == 409
    with db.transaction() as data:
        db.person(data, 1)["status"] = "ready"
    assert client.get("/api/me/events?city=Atlantis").status_code == 422


def test_people_here_first_then_the_coachs_picks_then_by_date(client, calls):
    ours = make_event()  # Munich, already in the app, not on Luma
    ready(client, "Anna")
    client.post("/api/me/event", json={"event_id": ours})
    client.cookies.clear()
    ready(client)
    body = client.get("/api/me/events").json()  # Munich by default
    assert body["city"] == "Munich" and body["source"] == "example" and body["error"] is None
    assert [(e["key"], e["people"], e["reason"]) for e in body["events"]] == [
        (f"event-{ours}", 1, None),
        ("e1", 0, "Fake reason"),
        ("e2", 0, "Fake reason"),  # e3 is in the past, so it is gone
    ]
    assert body["events"][1]["url"] == "https://luma.com/e1" and body["events"][1]["event_id"] is None


def test_a_luma_event_we_already_have_shows_its_people(client, calls):
    ours = make_event(luma_id="e2")
    ready(client, "Anna")
    client.post("/api/me/event", json={"event_id": ours})
    client.cookies.clear()
    ready(client)
    first = client.get("/api/me/events").json()["events"][0]
    assert (first["key"], first["event_id"], first["people"], first["title"]) == ("e2", ours, 1, "Career Fair")


def test_one_scrape_per_city_and_the_picks_are_kept_per_person(client, calls):
    me = ready(client)
    client.get("/api/me/events")
    client.get("/api/me/events")
    assert (calls["scrape"], calls["picks"]) == (1, 1)
    assert stored_person(me)["event_picks"]["city"] == "Munich"
    client.get("/api/me/events?city=Berlin")
    assert (calls["scrape"], calls["picks"]) == (2, 2)


def test_luma_failing_still_lists_our_events(client, calls, monkeypatch):
    async def down(city, days=30):
        raise RuntimeError("Apify is down")

    monkeypatch.setattr(scrapers, "fetch_events", down)
    make_event()
    ready(client)
    body = client.get("/api/me/events").json()
    assert body["error"].startswith("Luma is not answering")
    assert [e["key"] for e in body["events"]] == ["event-1"]
    assert calls["picks"] == 0


def test_picking_our_event_puts_me_in_it_and_computes_matches(client, calls):
    ours = make_event()
    me = ready(client)
    r = client.post("/api/me/event", json={"event_id": ours})
    assert r.status_code == 200 and r.json()["event"]["name"] == "Demo"
    assert stored_person(me)["event_id"] == ours
    assert client.get("/api/me").json()["event"]["id"] == ours
    assert calls["matches"] == [ours]
    assert client.post("/api/me/event", json={"event_id": ours}).status_code == 409  # one event per profile
    assert client.get(f"/api/events/{ours}/map").status_code == 200


@pytest.mark.parametrize("body, status", [
    ({"event_id": 99}, 404),
    ({"url": "https://luma.com/nothing-here"}, 404),
    ({"url": "https://example.com/e1"}, 422),
    ({}, 422),
    ({"event_id": 1, "url": "https://luma.com/e1"}, 422),
])
def test_bad_picks(client, calls, body, status):
    make_event(ends_in=timedelta(hours=1))
    ready(client)
    assert client.post("/api/me/event", json=body).status_code == status
    assert calls["matches"] == []


def test_an_ended_event_is_409(client, calls):
    ours = make_event(ends_in=timedelta(minutes=-1))
    ready(client)
    assert client.post("/api/me/event", json={"event_id": ours}).status_code == 409


def test_a_luma_event_is_made_on_its_first_pick_and_shared_after(client, calls):
    ready(client, "Anna")
    client.get("/api/me/events")  # e1 is now in the city cache: no Luma lookup needed
    first = client.post("/api/me/event", json={"url": "lu.ma/E1?tk=abc"}).json()["event"]
    assert first["name"] == "Bike Tech Meetup"
    client.cookies.clear()
    ready(client)
    assert client.post("/api/me/event", json={"url": "https://luma.com/e1"}).json()["event"]["id"] == first["id"]
    with db.read() as data:
        assert [e["luma_id"] for e in data["events"]] == ["e1"]


def test_a_pasted_link_we_have_never_seen_is_looked_up_on_luma(client, calls):
    ready(client)
    event = client.post("/api/me/event", json={"url": "https://luma.com/new-event"}).json()["event"]
    assert event["name"] == "New Event"
    assert event["ends_at"].startswith("2030-02-01T22:00")  # no end on Luma: 4 hours


def test_people_without_an_event_cannot_see_each_other(client):
    other = ready(client, "Anna")
    client.cookies.clear()
    ready(client)
    assert client.get(f"/api/people/{other}").status_code == 404
    assert client.post(f"/api/people/{other}/notes", json={"text": "Hi"}).status_code == 404


def test_without_the_coach_events_are_still_picked_by_my_skills_and_interests(client, calls, monkeypatch):
    async def down(me, events):
        raise RuntimeError("no AI key")

    monkeypatch.setattr(coach, "pick_events", down)
    me = ready(client)  # Hans: a Job seeker
    with db.transaction() as data:
        db.person(data, me)["linkedin"] = {"top_skills": ["Bike repair", "Bike"], "skills": ["SQL"]}
    body = client.get("/api/me/events").json()
    assert [(e["key"], e["reason"]) for e in body["events"]] == [
        ("e1", "Mentions tech, Bike"),  # my interest and my skill are in the title
        ("e2", "Good for meeting employers"),  # a career fair, for a Job seeker
    ]
    assert stored_person(me)["event_picks"] is None  # never cached: the Coach is asked again next time
