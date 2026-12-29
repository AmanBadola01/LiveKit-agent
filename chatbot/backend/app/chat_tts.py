"""LiveKit Inference TTS for chat (same keypair as voice; no provider keys)."""
import io
import logging
import os
import wave

from livekit.agents import utils as lk_utils

from .speech import text_for_speech

log = logging.getLogger(__name__)


def _apply_livekit_env(url: str, key: str, secret: str) -> None:
    """Ensure inference.TTS sees LIVEKIT_* (loaded once per process)."""
    os.environ["LIVEKIT_URL"] = url
    os.environ["LIVEKIT_API_KEY"] = key
    os.environ["LIVEKIT_API_SECRET"] = secret


def pcm_to_wav(pcm: bytes, sample_rate: int) -> bytes:
    """Wrap 16-bit mono PCM in a WAV container for browser playback."""
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(pcm)
    return buf.getvalue()


async def synthesize_wav(
    *,
    livekit_url: str,
    livekit_api_key: str,
    livekit_api_secret: str,
    model: str,
    voice: str,
    display_text: str,
) -> tuple[bytes, int] | None:
    """Synthesize speakable text to WAV bytes; None when TTS is unavailable."""
    speak = text_for_speech(display_text)
    if not speak:
        return None
    if not (livekit_url and livekit_api_key and livekit_api_secret):
        return None
    _apply_livekit_env(livekit_url, livekit_api_key, livekit_api_secret)
    try:
        # LiveKit inference plugins need an aiohttp session bound to this asyncio
        # task (the voice worker sets this automatically; FastAPI does not).
        async with lk_utils.http_context.open():
            from livekit.agents import inference

            kwargs: dict = {"model": model}
            if voice:
                kwargs["voice"] = voice
            tts = inference.TTS(**kwargs)
            sample_rate = getattr(tts, "sample_rate", None) or 24000
            pcm = bytearray()
            stream = tts.synthesize(speak)
            async for event in stream:
                frame = getattr(event, "frame", None)
                if frame is not None and getattr(frame, "data", None):
                    pcm.extend(frame.data)
            if not pcm:
                return None
            return pcm_to_wav(bytes(pcm), sample_rate), sample_rate
    except Exception as exc:
        log.warning("Chat TTS failed: %s", exc)
        return None
