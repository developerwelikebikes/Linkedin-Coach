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
    assert client.post("/api/voice/session").status_code == 401
    assert client.get("/api/me/intro/audio").status_code == 401


def test_session_gives_a_short_lived_token_and_the_coachs_lines(client, monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "sk-the-real-key")
    log_in(client)
    r = client.post("/api/voice/session")
    assert r.json() == {
        "token": "ek_fake",
        "intro": "Hi Hans, I'm your Coach. I have two short questions for you. Just answer out loud.",
        "outro": "Thank you, Hans. I'm writing your profile now.",
    }
    assert "sk-the-real-key" not in r.text
    with db.transaction() as data:
        data["people"][0]["status"] = "ready"
    assert client.post("/api/voice/session").status_code == 409  # only while the Coach waits for answers


def test_hello_and_goodbye_are_spoken_from_fixed_text(client, monkeypatch):
    spoken = []

    async def speak(text):
        spoken.append(text)
        return b"mp3"

    monkeypatch.setattr(voice, "speak", speak)
    log_in(client)
    for line in ("intro", "outro"):
        r = client.get(f"/api/me/{line}/audio")
        assert (r.status_code, r.headers["content-type"], r.content) == (200, "audio/mpeg", b"mp3")
    assert spoken == ["Hi Hans, I'm your Coach. I have two short questions for you. Just answer out loud.",
                      "Thank you, Hans. I'm writing your profile now."]
    assert client.get("/api/me/other/audio").status_code == 422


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

    async def client_secret(**kwargs):
        calls.append(kwargs)
        return SimpleNamespace(value="ek_123")

    fake = SimpleNamespace(audio=SimpleNamespace(speech=SimpleNamespace(create=speech),
                                                 transcriptions=SimpleNamespace(create=transcription)),
                           realtime=SimpleNamespace(client_secrets=SimpleNamespace(create=client_secret)))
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


def test_live_token_asks_for_a_transcription_only_session_that_expires_soon(fake_openai):
    assert asyncio.run(voice.live_token()) == "ek_123"
    assert fake_openai[0]["expires_after"]["seconds"] == voice.LIVE_TOKEN_SECONDS <= 60
    assert fake_openai[0]["session"]["type"] == "transcription"
    assert fake_openai[0]["session"]["audio"]["input"]["transcription"] == {"model": voice.LIVE_MODEL}
