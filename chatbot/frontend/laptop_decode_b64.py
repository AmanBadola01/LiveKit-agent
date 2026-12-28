"""Decode _*.b64 payloads in chatbot/frontend (py -3 chatbot/frontend/laptop_decode_b64.py)."""
import base64
from pathlib import Path

ROOT = Path(__file__).resolve().parent
TARGETS = [
    "styles.css",
    "app.js",
    "voice.html",
    "voice.js",
]


def read_b64(stem: str) -> str:
    single = ROOT / f"_{stem}.b64"
    if single.is_file():
        return single.read_text(encoding="utf-8")
    parts = sorted(ROOT.glob(f"_{stem}.b64.p*"), key=lambda p: p.name)
    if not parts:
        raise FileNotFoundError(stem)
    return "".join(p.read_text(encoding="utf-8") for p in parts)


for name in TARGETS:
    stem = name.replace(".", "_")
    raw = read_b64(stem)
    out = ROOT / name
    out.write_bytes(base64.b64decode(raw))
    print("wrote", name, out.stat().st_size)
    for p in [ROOT / f"_{stem}.b64", *ROOT.glob(f"_{stem}.b64.p*")]:
        if p.is_file():
            p.unlink()
print("done")