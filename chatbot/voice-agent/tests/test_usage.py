"""Call report: duration math + clean transcript payload."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from usage import VoiceReport  # noqa: E402


def test_report_counts_duration_and_skips_empty_turns():
    report = VoiceReport(room="rm", started_at=100.0, ended_at=160.0)
    report.add_turn("user", "   ")
    report.add_turn("user", "hello")
    assert report.duration_s == 60
    assert report.turns == [{"role": "user", "text": "hello"}]
    payload = report.payload()
    assert payload["room"] == "rm"
    assert len(payload["turns"]) == 1
