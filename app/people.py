import copy
import os

from fastapi import APIRouter, Depends, HTTPException, Response

from app import db

router = APIRouter()


@router.get("/api/events/{event_id}/map")
def people_map(event_id: int, me: dict = Depends(db.current_person)):
    if me["event_id"] != event_id:
        raise HTTPException(status_code=404, detail="Not your event")
    with db.read() as data:  # polled every 3 s: read only, never rewrite the file
        ranks = {m["other_id"]: m["rank"] for m in data["matches"] if m["person_id"] == me["id"]}
        people = [
            {
                "id": p["id"],
                "name": p["name"],
                "intent": p["intent"],
                "background": list(p["background"]),
                "is_sample": p["is_sample"],
                "match_rank": ranks.get(p["id"]),
                # For the event-wide terrain map; the same words are on everyone's person card already.
                "headline": (p["summary"] or {}).get("headline", ""),
                "interests": list((p["summary"] or {}).get("interests", [])),
            }
            for p in data["people"]
            if p["event_id"] == event_id and p["status"] == "ready"
        ]
        unread = [n for n in data["notes"] if n["to_id"] == me["id"] and n["read_at"] is None]
        # Senders for the badge ("New note from Hans"), each once, newest first; tapping opens their card.
        senders = list(dict.fromkeys(n["from_id"] for n in reversed(unread)))
        unread_from = [{"id": pid, "name": p["name"]} for pid in senders if (p := db.person(data, pid))]
    return {"me_id": me["id"], "people": people, "unread_notes": len(unread), "unread_from": unread_from}


@router.get("/api/people/{person_id}")
def person_card(person_id: int, me: dict = Depends(db.current_person)):
    with db.read() as data:
        other = db.person(data, person_id)
        if other is None or me["event_id"] is None or other["event_id"] != me["event_id"]:
            raise HTTPException(status_code=404, detail="Not at your event")
        summary = other["summary"] or {}
        match = next((m for m in data["matches"] if m["person_id"] == me["id"] and m["other_id"] == person_id), None)
        between = {me["id"], person_id}
        card = copy.deepcopy({
            "about": {
                "name": other["name"],
                "headline": summary.get("headline", ""),
                "company": summary.get("company", ""),
                "background": other["background"],
                "intent": other["intent"],
                "interests": summary.get("interests", []),
                "looking_for": summary.get("looking_for", ""),
                "job_ad": other["job_ad"] if other["intent"] == "recruiter" else None,
                "is_sample": other["is_sample"],
            },
            "reason": match["reason"] if match else None,  # why the Coach picked them, on my Matches only
            "icebreaker": match["icebreaker"] if match else None,
            "notes": [n for n in data["notes"] if {n["from_id"], n["to_id"]} == between],  # appended, so oldest first
        })
    unread = [n["id"] for n in card["notes"] if n["to_id"] == me["id"] and n["read_at"] is None]
    if unread:  # only rewrite the file when there is something to mark
        with db.transaction() as data:
            for n in data["notes"]:
                if n["id"] in unread:
                    n["read_at"] = db.now_iso()
    return card


@router.get("/api/dev/login/{token}")
def dev_login(token: str, response: Response):
    """Demo only: lets a phone act as a seeded person (e.g. Anna)."""
    if os.environ.get("DEV_LOGIN") != "1":
        raise HTTPException(status_code=404)
    with db.read() as data:
        found = next((p["name"] for p in data["people"] if p["token"] == token), None)
    if found is None:
        raise HTTPException(status_code=404)
    db.set_login_cookie(response, token)
    return {"ok": True, "name": found}
