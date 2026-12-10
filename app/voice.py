"""OpenAI speech-to-text and text-to-speech, plus their routes. Tasks 8 and 21.

Call as `voice.transcribe(...)` so the test fakes apply.
"""

from functools import cache
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Response, UploadFile
from openai import AsyncOpenAI

from app import db

TRANSCRIBE_MODEL = "gpt-transcribe"
# The SDK marks every TTS model deprecated (shutdown 2027-01-06); swap here when a successor ships.
SPEECH_MODEL = "gpt-4o-mini-tts"
SPEECH_VOICE = "marin"
MAX_UPLOAD = 10 * 1024 * 1024
# Live transcription (Task 21): the browser streams the microphone straight to OpenAI and gets words back
# while the person speaks. This model has no silence detection (the API rejects `turn_detection`), so the
# browser decides when an answer is over.
LIVE_MODEL = "gpt-live-transcribe"
LIVE_TOKEN_SECONDS = 60  # only has to last until the browser has connected

router = APIRouter()

# ponytail: in-memory cache, lost on restart; fine for a demo
_speech_cache: dict[str, bytes] = {}


@cache
def _client() -> AsyncOpenAI:
    return AsyncOpenAI()  # created on first use, so importing never needs OPENAI_API_KEY


async def transcribe(audio: bytes, filename: str) -> str:
    """Recorded answer -> text. Keep the real filename: iPhones send mp4, Chrome sends webm."""
    result = await _client().audio.transcriptions.create(model=TRANSCRIBE_MODEL, file=(filename, audio))
    return result.text


async def speak(text: str) -> bytes:
    """Text -> mp3 bytes."""
    if text not in _speech_cache:
        result = await _client().audio.speech.create(
            model=SPEECH_MODEL, voice=SPEECH_VOICE, input=text, response_format="mp3"
        )
        _speech_cache[text] = result.content
    return _speech_cache[text]


async def live_token() -> str:
    """A short-lived key for one browser to open a live transcription session. The real key stays here."""
    secret = await _client().realtime.client_secrets.create(
        expires_after={"anchor": "created_at", "seconds": LIVE_TOKEN_SECONDS},
        session={
            "type": "transcription",
            "audio": {"input": {
                "transcription": {"model": LIVE_MODEL},
                "noise_reduction": {"type": "near_field"},  # a phone held close, in a loud room
            }},
        },
    )
    return secret.value


def _first_name(me: dict) -> str:
    return me["name"].split()[0]


def intro(me: dict) -> str:
    return f"Hi {_first_name(me)}, I'm your Coach. I have two short questions for you. Just answer out loud."


def outro(me: dict) -> str:
    return f"Thank you, {_first_name(me)}. I'm writing your profile now."


@router.post("/api/voice/session")
async def voice_session(me: dict = Depends(db.current_person)):
    """Everything the hands-free conversation needs: the live-transcription token and the Coach's hello and goodbye."""
    if me["status"] != "asking":  # ponytail: no rate limit; a token is only handed out while the Coach waits for answers
        raise HTTPException(status_code=409, detail="The Coach isn't waiting for answers")
    return {"token": await live_token(), "intro": intro(me), "outro": outro(me)}


@router.get("/api/me/{line}/audio")
async def line_audio(line: Literal["intro", "outro"], me: dict = Depends(db.current_person)):
    return Response(content=await speak({"intro": intro, "outro": outro}[line](me)), media_type="audio/mpeg")


@router.post("/api/voice/transcribe", dependencies=[Depends(db.current_person)])
async def transcribe_upload(audio: UploadFile):
    data = await audio.read(MAX_UPLOAD + 1)
    if len(data) > MAX_UPLOAD:
        raise HTTPException(status_code=413, detail="Recording is over 10 MB")
    return {"text": await transcribe(data, audio.filename)}


@router.get("/api/me/questions/{i}/audio")
async def question_audio(i: int, me: dict = Depends(db.current_person)):
    if not 0 <= i < len(me["questions"]):
        raise HTTPException(status_code=404, detail="No such question")
    return Response(content=await speak(me["questions"][i]), media_type="audio/mpeg")
