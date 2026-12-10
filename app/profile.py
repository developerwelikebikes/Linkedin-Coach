import copy

from fastapi import APIRouter, Depends, HTTPException

from app import db

router = APIRouter()


def after_scores(scores: list[dict], suggestions: list[dict]) -> list[dict]:
    """Each before-score plus the points of accepted Suggestions for that job ad, capped at 100."""
    gained: dict[int, int] = {}
    for s in suggestions:
        if s["state"] == "accepted":
            for p in s["points"]:
                gained[p["job_ad_id"]] = gained.get(p["job_ad_id"], 0) + p["points"]
    return [
        {"job_ad_id": s["job_ad_id"], "before": s["before"], "after": min(100, s["before"] + gained.get(s["job_ad_id"], 0))}
        for s in scores
    ]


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


def _scores(data: dict, person: dict) -> list[dict]:
    """My scores with the job ad's title; a score whose Recruiter has left is skipped."""
    out = []
    for s in after_scores(person["scores"], _mine(data, person["id"])):
        recruiter = db.person(data, s["job_ad_id"])
        if recruiter:
            out.append({**s, "title": (recruiter["job_ad"] or "").strip().partition("\n")[0].strip()})
    return out


@router.get("/api/me/profile")
def my_profile(me: dict = Depends(db.current_person)):
    with db.read() as data:
        scores = _scores(data, me)
        suggestions = copy.deepcopy([
            {"id": s["id"], "field": s["field"], "text": s["text"], "state": s["state"], "points": s["points"]}
            for s in _mine(data, me["id"])
        ])
    return {
        "summary": me["summary"],
        "suggestions": suggestions,
        "scores": scores,
        "no_job_ads": me["intent"] == "job_seeker" and not scores,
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
        return {"scores": _scores(data, person), "summary": person["summary"]}
