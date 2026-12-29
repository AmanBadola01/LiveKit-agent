"""Voice prompt stays speech-shaped (read aloud, never rendered)."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from prompts import DEFAULT_SYSTEM_PROMPT, GREETING_INSTRUCTION  # noqa: E402


def test_prompt_is_speech_shaped():
    assert "Vocari" in DEFAULT_SYSTEM_PROMPT
    assert "read aloud" in DEFAULT_SYSTEM_PROMPT
    assert GREETING_INSTRUCTION.strip()
