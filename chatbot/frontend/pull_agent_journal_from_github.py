"""One-shot: fetch agent.html + agent.css from GitHub API (no raw CDN lag)."""
import base64
import json
import sys
import urllib.request
from pathlib import Path

REPO = "AmanBadola01/LiveKit-agent"
REF = "ui-home-editorial-temp"
ROOT = Path(__file__).resolve().parent


def fetch(name: str) -> bytes:
    url = f"https://api.github.com/repos/{REPO}/contents/chatbot/frontend/{name}?ref={REF}"
    req = urllib.request.Request(url, headers={"Accept": "application/vnd.github+json"})
    with urllib.request.urlopen(req, timeout=60) as resp:
        data = json.load(resp)
    raw = (data.get("content") or "").replace("\n", "").strip()
    return base64.b64decode(raw)


def main() -> int:
    for name in ("agent.html", "agent.css", "app.js", "voice.html", "voice.css", "voice.js"):
        out = ROOT / name
        blob = fetch(name)
        out.write_bytes(blob)
        text = blob.decode("utf-8")
        if name == "agent.html":
            if "journal-v" not in text or "agent-shell" not in text:
                print("bad agent.html after fetch", file=sys.stderr)
                return 1
        print("wrote", name, len(blob))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())