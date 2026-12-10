from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, StringConstraints

from app import db

router = APIRouter()


class NoteIn(BaseModel):
    text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]


@router.post("/api/people/{person_id}/notes", status_code=201)
def send_note(person_id: int, body: NoteIn, me: dict = Depends(db.current_person)):
    if person_id == me["id"]:
        raise HTTPException(status_code=400, detail="You can't send a Note to yourself")
    with db.transaction() as data:
        other = db.person(data, person_id)
        if other is None or me["event_id"] is None or other["event_id"] != me["event_id"]:
            raise HTTPException(status_code=404, detail="Not at your event")
        note = {
            "id": db.next_id(data, "notes"),
            "event_id": me["event_id"],
            "from_id": me["id"],
            "to_id": person_id,
            "text": body.text,
            "sent_at": db.now_iso(),
            "read_at": None,
        }
        data["notes"].append(note)
        return dict(note)
