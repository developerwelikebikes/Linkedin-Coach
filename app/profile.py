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


def _decide(suggestion_id: int, me: dict, state: str) -> dict:
    with db.transaction() as data:
        s = next((s for s in _mine(data, me["id"]) if s["id"] == suggestion_id), None)
        if s is None:
            raise HTTPException(status_code=404, detail="Not your Suggestion")
        if s["state"] != "open":  # so accepting twice can't append the text twice
            raise HTTPException(status_code=409, detail=f"Already {s['state']}")
        s["state"] = state
        person = db.person(data, me["id"])
        summary = person["summary"]
        if state == "accepted" and summary:
            if s["field"] in ("headline", "about"):
                summary[s["field"]] = s["text"]
            else:  # skills, experience
                summary["about"] = f"{summary['about']}\n{s['text']}".strip()
        # Matches are not recomputed here (SPEC section 4).
        return {"scores": _scores(data, person)}


@router.post("/api/me/suggestions/{suggestion_id}/accept")
def accept(suggestion_id: int, me: dict = Depends(db.current_person)):
    return _decide(suggestion_id, me, "accepted")


@router.post("/api/me/suggestions/{suggestion_id}/ignore")
def ignore(suggestion_id: int, me: dict = Depends(db.current_person)):
    return _decide(suggestion_id, me, "ignored")
