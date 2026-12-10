from app import db

SUMMARY = {"headline": "Workshop lead", "company": "BikeCo", "about": "Runs the workshop",
           "interests": ["E-bikes"], "looking_for": "A bike mechanic"}
ICEBREAKER = {"common": "Bikes", "starters": ["a", "b", "c"], "note_draft": "Hi Anna"}


def note(note_id, from_id, to_id, read_at=None):
    return {"id": note_id, "event_id": 1, "from_id": from_id, "to_id": to_id, "text": f"note {note_id}",
            "sent_at": "", "read_at": read_at}


def setup_event():
    """Event 1: Hans (me), Anna (my #1 Match), Sam (Sample, no Summary), one not ready yet. Event 2: Olga."""
    with db.transaction() as data:
        data["events"] += [{"id": i, "name": f"E{i}", "city": "Munich", "starts_at": "", "ends_at": ""} for i in (1, 2)]
        me = db.add_person(data, event_id=1, name="Hans", intent="job_seeker", status="ready")
        anna = db.add_person(data, event_id=1, name="Anna", intent="recruiter", job_ad="Bike mechanic at BikeCo",
                             status="ready", summary=SUMMARY)
        sam = db.add_person(data, event_id=1, name="Sam", intent="networker", status="ready", is_sample=True)
        db.add_person(data, event_id=1, name="Still asking", intent="networker", status="asking")
        olga = db.add_person(data, event_id=2, name="Olga", intent="networker", status="ready")
        data["matches"] += [
            {"person_id": me["id"], "other_id": anna["id"], "rank": 1, "reason": "r", "icebreaker": ICEBREAKER},
            {"person_id": anna["id"], "other_id": sam["id"], "rank": 1, "reason": "r", "icebreaker": ICEBREAKER},
        ]
        data["notes"] += [
            note(1, anna["id"], me["id"]),
            note(2, me["id"], anna["id"]),
            note(3, sam["id"], me["id"]),
            note(4, anna["id"], me["id"], read_at="earlier"),
        ]
        return {p["name"]: {"id": p["id"], "token": p["token"]} for p in (me, anna, sam, olga)}


def test_map_lists_ready_people_of_my_event_with_my_ranks_and_unread_count(client):
    ids = setup_event()
    client.cookies.set("token", ids["Hans"]["token"])
    body = client.get("/api/events/1/map").json()
    assert body["me_id"] == ids["Hans"]["id"]
    assert {p["name"]: p["match_rank"] for p in body["people"]} == {"Hans": None, "Anna": 1, "Sam": None}
    assert next(p for p in body["people"] if p["name"] == "Sam")["is_sample"] is True
    assert all(isinstance(p["headline"], str) and isinstance(p["interests"], list) for p in body["people"])
    assert body["unread_notes"] == 2
    assert body["unread_from"] == [{"id": ids["Sam"]["id"], "name": "Sam"}, {"id": ids["Anna"]["id"], "name": "Anna"}]
    assert client.get("/api/events/2/map").status_code == 404


def test_card_shows_icebreaker_only_for_my_matches(client):
    ids = setup_event()
    client.cookies.set("token", ids["Hans"]["token"])
    anna = client.get(f"/api/people/{ids['Anna']['id']}").json()
    assert anna["icebreaker"] == ICEBREAKER and anna["reason"] == "r"
    assert anna["about"]["headline"] == "Workshop lead"
    assert anna["about"]["job_ad"] == "Bike mechanic at BikeCo"
    sam = client.get(f"/api/people/{ids['Sam']['id']}").json()
    assert sam["icebreaker"] is None and sam["reason"] is None
    assert sam["about"]["is_sample"] is True and sam["about"]["headline"] == ""  # no Summary tolerated


def test_card_of_someone_at_another_event_is_404(client):
    ids = setup_event()
    client.cookies.set("token", ids["Hans"]["token"])
    assert client.get(f"/api/people/{ids['Olga']['id']}").status_code == 404
    assert client.get("/api/people/999").status_code == 404


def test_opening_a_card_marks_their_notes_to_me_as_read(client):
    ids = setup_event()
    client.cookies.set("token", ids["Hans"]["token"])
    card = client.get(f"/api/people/{ids['Anna']['id']}").json()
    assert [n["id"] for n in card["notes"]] == [1, 2, 4]  # only between us, oldest first
    assert client.get("/api/events/1/map").json()["unread_notes"] == 1  # Sam's note is still unread
    with db.read() as data:
        assert data["notes"][1]["read_at"] is None  # my note to Anna is untouched


def test_dev_login_only_with_dev_login_on(client, monkeypatch):
    ids = setup_event()
    monkeypatch.delenv("DEV_LOGIN", raising=False)
    assert client.get(f"/api/dev/login/{ids['Anna']['token']}").status_code == 404

    monkeypatch.setenv("DEV_LOGIN", "1")
    assert client.get("/api/dev/login/wrong-token").status_code == 404
    assert client.get(f"/api/dev/login/{ids['Anna']['token']}").json() == {"ok": True, "name": "Anna"}
    assert client.get("/api/events/1/map").json()["me_id"] == ids["Anna"]["id"]  # the cookie is set


def test_map_and_photo_route_serve_linkedin_photos_of_my_event_only(client, monkeypatch):
    import httpx

    from app import people

    ids = setup_event()
    with db.transaction() as data:
        db.person(data, ids["Anna"]["id"])["linkedin"] = {"photo_url": "https://media.licdn.com/dms/image/anna.jpg"}
        db.person(data, ids["Sam"]["id"])["linkedin"] = {"photo_url": "https://evil.example.com/x.jpg"}
        db.person(data, ids["Olga"]["id"])["linkedin"] = {"photo_url": "https://media.licdn.com/olga.jpg"}
    people._photos.clear()
    fetched = []

    async def fake_get(self, url, **kw):
        fetched.append(url)
        return httpx.Response(200, headers={"content-type": "image/jpeg"}, content=b"JPEG")

    monkeypatch.setattr(httpx.AsyncClient, "get", fake_get)
    client.cookies.set("token", ids["Hans"]["token"])
    photos = {p["name"]: p["photo"] for p in client.get("/api/events/1/map").json()["people"]}
    assert photos == {"Hans": None, "Anna": f"/api/photo/{ids['Anna']['id']}", "Sam": None}  # only LinkedIn's host

    r = client.get(photos["Anna"])
    assert r.status_code == 200 and r.content == b"JPEG" and r.headers["content-type"] == "image/jpeg"
    client.get(photos["Anna"])
    assert fetched == ["https://media.licdn.com/dms/image/anna.jpg"]  # fetched once, then cached
    assert client.get(f"/api/photo/{ids['Sam']['id']}").status_code == 404
    assert client.get(f"/api/photo/{ids['Olga']['id']}").status_code == 404  # another event
    assert client.get(f"/api/photo/{ids['Hans']['id']}").status_code == 404  # no photo


def test_card_and_my_profile_show_linkedin_facts_and_a_clean_profile_link(client):
    ids = setup_event()
    with db.transaction() as data:
        anna = db.person(data, ids["Anna"]["id"])
        anna["linkedin_url"] = "linkedin.com/in/anna-k/?trk=x"
        anna["linkedin"] = {"full_name": "Anna K", "skills": ["Hiring", "SQL"], "top_skills": ["Recruiting", "Hiring"],
                            "languages": ["German", "English"], "hiring": True, "open_to_work": None,
                            "profile_url": None, "photo_url": "https://media.licdn.com/a.jpg"}
    client.cookies.set("token", ids["Hans"]["token"])
    about = client.get(f"/api/people/{ids['Anna']['id']}").json()["about"]
    assert about["linkedin"]["url"] == "https://www.linkedin.com/in/anna-k"  # cleaned from what she typed
    assert about["linkedin"]["skills"] == ["Recruiting", "Hiring", "SQL"]  # top skills first, no repeats
    assert (about["linkedin"]["hiring"], about["linkedin"]["open_to_work"]) == (True, False)
    assert about["photo"] == f"/api/photo/{ids['Anna']['id']}"
    sam = client.get(f"/api/people/{ids['Sam']['id']}").json()["about"]
    assert sam["linkedin"] is None and sam["photo"] is None
    mine = client.get("/api/me/profile").json()
    assert mine["linkedin"] is None and mine["photo"] is None  # Hans joined without LinkedIn
    people = {p["name"]: p for p in client.get("/api/events/1/map").json()["people"]}
    assert people["Anna"]["skills"] == ["Recruiting", "Hiring", "SQL"] and people["Sam"]["skills"] == []
