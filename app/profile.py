import copy

from fastapi import APIRouter, Depends, HTTPException

from app import db
from app.people import linkedin_facts, photo_source

router = APIRouter()


def score(person: dict, suggestions: list[dict]) -> dict | None:
    """The Profile score before, and after the accepted Suggestions (capped at 100)."""
    if person.get("score") is None:
        return None  # the Coach failed
    gained = sum(s["points"] for s in suggestions if s["state"] == "accepted")
    return {"before": person["score"], "after": min(100, person["score"] + gained)}


def with_suggestions(summary: dict, suggestions: list[dict]) -> dict:
    """The Summary others see: the Coach's Summary plus every accepted Suggestion."""
    out = dict(summary)
    accepted = [s for s in suggestions if s["state"] == "accepted"]
    # A new headline or About replaces the old one first; skills and experience are then added to the About.
    for s in sorted(accepted, key=lambda s: s["field"] not in ("headline", "about")):
        if s["field"] in ("headline", "about"):
            out[s["field"]] = s["text"]
        else:
            out["about"] = f"{out['about']}\n{s['text']}".strip()
    return out


def _mine(data: dict, person_id: int) -> list[dict]:
    return [s for s in data["suggestions"] if s["person_id"] == person_id]  # appended, so oldest first


@router.get("/api/me/profile")
def my_profile(me: dict = Depends(db.current_person)):
    with db.read() as data:
        mine = _mine(data, me["id"])
        suggestions = copy.deepcopy([
            {"id": s["id"], "field": s["field"], "text": s["text"], "state": s["state"], "points": s["points"]}
            for s in mine
        ])
        return {
            "summary": me["summary"],
            "suggestions": suggestions,
            "score": score(me, mine),
            "photo": f"/api/photo/{me['id']}" if photo_source(me) else None,
            "linkedin": linkedin_facts(me),
        }


@router.post("/api/me/suggestions/{suggestion_id}/deny")
def deny(suggestion_id: int, me: dict = Depends(db.current_person)):
    """Every Suggestion starts accepted (join.py). Denying one takes its points and its text back out."""
    with db.transaction() as data:
        mine = _mine(data, me["id"])
        s = next((s for s in mine if s["id"] == suggestion_id), None)
        if s is None:
            raise HTTPException(status_code=404, detail="Not your Suggestion")
        if s["state"] != "accepted":
            raise HTTPException(status_code=409, detail="Already denied")
        s["state"] = "denied"
        person = db.person(data, me["id"])
        if person.get("summary_before"):  # missing for people who joined before Suggestions were accepted for them
            person["summary"] = with_suggestions(person["summary_before"], mine)
        # Matches are not recomputed here (SPEC section 4).
        return {"score": score(person, mine), "summary": person["summary"]}
