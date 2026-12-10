import asyncio
from contextlib import asynccontextmanager
from pathlib import Path

from dotenv import load_dotenv
from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles

load_dotenv()

from app import cleanup, db, events, join, notes, people, profile, voice  # noqa: E402  (after load_dotenv)

STATIC_DIR = Path(__file__).resolve().parent.parent / "static"


@asynccontextmanager
async def lifespan(app: FastAPI):
    db.init_db()
    loop_task = asyncio.create_task(cleanup.loop())
    yield
    loop_task.cancel()


app = FastAPI(title="LinkedIn Coach", lifespan=lifespan)

# Every feature module owns one router. They are all included here once,
# so feature work never has to touch this file.
for module in (join, events, people, profile, notes, voice, cleanup):
    app.include_router(module.router)


@app.get("/api/health")
def health():
    return {"ok": True}


# The frontend (not part of the backend plan) goes in static/. Mounted last so /api routes win.
if STATIC_DIR.is_dir():
    app.mount("/", StaticFiles(directory=STATIC_DIR, html=True), name="static")
