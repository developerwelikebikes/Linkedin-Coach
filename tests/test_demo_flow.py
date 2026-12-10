"""Task 16: the 6 demo steps from SPEC.md section 9, over HTTP, on a freshly seeded database with fake AI."""

import json
import time

from app import db
from scripts.seed import SEED_FILE, seed


def test_the_whole_demo(client, monkeypatch):
    started = time.time()
    monkeypatch.setenv("DEV_LOGIN", "1")
    event_id = seed(json.loads(SEED_FILE.read_text(encoding="utf-8")))
    with db.read() as data:
        anna = next(p for p in data["people"] if p["name"] == "Anna")
        anna_id, anna_token = anna["id"], anna["token"]

    # 1. Hans fills in the Join form; the scrape runs; the Coach asks its questions.
    client.post(f"/api/events/{event_id}/join", json={
        "name": "Hans", "intent": "job_seeker", "linkedin_url": "https://www.linkedin.com/in/hans", "consent": True})
    hans_token = client.cookies["token"]
    me = client.get("/api/me").json()
    assert me["status"] == "asking" and 1 <= len(me["questions"]) <= 2

    # 2. He answers by voice (transcribed), and the Coach builds his profile.
    spoken = client.post("/api/voice/transcribe", files={"audio": ("answer.webm", b"..", "audio/webm")}).json()["text"]
    client.post("/api/me/answers", json={"answers": [spoken] * len(me["questions"])})
    assert client.get("/api/me").json()["status"] == "ready"

    # 3. Profile: a score for Anna's job ad that climbs as he accepts every Suggestion.
    profile = client.get("/api/me/profile").json()
    before = next(s for s in profile["scores"] if s["job_ad_id"] == anna_id)["before"]
    for suggestion in profile["suggestions"]:
        scores = client.post(f"/api/me/suggestions/{suggestion['id']}/accept").json()["scores"]
    after = next(s for s in scores if s["job_ad_id"] == anna_id)["after"]
    assert after > before

    # 4. People map: Hans is on it, and Anna is his #1 Match.
    people = client.get(f"/api/events/{event_id}/map").json()["people"]
    assert any(p["id"] == me["id"] for p in people)
    assert next(p for p in people if p["id"] == anna_id)["match_rank"] == 1

    # 5. Hans opens Anna's card and sends the Icebreaker's Note draft.
    card = client.get(f"/api/people/{anna_id}").json()
    assert client.post(f"/api/people/{anna_id}/notes", json={"text": card["icebreaker"]["note_draft"]}).status_code == 201

    # 6. Anna's phone (dev-login) shows "New note from Hans."
    client.cookies.clear()
    client.get(f"/api/dev/login/{anna_token}")
    assert client.cookies["token"] == anna_token != hans_token
    anna_map = client.get(f"/api/events/{event_id}/map").json()
    assert anna_map["unread_from"] == [{"id": me["id"], "name": "Hans"}]

    assert time.time() - started < 5
