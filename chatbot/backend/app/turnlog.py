"""Per-turn JSONL log (one line per reply). Callers must redact PII first."""
from datetime import datetime, timezone
import json
from pathlib import Path


def log_turn(settings, record: dict) -> None:
    day = datetime.now(timezone.utc).strftime("%Y%m%d")
    path = Path(settings.turn_log_dir) / f"turns-{day}.jsonl"
    path.parent.mkdir(parents=True, exist_ok=True)
    record = {"ts": datetime.now(timezone.utc).isoformat(), **record}
    with path.open("a", encoding="utf-8") as f:
        f.write(json.dumps(record, ensure_ascii=False) + "\n")
