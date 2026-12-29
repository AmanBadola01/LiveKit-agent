"""Worker config: Inference defaults + fail-fast credential check."""
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from config import VoiceSettings  # noqa: E402


@pytest.fixture(autouse=True)
def _isolated_cwd(tmp_path, monkeypatch):
    # Settings read .env from the working dir; isolate so a real .env
    # with custom models can't break the default expectations below.
    monkeypatch.chdir(tmp_path)


def test_defaults_use_inference_models(monkeypatch):
    for var in ("VOCARI_VOICE_STT_MODEL", "VOCARI_VOICE_STT_LANGUAGE",
                "VOCARI_VOICE_LLM_MODEL", "VOCARI_VOICE_TTS_MODEL",
                "VOCARI_VOICE_AGENT_NAME"):
        monkeypatch.delenv(var, raising=False)
    cfg = VoiceSettings()
    assert cfg.stt_model == "deepgram/nova-3"
    assert cfg.stt_language == "en"
    assert cfg.llm_model == "google/gemma-4-31b-it"
    assert cfg.tts_model == "cartesia/sonic-2"
    assert cfg.agent_name == "vocari-voice"


def test_validate_ready_lists_missing_keys(monkeypatch):
    monkeypatch.delenv("LIVEKIT_URL", raising=False)
    monkeypatch.delenv("LIVEKIT_API_KEY", raising=False)
    monkeypatch.delenv("LIVEKIT_API_SECRET", raising=False)
    cfg = VoiceSettings()
    assert len(cfg.validate_ready()) == 3


def test_validate_ready_passes_with_keys(monkeypatch):
    monkeypatch.setenv("LIVEKIT_URL", "wss://x.livekit.cloud")
    monkeypatch.setenv("LIVEKIT_API_KEY", "key")
    monkeypatch.setenv("LIVEKIT_API_SECRET", "secret")
    assert VoiceSettings().validate_ready() == []
