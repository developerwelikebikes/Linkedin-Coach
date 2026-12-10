"""The database: one JSON file, loaded into memory, rewritten whole on every change.

Rules for callers:
- Change data only inside `with transaction() as data:`; only read inside `with read() as data:`.
- Never `await` (AI, voice, scraper) inside either block: read, leave, make the slow call,
  then write the result in a new transaction.
- Don't keep record dicts after the block ends; copy what you need.

ponytail: one global lock and a whole-file rewrite per change. Fine for a demo of ~20 people;
move to SQLite if it ever grows to thousands.
"""

import copy
import json
import os
import secrets
import threading
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path

from fastapi import Cookie, HTTPException, Response

from app.models import PersonBrief, Summary

LISTS = ("events", "people", "suggestions", "matches", "notes")

# Re-entrant so a helper can open a transaction inside another one on the same thread.
_lock = threading.RLock()
_data: dict = {name: [] for name in LISTS}


def _path() -> Path:
    return Path(os.environ.get("DB_PATH", "data/db.json"))


def _load() -> dict:
    path = _path()
    data = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    for name in LISTS:
        data.setdefault(name, [])
    return data


def _save(data: dict) -> None:
    path = _path()
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    os.replace(tmp, path)  # atomic: a crash never leaves half a file


def init_db() -> None:
    """Load the file into memory, creating it with empty lists if missing."""
    global _data
    with _lock:
        _data = _load()
        _save(_data)


@contextmanager
def transaction():
    """Change the data; the whole file is written when the block ends.
    If the block raises, memory is reloaded from disk, so nothing half-done is kept."""
    global _data
    with _lock:
        try:
            yield _data
        except BaseException:
            _data = _load()
            raise
        _save(_data)


@contextmanager
def read():
    """Look at the data without writing the file. Don't change anything in here."""
    with _lock:
        yield _data


# ---------- small helpers (use inside a block) ----------


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def next_id(data: dict, kind: str) -> int:
    return max((r["id"] for r in data[kind]), default=0) + 1


def event(data: dict, event_id: int) -> dict | None:
    return next((e for e in data["events"] if e["id"] == event_id), None)


def person(data: dict, person_id: int) -> dict | None:
    return next((p for p in data["people"] if p["id"] == person_id), None)


def add_person(
    data: dict,
    *,
    event_id: int | None = None,
    name: str,
    intent: str,
    background: list[str] | None = None,
    job_ad: str | None = None,
    linkedin_url: str | None = None,
    status: str = "scraping",
    summary: dict | None = None,
    is_sample: bool = False,
    seeded: bool = False,
) -> dict:
    """The one place that decides what a person record looks like."""
    record = {
        "id": next_id(data, "people"),
        "event_id": event_id,  # None until they pick their event
        "token": secrets.token_urlsafe(24),
        "name": name,
        "background": background or [],
        "intent": intent,
        "job_ad": job_ad,
        "linkedin_url": linkedin_url,
        "linkedin": None,
        "questions": [],
        "answers": [],
        "summary": summary,
        "score": None,  # the Profile score before Suggestions (0-100); None when the Coach failed
        "event_picks": None,  # the Coach's picks from the city's Luma events (events.py)
        "status": status,  # scraping -> asking -> thinking -> ready
        "is_sample": is_sample,
        "seeded": seeded,
        "created_at": now_iso(),
    }
    data["people"].append(record)
    return record


def delete_person(data: dict, person_id: int) -> None:
    """Remove a person and everything that points at them."""
    data["people"] = [p for p in data["people"] if p["id"] != person_id]
    data["suggestions"] = [s for s in data["suggestions"] if s["person_id"] != person_id]
    data["matches"] = [m for m in data["matches"] if person_id not in (m["person_id"], m["other_id"])]
    data["notes"] = [n for n in data["notes"] if person_id not in (n["from_id"], n["to_id"])]


def delete_event(data: dict, event_id: int) -> None:
    """Remove an event and everyone and everything in it."""
    for pid in [p["id"] for p in data["people"] if p["event_id"] == event_id]:
        delete_person(data, pid)
    data["notes"] = [n for n in data["notes"] if n["event_id"] != event_id]
    data["events"] = [e for e in data["events"] if e["id"] != event_id]


def _brief(p: dict) -> PersonBrief:
    return PersonBrief(
        id=p["id"],
        name=p["name"],
        intent=p["intent"],
        background=p["background"],
        summary=Summary(**p["summary"]) if p["summary"] else None,
        job_ad=p["job_ad"],
        is_sample=p["is_sample"],
    )


def load_brief(data: dict, person_id: int) -> PersonBrief | None:
    p = person(data, person_id)
    return _brief(p) if p else None


def ready_briefs(data: dict, event_id: int) -> list[PersonBrief]:
    return [_brief(p) for p in data["people"] if p["event_id"] == event_id and p["status"] == "ready"]


# ---------- the logged-in person ----------


def set_login_cookie(response: Response, token: str) -> None:
    # A lifetime, so a phone remembers you after the browser closes. Data is gone 24 h after the event anyway.
    response.set_cookie("token", token, max_age=7 * 24 * 3600, httponly=True, samesite="lax")


def current_person(token: str | None = Cookie(default=None)) -> dict:
    """FastAPI dependency: the person whose cookie this is (a copy), or 401."""
    with read() as data:
        found = next((p for p in data["people"] if token and p["token"] == token), None)
        if found is None:
            raise HTTPException(status_code=401, detail="Join the event first")
        return copy.deepcopy(found)
