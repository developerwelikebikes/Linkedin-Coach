from app import db
from app.profile import after_scores, with_suggestions

SUMMARY = {"headline": "Bike guy", "company": "Radhaus", "about": "Fixes bikes",
           "interests": ["E-bikes"], "looking_for": "A workshop job"}


def suggestion(sid, person_id, field, points, state="accepted"):
    return {"id": sid, "person_id": person_id, "field": field, "text": f"new {field}",
            "points": points, "state": state}


def setup_event():
    """Hans (Job seeker, me) scored against BikeCo's and a gone Recruiter's job ad; Sam is a Networker."""
    with db.transaction() as data:
        data["events"].append({"id": 1, "name": "E1", "city": "Munich", "starts_at": "", "ends_at": ""})
        anna = db.add_person(data, event_id=1, name="Anna", intent="recruiter", status="ready",
                             job_ad="\nBike mechanic at BikeCo\nFull time, Munich")
        hans = db.add_person(data, event_id=1, name="Hans", intent="job_seeker", status="ready", summary=dict(SUMMARY))
        sam = db.add_person(data, event_id=1, name="Sam", intent="networker", status="ready")
        hans["scores"] = [{"job_ad_id": anna["id"], "before": 48}, {"job_ad_id": 999, "before": 10}]
        pts = [{"job_ad_id": anna["id"], "points": 20}, {"job_ad_id": 999, "points": 5}]
        mine = [suggestion(1, hans["id"], "headline", pts), suggestion(2, hans["id"], "skills", pts)]
        data["suggestions"] += [*mine, suggestion(3, sam["id"], "headline", [])]
        hans["summary_before"] = dict(SUMMARY)  # what the Profile step in join.py stores
        hans["summary"] = with_suggestions(SUMMARY, mine)
        return {p["name"]: {"id": p["id"], "token": p["token"]} for p in (anna, hans, sam)}


def test_after_scores_adds_only_accepted_points_capped_at_100():
    scores = [{"job_ad_id": 1, "before": 50}, {"job_ad_id": 2, "before": 90}]
    pts = [{"job_ad_id": 1, "points": 12}, {"job_ad_id": 2, "points": 8}]
    suggestions = [
        {"state": "accepted", "points": pts},
        {"state": "accepted", "points": pts},
        {"state": "denied", "points": pts},
    ]
    assert after_scores(scores, suggestions) == [
        {"job_ad_id": 1, "before": 50, "after": 74},
        {"job_ad_id": 2, "before": 90, "after": 100},
    ]


def test_profile_lists_my_suggestions_and_skips_a_score_whose_recruiter_left(client):
    ids = setup_event()
    client.cookies.set("token", ids["Hans"]["token"])
    body = client.get("/api/me/profile").json()
    assert body["summary"] == {**SUMMARY, "headline": "new headline", "about": "Fixes bikes\nnew skills"}
    assert [s["id"] for s in body["suggestions"]] == [1, 2]
    assert body["suggestions"][0] == {"id": 1, "field": "headline", "text": "new headline", "state": "accepted",
                                      "points": [{"job_ad_id": ids["Anna"]["id"], "points": 20},
                                                 {"job_ad_id": 999, "points": 5}]}
    assert body["scores"] == [{"job_ad_id": ids["Anna"]["id"], "title": "Bike mechanic at BikeCo", "before": 48, "after": 88}]
    assert body["no_job_ads"] is False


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
    assert body["scores"][0]["after"] == 68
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


def test_no_job_ads_only_for_a_job_seeker_without_scores(client):
    ids = setup_event()
    with db.transaction() as data:
        db.person(data, ids["Hans"]["id"])["scores"] = []
    client.cookies.set("token", ids["Hans"]["token"])
    assert client.get("/api/me/profile").json()["no_job_ads"] is True
    client.cookies.set("token", ids["Sam"]["token"])
    body = client.get("/api/me/profile").json()
    assert body["no_job_ads"] is False and body["scores"] == [] and body["summary"] is None
