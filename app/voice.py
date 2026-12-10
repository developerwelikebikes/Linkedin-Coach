"""OpenAI speech-to-text and text-to-speech, plus their routes. Task 8.

Call as `voice.transcribe(...)` so the test fakes apply.
"""

from fastapi import APIRouter

router = APIRouter()


async def transcribe(audio: bytes, filename: str) -> str:
    """Recorded answer -> text. Keep the real filename: iPhones send mp4, Chrome sends webm."""
    raise NotImplementedError


async def speak(text: str) -> bytes:
    """Text -> mp3 bytes."""
    raise NotImplementedError
