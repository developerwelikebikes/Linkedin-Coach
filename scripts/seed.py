import sys; from pathlib import Path; sys.path.insert(0, str(Path(__file__).resolve().parent.parent))  # noqa: E401, E702

import json
import os
from datetime import datetime, timedelta, timezone

from dotenv import load_dotenv

from app import db

SEED_FILE = Path(__file__).resolve().parent.parent / "seed_data.json"


def seed(seed_data: dict) -> int:
    """Replace the demo event (same name) and everyone in it. No AI calls. Returns the event id."""
    event = seed_data["event"]
    now = datetime.now(timezone.utc)
    with db.transaction() as data:
        for old_id in [e["id"] for e in data["events"] if e["name"] == event["name"]]:
            db.delete_event(data, old_id)
        event_id = db.next_id(data, "events")
        data["events"].append({
            "id": event_id,
            "name": event["name"],
            "city": event["city"],
            "starts_at": now.isoformat(),
            # 48 h, so the 24-hours-after-the-end deletion can't hit it during the hackathon
            "ends_at": (now + timedelta(hours=48)).isoformat(),
            "luma_id": event.get("luma_id"),  # luma.com/<luma_id>: the event picker shows it as this Luma event
            "venue": event.get("venue", ""),
        })
        for p in seed_data["people"]:
            db.add_person(
                data,
                event_id=event_id,
                name=p["name"],
                intent=p["intent"],
                background=p["background"],
                job_ad=p.get("job_ad"),
                summary=p["summary"],
                is_sample=p["is_sample"],
                status="ready",
                seeded=True,
            )
    return event_id


def main() -> None:
    load_dotenv()
    db.init_db()
    event_id = seed(json.loads(SEED_FILE.read_text(encoding="utf-8")))
    base = os.environ.get("BASE_URL", "http://127.0.0.1:8000")
    print(f"Event id: {event_id}")
    print(f"App link (the QR code points here): {base}/  -  people pick the event after their profile")
    print("Dev login (needs DEV_LOGIN=1 on the server):")
    with db.read() as data:
        for p in data["people"]:
            if p["event_id"] == event_id and not p["is_sample"]:
                print(f"  {p['name']}: {base}/api/dev/login/{p['token']}")


if __name__ == "__main__":
    main()
