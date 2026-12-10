import asyncio
from datetime import datetime, timedelta, timezone

import pytest

from app import cleanup, db, matching


def test_leave_deletes_me_and_everything_hanging_off_me(client, monkeypatch):
    recomputed = []

    async def fake_recompute(event_id):
        recomputed.append(event_id)

    monkeypatch.setattr(matching, "recompute_matches", fake_recompute)

    with db.transaction() as data:
        data["events"].append({"id": 1, "name": "Demo", "city": "Munich", "starts_at": "", "ends_at": ""})
        me = db.add_person(data, event_id=1, name="Hans", intent="job_seeker")
        anna = db.add_person(data, event_id=1, name="Anna", intent="recruiter", job_ad="Bike mechanic")
        data["suggestions"].append({"id": 1, "person_id": me["id"], "field": "headline", "text": "", "points": [], "state": "accepted"})
        data["matches"] += [
            {"person_id": me["id"], "other_id": anna["id"], "rank": 1, "reason": "", "icebreaker": {}},
            {"person_id": anna["id"], "other_id": me["id"], "rank": 1, "reason": "", "icebreaker": {}},
        ]
        data["notes"].append({"id": 1, "event_id": 1, "from_id": anna["id"], "to_id": me["id"], "text": "hi", "sent_at": "", "read_at": None})
        token = me["token"]

    client.cookies.set("token", token)
    response = client.delete("/api/me")

    assert response.status_code == 204
    assert response.headers["set-cookie"].startswith("token=") and "Max-Age=0" in response.headers["set-cookie"]
    assert recomputed == [1]
    with db.read() as data:
        assert [p["name"] for p in data["people"]] == ["Anna"]
        assert data["suggestions"] == [] and data["matches"] == [] and data["notes"] == []
        assert [e["id"] for e in data["events"]] == [1]

    client.cookies.set("token", token)  # the old cookie no longer logs anyone in
    assert client.delete("/api/me").status_code == 401
    assert client.get("/api/health").json() == {"ok": True}


def test_purge_expired_deletes_only_events_ended_over_24h_ago(db_path):
    now = datetime(2030, 1, 10, 12, tzinfo=timezone.utc)
    ends = {
        1: (now - timedelta(hours=25)).isoformat(),  # expired
        2: (now - timedelta(days=3)).replace(tzinfo=None).isoformat(),  # expired, no offset = UTC
        3: (now - timedelta(hours=1)).isoformat(),  # ended 1 h ago: kept
        4: (now + timedelta(hours=2)).isoformat(),  # still running: kept
        5: "",  # no end time: kept
    }
    with db.transaction() as data:
        for event_id, ends_at in ends.items():
            data["events"].append({"id": event_id, "name": "", "city": "", "starts_at": "", "ends_at": ends_at})
            p = db.add_person(data, event_id=event_id, name=f"P{event_id}", intent="networker")
            data["suggestions"].append({"id": event_id, "person_id": p["id"], "field": "headline", "text": "", "points": [], "state": "accepted"})
            data["notes"].append({"id": event_id, "event_id": event_id, "from_id": p["id"], "to_id": p["id"], "text": "", "sent_at": "", "read_at": None})

    assert cleanup.purge_expired(now) == 2

    with db.read() as data:
        assert [e["id"] for e in data["events"]] == [3, 4, 5]
        assert [p["name"] for p in data["people"]] == ["P3", "P4", "P5"]
        assert [s["id"] for s in data["suggestions"]] == [3, 4, 5]
        assert [n["event_id"] for n in data["notes"]] == [3, 4, 5]


def test_loop_survives_a_failing_run(monkeypatch, caplog):
    calls = []

    def flaky_purge(now):
        calls.append(now)
        if len(calls) == 1:
            raise RuntimeError("boom")
        return 0

    monkeypatch.setattr(cleanup, "purge_expired", flaky_purge)
    monkeypatch.setattr(cleanup, "INTERVAL_SECONDS", 0)

    async def run():
        task = asyncio.create_task(cleanup.loop())
        while len(calls) < 3:
            await asyncio.sleep(0)
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task

    asyncio.run(asyncio.wait_for(run(), timeout=5))
    assert len(calls) >= 3
    assert "boom" in caplog.text


def test_a_profile_without_an_event_is_deleted_24h_after_joining(db_path):
    now = datetime.now(timezone.utc)
    with db.transaction() as data:
        old = db.add_person(data, name="Old", intent="networker")
        old["created_at"] = (now - timedelta(hours=25)).isoformat()
        db.add_person(data, name="New", intent="networker")
    assert cleanup.purge_expired(now) == 0  # no events
    with db.read() as data:
        assert [p["name"] for p in data["people"]] == ["New"]
