"""Voice worker settings. Connection values use the standard LIVEKIT_* names
(the LiveKit SDK and CLI read those directly); every Vocari knob keeps the
VOCARI_VOICE_ prefix so shared machines can't collide with other env.

The worker's own .env is loaded into the process at import, so both
`python agent.py dev` and `py dev.py` pick up LIVEKIT_* without exports."""
import os
from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict

_HERE = os.path.dirname(os.path.abspath(__file__))


def _load_dotenv(path: str) -> None:
    """Minimal .env loader (KEY=value, # comments). Never overrides real env."""
    try:
        with open(path, encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                key, _, value = line.partition("=")
                key = key.strip()
                if key and key not in os.environ:
                    os.environ[key] = value.strip().strip("\"'")
    except OSError:
        pass


_load_dotenv(os.path.join(_HERE, ".env"))


class VoiceSettings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_prefix="VOCARI_VOICE_", extra="ignore")

    # Inference model IDs (one LiveKit key covers all three).
    stt_model: str = "deepgram/nova-3"
    stt_language: str = "en"
    llm_model: str = "google/gemma-4-31b-it"
    tts_model: str = "cartesia/sonic-2"
    tts_voice: str = ""  # empty = provider default voice

    # Name the backend uses when asking this worker to join a room.
    agent_name: str = "vocari-voice"

    # Chatbot backend receiving each finished call's report (step 3 endpoint).
    backend_url: str = "http://127.0.0.1:8000"
    report_secret: str = ""

    @property
    def livekit_url(self) -> str:
        return os.environ.get("LIVEKIT_URL", "")

    @property
    def livekit_api_key(self) -> str:
        return os.environ.get("LIVEKIT_API_KEY", "")

    @property
    def livekit_api_secret(self) -> str:
        return os.environ.get("LIVEKIT_API_SECRET", "")

    def validate_ready(self) -> list:
        """Missing pieces, as human-readable lines. Empty means ready."""
        missing = []
        if not self.livekit_url:
            missing.append("LIVEKIT_URL is missing (voice-agent/.env).")
        if not self.livekit_api_key:
            missing.append("LIVEKIT_API_KEY is missing (voice-agent/.env).")
        if not self.livekit_api_secret:
            missing.append("LIVEKIT_API_SECRET is missing (voice-agent/.env).")
        return missing


@lru_cache
def get_settings() -> VoiceSettings:
    return VoiceSettings()
