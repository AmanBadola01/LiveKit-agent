"""Per-call report: transcript + usage, sent to the chatbot backend.
Posting never raises -- a voice call must not crash on a failed report."""
import logging
from dataclasses import dataclass, field

log = logging.getLogger(__name__)


@dataclass
class VoiceReport:
    room: str = ""
    user_id: str = ""
    started_at: float = 0.0
    ended_at: float = 0.0
    turns: list = field(default_factory=list)  # [{role, text}]
    usage: dict = field(default_factory=dict)  # {llm_tokens, stt_s, tts_chars, ...}

    def add_turn(self, role: str, text: str) -> None:
        text = (text or "").strip()
        if text:
            self.turns.append({"role": role, "text": text})

    @property
    def duration_s(self) -> int:
        if self.ended_at > self.started_at > 0:
            return int(self.ended_at - self.started_at)
        return 0

    def payload(self) -> dict:
        return {
            "room": self.room,
            "user_id": self.user_id,
            "duration_s": self.duration_s,
            "turns": self.turns,
            "usage": self.usage,
        }


async def post_report(backend_url: str, secret: str, report: VoiceReport) -> bool:
    """POST one report to the backend. Returns True when stored."""
    import httpx

    url = backend_url.rstrip("/") + "/api/voice/usage"
    try:
        async with httpx.AsyncClient(timeout=10.0) as http:
            resp = await http.post(
                url,
                json=report.payload(),
                headers={"X-Vocari-Voice-Secret": secret},
            )
            if resp.status_code >= 300:
                log.warning(
                    "Voice usage report rejected (%s): %s",
                    resp.status_code, resp.text[:200],
                )
                return False
            return True
    except Exception as exc:
        log.warning("Voice usage report failed: %s", exc)
        return False
