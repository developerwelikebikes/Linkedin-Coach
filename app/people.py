import copy
import os
import re

import httpx
from fastapi import APIRouter, Depends, HTTPException, Response

from app import db
from app.scrapers import clean_profile_url

router = APIRouter()

# Profile photos from the LinkedIn scrape (idea and approach: Hans's /api/photo). The server fetches
# the picture once and serves it from here, so attendees' browsers never talk to LinkedIn's CDN.
PHOTO_HOST = re.compile(r"^https://([a-z0-9-]+\.)*licdn\.com/")
PHOTO_MAX_BYTES = 2_000_000
_photos: dict[int, tuple[str, str, bytes]] = {}  # person id -> (source url, content type, bytes)


def linkedin_facts(p: dict) -> dict | None:
    """What people at the event see from someone's LinkedIn: the facts, never the raw scrape."""
    li = p.get("linkedin") or {}
    url = li.get("profile_url") or clean_profile_url(p.get("linkedin_url"))
    if not li and not url:
        return None
    skills = list(dict.fromkeys([*(li.get("top_skills") or []), *(li.get("skills") or [])]))
    return {
        "url": url,
        "open_to_work": bool(li.get("open_to_work")),
        "hiring": bool(li.get("hiring")),
        "industry": li.get("industry") or "",
        "skills": skills[:8],
        "languages": (li.get("languages") or [])[:4],
        "certifications": (li.get("certifications") or [])[:3],
    }


def photo_source(p: dict) -> str | None:
    """The person's LinkedIn photo URL, only if it is on LinkedIn's own image host."""
    url = (p.get("linkedin") or {}).get("photo_url")
    return url if isinstance(url, str) and PHOTO_HOST.match(url) else None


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
                "photo": f"/api/photo/{p['id']}" if photo_source(p) else None,
                # LinkedIn skills help place people on the business / tech axis of the terrain map
                "skills": (linkedin_facts(p) or {}).get("skills", [])[:6],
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
                "photo": f"/api/photo/{other['id']}" if photo_source(other) else None,
                "linkedin": linkedin_facts(other),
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


@router.get("/api/photo/{person_id}")
async def photo(person_id: int, me: dict = Depends(db.current_person)):
    """Someone's LinkedIn photo, for people at my event only."""
    with db.read() as data:
        p = db.person(data, person_id)
        url = photo_source(p) if p and p["event_id"] == me["event_id"] else None
    if not url:
        raise HTTPException(status_code=404, detail="No photo")
    hit = _photos.get(person_id)
    if hit is None or hit[0] != url:
        try:
            async with httpx.AsyncClient(timeout=6) as client:
                r = await client.get(url)
        except httpx.HTTPError:
            raise HTTPException(status_code=404, detail="No photo") from None
        ctype = r.headers.get("content-type", "")
        if r.status_code != 200 or not ctype.startswith("image/") or len(r.content) > PHOTO_MAX_BYTES:
            raise HTTPException(status_code=404, detail="No photo")
        if len(_photos) >= 500:  # a small in-memory cache, emptied when it gets big
            _photos.clear()
        hit = _photos[person_id] = (url, ctype, r.content)
    return Response(hit[2], media_type=hit[1], headers={"Cache-Control": "private, max-age=3600"})
