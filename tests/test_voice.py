import asyncio
from types import SimpleNamespace

import pytest

from app import db, voice


def log_in(client, questions=("What job do you want?", "What are you proud of?")):
    with db.transaction() as data:
        p = db.add_person(data, event_id=1, name="Hans", intent="job_seeker", status="asking")
        p["questions"] = list(questions)
        token = p["token"]
    client.cookies.set("token", token)


@pytest.mark.parametrize("filename, mime", [("answer.webm", "audio/webm"), ("answer.mp4", "audio/mp4")])
def test_upload_returns_text(client, filename, mime):
    log_in(client)
    r = client.post("/api/voice/transcribe", files={"audio": (filename, b"sound", mime)})
    assert r.status_code == 200
    assert r.json() == {"text": "fake transcript"}


def test_question_audio_is_mp3(client):
    log_in(client)
    r = client.get("/api/me/questions/1/audio")
    assert r.status_code == 200
    assert r.headers["content-type"] == "audio/mpeg"
    assert r.content == b"fake-mp3"


def test_no_cookie_is_401(client):
    assert client.post("/api/voice/transcribe", files={"audio": ("a.webm", b"x")}).status_code == 401
    assert client.get("/api/me/questions/0/audio").status_code == 401


@pytest.mark.parametrize("i", [2, -1])
def test_question_out_of_range_is_404(client, i):
    log_in(client)
    assert client.get(f"/api/me/questions/{i}/audio").status_code == 404


def test_upload_over_10_mb_is_413(client):
    log_in(client)
    big = b"0" * (voice.MAX_UPLOAD + 1)
    assert client.post("/api/voice/transcribe", files={"audio": ("a.webm", big)}).status_code == 413


@pytest.fixture
def fake_openai(monkeypatch):
    """A tiny stand-in for AsyncOpenAI that records every call."""
    calls = []

    async def speech(**kwargs):
        calls.append(kwargs)
        return SimpleNamespace(content=b"mp3:" + kwargs["input"].encode())

    async def transcription(**kwargs):
        calls.append(kwargs)
        return SimpleNamespace(text="hello")

    fake = SimpleNamespace(audio=SimpleNamespace(speech=SimpleNamespace(create=speech),
                                                 transcriptions=SimpleNamespace(create=transcription)))
    monkeypatch.setattr(voice, "_client", lambda: fake)
    monkeypatch.setattr(voice, "_speech_cache", {})
    return calls


def test_speak_calls_openai_once_per_text(fake_openai):
    assert asyncio.run(voice.speak("Hi")) == b"mp3:Hi"
    assert asyncio.run(voice.speak("Hi")) == b"mp3:Hi"
    assert len(fake_openai) == 1
    asyncio.run(voice.speak("Bye"))
    assert len(fake_openai) == 2


def test_transcribe_passes_the_filename(fake_openai):
    assert asyncio.run(voice.transcribe(b"sound", "answer.mp4")) == "hello"
    assert fake_openai[0]["file"] == ("answer.mp4", b"sound")
    assert fake_openai[0]["model"] == voice.TRANSCRIBE_MODEL
