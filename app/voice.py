"""OpenAI speech-to-text and text-to-speech, plus their routes. Task 8.

Call as `voice.transcribe(...)` so the test fakes apply.
"""

from functools import cache

from fastapi import APIRouter, Depends, HTTPException, Response, UploadFile
from openai import AsyncOpenAI

from app import db

TRANSCRIBE_MODEL = "gpt-transcribe"
# The SDK marks every TTS model deprecated (shutdown 2027-01-06); swap here when a successor ships.
SPEECH_MODEL = "gpt-4o-mini-tts"
SPEECH_VOICE = "marin"
MAX_UPLOAD = 10 * 1024 * 1024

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
