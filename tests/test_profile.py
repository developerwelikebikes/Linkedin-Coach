from app import db
from app.profile import score, with_suggestions

SUMMARY = {"headline": "Bike guy", "company": "Radhaus", "about": "Fixes bikes",
           "interests": ["E-bikes"], "looking_for": "A workshop job"}


def suggestion(sid, person_id, field, points, state="accepted"):
    return {"id": sid, "person_id": person_id, "field": field, "text": f"new {field}",
            "points": points, "state": state}


def setup_event():
    """Hans (Job seeker, me) has a score of 48 and two Suggestions worth 20 each; Sam is a Networker."""
    with db.transaction() as data:
        data["events"].append({"id": 1, "name": "E1", "city": "Munich", "starts_at": "", "ends_at": ""})
        anna = db.add_person(data, event_id=1, name="Anna", intent="recruiter", status="ready",
                             job_ad="\nBike mechanic at BikeCo\nFull time, Munich")
        hans = db.add_person(data, event_id=1, name="Hans", intent="job_seeker", status="ready", summary=dict(SUMMARY))
        sam = db.add_person(data, event_id=1, name="Sam", intent="networker", status="ready")
        hans["score"] = 48
        mine = [suggestion(1, hans["id"], "headline", 20), suggestion(2, hans["id"], "skills", 20)]
        data["suggestions"] += [*mine, suggestion(3, sam["id"], "headline", 0)]
        hans["summary_before"] = dict(SUMMARY)  # what the Profile step in join.py stores
        hans["summary"] = with_suggestions(SUMMARY, mine)
        return {p["name"]: {"id": p["id"], "token": p["token"]} for p in (anna, hans, sam)}


def test_score_adds_only_accepted_points_capped_at_100():
    suggestions = [{"state": "accepted", "points": 12}, {"state": "accepted", "points": 12}, {"state": "denied", "points": 12}]
    assert score({"score": 50}, suggestions) == {"before": 50, "after": 74}
    assert score({"score": 90}, suggestions) == {"before": 90, "after": 100}
    assert score({"score": None}, suggestions) is None  # the Coach failed


def test_profile_lists_my_suggestions_and_my_score(client):
    ids = setup_event()
    client.cookies.set("token", ids["Hans"]["token"])
    body = client.get("/api/me/profile").json()
    assert body["summary"] == {**SUMMARY, "headline": "new headline", "about": "Fixes bikes\nnew skills"}
    assert [s["id"] for s in body["suggestions"]] == [1, 2]
    assert body["suggestions"][0] == {"id": 1, "field": "headline", "text": "new headline", "state": "accepted", "points": 20}
    assert body["score"] == {"before": 48, "after": 88}


def test_a_new_about_replaces_the_old_one_before_skills_are_added():
    skills_first = [{"state": "accepted", "field": "skills", "text": "Welding"},
                    {"state": "accepted", "field": "about", "text": "New about"},
                    {"state": "denied", "field": "headline", "text": "Never shown"}]
    assert with_suggestions(SUMMARY, skills_first) == {**SUMMARY, "about": "New about\nWelding"}
    assert SUMMARY["about"] == "Fixes bikes"  # the Coach's own Summary is left alone


def test_denying_a_headline_lowers_scores_and_restores_my_person_card(client):
    ids = setup_event()
    client.cookies.set("token", ids["Hans"]["token"])
    card = f"/api/people/{ids['Hans']['id']}"
    assert client.get(card).json()["about"]["headline"] == "new headline"
    body = client.post("/api/me/suggestions/1/deny").json()
    assert body["score"] == {"before": 48, "after": 68}
    assert body["summary"] == {**SUMMARY, "about": "Fixes bikes\nnew skills"}  # the other Suggestion stays
    assert client.get(card).json()["about"]["headline"] == "Bike guy"
    assert client.post("/api/me/suggestions/1/deny").status_code == 409  # there is no way back
    assert client.get("/api/me/profile").json()["suggestions"][0]["state"] == "denied"


def test_someone_elses_or_unknown_suggestion_is_404_and_no_cookie_is_401(client):
    ids = setup_event()
    assert client.get("/api/me/profile").status_code == 401
    assert client.post("/api/me/suggestions/1/deny").status_code == 401
    client.cookies.set("token", ids["Hans"]["token"])
    assert client.post("/api/me/suggestions/3/deny").status_code == 404
    assert client.post("/api/me/suggestions/77/deny").status_code == 404


def test_someone_without_a_score_gets_none(client):
    ids = setup_event()
    client.cookies.set("token", ids["Sam"]["token"])
    body = client.get("/api/me/profile").json()
    assert body["score"] is None and body["summary"] is None
