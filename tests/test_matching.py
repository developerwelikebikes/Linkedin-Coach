import asyncio

from app import coach, db, matching

OLD = {"person_id": 0, "other_id": 0, "rank": 1, "reason": "old", "icebreaker": {}}


def setup_event():
    """Event 1: 4 real ready people (Anna, the Recruiter, added after Ben and Cleo), Sam (Sample),
    Una (not ready yet). Event 2: Olga."""
    with db.transaction() as data:
        data["events"] += [{"id": i, "name": f"E{i}", "city": "Munich", "starts_at": "", "ends_at": ""} for i in (1, 2)]
        people = [
            db.add_person(data, event_id=1, name="Hans", intent="job_seeker", status="ready"),
            db.add_person(data, event_id=1, name="Ben", intent="networker", status="ready"),
            db.add_person(data, event_id=1, name="Cleo", intent="partner_seeker", status="ready"),
            db.add_person(data, event_id=1, name="Anna", intent="recruiter", job_ad="Bike mechanic", status="ready"),
            db.add_person(data, event_id=1, name="Sam", intent="networker", status="ready", is_sample=True),
            db.add_person(data, event_id=1, name="Una", intent="networker", status="asking"),
            db.add_person(data, event_id=2, name="Olga", intent="networker", status="ready"),
        ]
        return {p["name"]: {"id": p["id"], "token": p["token"]} for p in people}


def run():
    asyncio.run(matching.recompute_matches(1))


def matches_of(person_id):
    with db.read() as data:
        return [dict(m) for m in data["matches"] if m["person_id"] == person_id]


def test_ready_real_people_get_up_to_3_ranked_matches(db_path, fake_ai):
    ids = setup_event()
    run()
    for name in ("Hans", "Ben", "Cleo", "Anna"):
        assert [m["rank"] for m in matches_of(ids[name]["id"])] == [1, 2, 3]
    for name in ("Sam", "Una", "Olga"):
        assert matches_of(ids[name]["id"]) == []
    with db.read() as data:
        picked = {m["other_id"] for m in data["matches"]}
    assert ids["Una"]["id"] not in picked and ids["Olga"]["id"] not in picked


def test_job_seekers_first_match_is_the_recruiter(db_path, fake_ai):
    ids = setup_event()
    run()
    first = next(m for m in matches_of(ids["Hans"]["id"]) if m["rank"] == 1)
    assert first["other_id"] == ids["Anna"]["id"]
    assert first["icebreaker"]["note_draft"] == "Hi Anna, great to meet you!"


def test_one_failing_call_keeps_that_persons_old_matches(db_path, fake_ai, monkeypatch):
    ids = setup_event()
    ben = ids["Ben"]["id"]
    with db.transaction() as data:
        data["matches"].append({**OLD, "person_id": ben, "other_id": ids["Hans"]["id"]})

    fake = coach.pick_matches  # the fake_ai version

    async def failing_for_ben(me, others):
        if me.id == ben:
            raise RuntimeError("OpenAI is down")
        return await fake(me, others)

    monkeypatch.setattr(coach, "pick_matches", failing_for_ben)
    run()
    assert [m["reason"] for m in matches_of(ben)] == ["old"]
    for name in ("Hans", "Cleo", "Anna"):
        assert len(matches_of(ids[name]["id"])) == 3


def test_running_twice_replaces_instead_of_duplicating(db_path, fake_ai):
    setup_event()
    run()
    with db.read() as data:
        first = [dict(m) for m in data["matches"]]
    run()
    with db.read() as data:
        assert sorted(data["matches"], key=str) == sorted(first, key=str)
    assert len(first) == 12  # 4 real people x 3


def test_someone_who_leaves_during_the_ai_calls_is_never_matched(db_path, fake_ai, monkeypatch):
    ids = setup_event()
    cleo = ids["Cleo"]["id"]

    fake = coach.pick_matches

    async def cleo_leaves(me, others):
        with db.transaction() as data:
            db.delete_person(data, cleo)
        return await fake(me, others)

    monkeypatch.setattr(coach, "pick_matches", cleo_leaves)
    run()
    with db.read() as data:
        assert all(cleo not in (m["person_id"], m["other_id"]) for m in data["matches"])
    hans = matches_of(ids["Hans"]["id"])  # fake picked Anna, Ben, Cleo; Cleo is dropped
    assert [(m["rank"], m["other_id"]) for m in hans] == [(1, ids["Anna"]["id"]), (2, ids["Ben"]["id"])]


def test_nobody_or_one_ready_person_does_nothing(db_path, fake_ai):
    run()  # empty event
    with db.transaction() as data:
        db.add_person(data, event_id=1, name="Hans", intent="job_seeker", status="ready")
    run()
    with db.read() as data:
        assert data["matches"] == []


def test_map_and_card_show_my_matches(client):
    ids = setup_event()
    run()
    client.cookies.set("token", ids["Hans"]["token"])
    people = client.get("/api/events/1/map").json()["people"]
    assert {p["name"]: p["match_rank"] for p in people} == {"Hans": None, "Ben": 2, "Cleo": 3, "Anna": 1, "Sam": None}
    card = client.get(f"/api/people/{ids['Anna']['id']}").json()
    assert card["icebreaker"]["common"] == "You both like bikes"
    assert len(card["icebreaker"]["starters"]) == 3
