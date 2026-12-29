"""Plain-text extraction for TTS (display markdown stays untouched)."""
import re

_URL_RE = re.compile(r"https?://\S+|www\.\S+", re.I)
_CITE_LINE_RE = re.compile(r"^\s*\*Sources:.*\*?\s*$", re.M)
_MD_LINK_RE = re.compile(r"\[([^\]]+)\]\([^)]+\)")
_MD_CODE_RE = re.compile(r"`+([^`]*)`+")
_MD_BOLD_RE = re.compile(r"\*\*([^*]+)\*\*")
_MD_ITALIC_RE = re.compile(r"(?<!\*)\*([^*\n]+)\*(?!\*)")


def text_for_speech(display_text: str) -> str:
    """Strip markdown, citations, and URLs so TTS reads natural language only."""
    if not display_text or not display_text.strip():
        return ""
    t = display_text
    t = _CITE_LINE_RE.sub("", t)
    t = _URL_RE.sub("", t)
    t = _MD_LINK_RE.sub(r"\1", t)
    t = _MD_CODE_RE.sub(r"\1", t)
    t = _MD_BOLD_RE.sub(r"\1", t)
    t = _MD_ITALIC_RE.sub(r"\1", t)
    t = re.sub(r"#{1,6}\s*", "", t)
    t = re.sub(r"[*_~]+", "", t)
    t = re.sub(r"\s+", " ", t).strip()
    return t
