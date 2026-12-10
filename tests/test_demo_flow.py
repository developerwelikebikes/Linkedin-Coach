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

    # 1. Hans fills in the Join form (no event yet); the scrape runs; the Coach asks its questions.
    client.post("/api/join", json={
        "name": "Hans", "intent": "job_seeker", "linkedin_url": "https://www.linkedin.com/in/hans", "consent": True})
    hans_token = client.cookies["token"]
    me = client.get("/api/me").json()
    assert me["status"] == "asking" and len(me["questions"]) == 2

    # 2. He answers by voice (transcribed), and the Coach builds his profile.
    spoken = client.post("/api/voice/transcribe", files={"audio": ("answer.webm", b"..", "audio/webm")}).json()["text"]
    client.post("/api/me/answers", json={"answers": [spoken] * len(me["questions"])})
    assert client.get("/api/me").json()["status"] == "ready"

    # 3. Profile: every Suggestion is accepted for him, so his score has climbed.
    profile = client.get("/api/me/profile").json()
    assert profile["suggestions"] and all(s["state"] == "accepted" for s in profile["suggestions"])
    assert profile["score"]["after"] > profile["score"]["before"]

    # 4. He picks the event: Claude Impact Lab is first, with everyone seeded there.
    listed = client.get("/api/me/events?city=Munich").json()["events"]
    assert listed[0]["event_id"] == event_id and listed[0]["people"] == 16  # the 6 teammates and 10 samples; Hans is not in it yet
    assert client.post("/api/me/event", json={"event_id": event_id}).json()["event"]["name"] == "Claude Impact Lab"

    # 5. People map: Hans is on it, and Anna is his #1 Match.
    people = client.get(f"/api/events/{event_id}/map").json()["people"]
    assert any(p["id"] == me["id"] for p in people)
    assert next(p for p in people if p["id"] == anna_id)["match_rank"] == 1

    # 6. Hans opens Anna's card and sends the Icebreaker's Note draft.
    card = client.get(f"/api/people/{anna_id}").json()
    assert client.post(f"/api/people/{anna_id}/notes", json={"text": card["icebreaker"]["note_draft"]}).status_code == 201

    # 7. Anna's phone (dev-login) shows "New note from Hans."
    client.cookies.clear()
    client.get(f"/api/dev/login/{anna_token}")
    assert client.cookies["token"] == anna_token != hans_token
    anna_map = client.get(f"/api/events/{event_id}/map").json()
    assert anna_map["unread_from"] == [{"id": me["id"], "name": "Hans"}]

    assert time.time() - started < 5
