import json
from datetime import datetime, timedelta

from app import db
from scripts.reset import reset
from scripts.seed import SEED_FILE, seed

SEED_DATA = json.loads(SEED_FILE.read_text(encoding="utf-8"))


def counts():
    with db.read() as data:
        people = data["people"]
        return (
            len(data["events"]),
            sum(not p["is_sample"] for p in people),
            sum(p["is_sample"] for p in people),
            all(p["status"] == "ready" and p["seeded"] for p in people),
        )


def test_seed_creates_the_demo_event_and_is_repeatable(db_path):
    seed(SEED_DATA)
    assert counts() == (1, 6, 10, True)
    event_id = seed(SEED_DATA)
    assert counts() == (1, 6, 10, True)
    with db.read() as data:
        e = db.event(data, event_id)
        assert e["city"] == "Munich"
        length = datetime.fromisoformat(e["ends_at"]) - datetime.fromisoformat(e["starts_at"])
        assert length == timedelta(hours=48)


def test_samples_cover_every_intent_and_background():
    samples = [p for p in SEED_DATA["people"] if p["is_sample"]]
    assert {p["intent"] for p in samples} == {"recruiter", "job_seeker", "partner_seeker", "networker"}
    assert {b for p in samples for b in p["background"]} == {"b2b", "b2c", "new_in_germany", "student"}


def test_only_annas_job_ad_mentions_bikes():
    bike_ads = [p["name"] for p in SEED_DATA["people"] if "bike" in (p.get("job_ad") or "").lower()]
    assert bike_ads == ["Anna"]
    assert next(p for p in SEED_DATA["people"] if p["name"] == "Anna")["job_ad"].startswith("Bike mechanic at BikeCo")


def test_reset_removes_only_people_who_joined_live(db_path):
    event_id = seed(SEED_DATA)
    with db.transaction() as data:
        db.add_person(data, event_id=event_id, name="Hans", intent="job_seeker", seeded=False)
    assert reset() == 1
    assert counts() == (1, 6, 10, True)
