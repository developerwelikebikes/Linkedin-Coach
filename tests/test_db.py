import json

import pytest
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient

from app import db


def make_event_with_two_people(data):
    data["events"].append({"id": 1, "name": "Demo", "city": "Munich", "starts_at": "", "ends_at": ""})
    a = db.add_person(data, event_id=1, name="Hans", intent="job_seeker")
    b = db.add_person(data, event_id=1, name="Anna", intent="recruiter", job_ad="Bike mechanic")
    data["suggestions"].append({"id": 1, "person_id": a["id"], "field": "headline", "text": "", "points": [], "state": "accepted"})
    data["matches"] += [
        {"person_id": a["id"], "other_id": b["id"], "rank": 1, "reason": "", "icebreaker": {}},
        {"person_id": b["id"], "other_id": a["id"], "rank": 1, "reason": "", "icebreaker": {}},
    ]
    data["notes"] += [
        {"id": 1, "event_id": 1, "from_id": a["id"], "to_id": b["id"], "text": "hi", "sent_at": "", "read_at": None},
        {"id": 2, "event_id": 1, "from_id": b["id"], "to_id": a["id"], "text": "hey", "sent_at": "", "read_at": None},
    ]
    return a, b


def test_init_creates_file_and_data_survives_a_restart(db_path):
    assert json.loads(db_path.read_text()) == {name: [] for name in db.LISTS}
    with db.transaction() as data:
        db.add_person(data, event_id=1, name="Hans", intent="job_seeker")
    db.init_db()  # "restart"
    with db.read() as data:
        assert [p["name"] for p in data["people"]] == ["Hans"]


def test_delete_person_removes_everything_pointing_at_them(db_path):
    with db.transaction() as data:
        a, b = make_event_with_two_people(data)
        db.delete_person(data, a["id"])
    with db.read() as data:
        assert [p["name"] for p in data["people"]] == ["Anna"]
        assert data["suggestions"] == [] and data["matches"] == [] and data["notes"] == []


def test_delete_event_removes_everything_in_it(db_path):
    with db.transaction() as data:
        make_event_with_two_people(data)
        db.delete_event(data, 1)
    assert json.loads(db_path.read_text()) == {name: [] for name in db.LISTS}


def test_failed_transaction_changes_nothing(db_path):
    before = db_path.read_text()
    with pytest.raises(RuntimeError):
        with db.transaction() as data:
            db.add_person(data, event_id=1, name="Ghost", intent="networker")
            raise RuntimeError("boom")
    assert db_path.read_text() == before
    with db.read() as data:
        assert data["people"] == []


def test_ready_briefs_only_ready_people_of_that_event(db_path):
    with db.transaction() as data:
        db.add_person(data, event_id=1, name="Ready", intent="networker", status="ready",
                      summary={"headline": "h", "company": "c", "about": "a", "interests": [], "looking_for": "x"})
        db.add_person(data, event_id=1, name="Still asking", intent="networker", status="asking")
        db.add_person(data, event_id=2, name="Other event", intent="networker", status="ready")
    with db.read() as data:
        assert [b.name for b in db.ready_briefs(data, 1)] == ["Ready"]


def test_current_person_needs_a_valid_cookie(db_path):
    app = FastAPI()

    @app.get("/me")
    def me(person=Depends(db.current_person)):
        return person["name"]

    with db.transaction() as data:
        token = db.add_person(data, event_id=1, name="Hans", intent="job_seeker")["token"]

    c = TestClient(app)
    assert c.get("/me").status_code == 401
    c.cookies.set("token", "wrong")
    assert c.get("/me").status_code == 401
    c.cookies.set("token", token)
    assert c.get("/me").json() == "Hans"
