import sys; from pathlib import Path; sys.path.insert(0, str(Path(__file__).resolve().parent.parent))  # noqa: E401, E702

from dotenv import load_dotenv

from app import db


def reset() -> int:
    """Delete everyone who joined live (not seeded). Returns how many."""
    with db.transaction() as data:
        live = [p["id"] for p in data["people"] if not p["seeded"]]
        for person_id in live:
            db.delete_person(data, person_id)
    return len(live)


if __name__ == "__main__":
    load_dotenv()
    db.init_db()
    print(f"Removed {reset()} people who joined live.")
