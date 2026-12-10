import pytest

from app import db


def setup_event():
    """Event 1: Hans, Anna, Sam (Sample). Event 2: Olga."""
    with db.transaction() as data:
        data["events"] += [{"id": i, "name": f"E{i}", "city": "Munich", "starts_at": "", "ends_at": ""} for i in (1, 2)]
        people = [
            db.add_person(data, event_id=1, name="Hans", intent="job_seeker", status="ready"),
            db.add_person(data, event_id=1, name="Anna", intent="recruiter", job_ad="Bike mechanic", status="ready"),
            db.add_person(data, event_id=1, name="Sam", intent="networker", status="ready", is_sample=True),
            db.add_person(data, event_id=2, name="Olga", intent="networker", status="ready"),
        ]
        return {p["name"]: {"id": p["id"], "token": p["token"]} for p in people}


def test_the_demo_exchange(client):
    ids = setup_event()
    hans, anna = ids["Hans"]["id"], ids["Anna"]["id"]

    client.cookies.set("token", ids["Hans"]["token"])
    r = client.post(f"/api/people/{anna}/notes", json={"text": "  Hi Anna, great to meet you!  "})
    assert r.status_code == 201
    sent = r.json()
    assert {k: sent[k] for k in ("event_id", "from_id", "to_id", "text", "read_at")} == {
        "event_id": 1, "from_id": hans, "to_id": anna, "text": "Hi Anna, great to meet you!", "read_at": None}

    client.cookies.set("token", ids["Anna"]["token"])
    body = client.get("/api/events/1/map").json()
    assert body["unread_notes"] == 1
    assert body["unread_from"] == [{"id": hans, "name": "Hans"}]

    card = client.get(f"/api/people/{hans}").json()
    assert [n["text"] for n in card["notes"]] == ["Hi Anna, great to meet you!"]
    assert client.get("/api/events/1/map").json()["unread_notes"] == 0

    assert client.post(f"/api/people/{hans}/notes", json={"text": "Hi Hans!"}).status_code == 201

    client.cookies.set("token", ids["Hans"]["token"])
    body = client.get("/api/events/1/map").json()
    assert body["unread_notes"] == 1
    assert body["unread_from"] == [{"id": anna, "name": "Anna"}]

    both = ["Hi Anna, great to meet you!", "Hi Hans!"]  # oldest first
    assert [n["text"] for n in client.get(f"/api/people/{anna}").json()["notes"]] == both
    client.cookies.set("token", ids["Anna"]["token"])
    assert [n["text"] for n in client.get(f"/api/people/{hans}").json()["notes"]] == both


def test_sample_people_can_get_notes(client):
    ids = setup_event()
    client.cookies.set("token", ids["Hans"]["token"])
    assert client.post(f"/api/people/{ids['Sam']['id']}/notes", json={"text": "Hi Sam"}).status_code == 201


def test_wrong_recipient(client):
    ids = setup_event()
    client.cookies.set("token", ids["Hans"]["token"])
    assert client.post(f"/api/people/{ids['Hans']['id']}/notes", json={"text": "me"}).status_code == 400
    assert client.post(f"/api/people/{ids['Olga']['id']}/notes", json={"text": "hi"}).status_code == 404
    assert client.post("/api/people/999/notes", json={"text": "hi"}).status_code == 404
    with db.read() as data:
        assert data["notes"] == []


@pytest.mark.parametrize("text", ["", "   ", "x" * 501])
def test_bad_text_is_422(client, text):
    ids = setup_event()
    client.cookies.set("token", ids["Hans"]["token"])
    assert client.post(f"/api/people/{ids['Anna']['id']}/notes", json={"text": text}).status_code == 422


def test_500_characters_is_fine(client):
    ids = setup_event()
    client.cookies.set("token", ids["Hans"]["token"])
    assert client.post(f"/api/people/{ids['Anna']['id']}/notes", json={"text": "x" * 500}).status_code == 201


def test_no_cookie_is_401(client):
    ids = setup_event()
    assert client.post(f"/api/people/{ids['Anna']['id']}/notes", json={"text": "hi"}).status_code == 401
