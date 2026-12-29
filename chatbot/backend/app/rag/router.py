"""Intent router: RAG opens only for document questions.

Explicit doc references skip the LLM call; everything else gets a one-word
verdict from the fast model. The verdict sees recent conversation so
follow-ups stay grounded. Any failure or shrug defaults to plain chat,
so RAG never hijacks a normal conversation.
"""
import logging
import re

log = logging.getLogger(__name__)

DOC_HINT = re.compile(
    r"\b(in this document|in the document|according to|the pdf|this pdf|"
    r"attached|the file|from the doc|in chapter|on page)\b",
    re.IGNORECASE,
)

ROUTER_SYSTEM = (
    "Decide if the user message asks about the attached document. "
    "Reply with exactly one word: doc or chat.\n"
    "Use the conversation for context: a follow-up refers to whatever was "
    "just discussed, and a follow-up to document answers is still doc.\n"
    "Examples:\n"
    "What is the refund period? -> doc\n"
    "Summarize section 2 -> doc\n"
    "(after refund-policy answers) What about electronics? -> doc\n"
    "(after doc answers) Explain that in simpler words -> doc\n"
    "Hi, how are you? -> chat\n"
    "Tell me a joke -> chat\n"
    "Thanks! -> chat"
)

MAX_HISTORY_CHARS = 300


async def classify(text: str, settings, http, history: list[dict] | None = None) -> str:
    """Returns 'doc' or 'chat'. History is [{role, content}], oldest first."""
    if DOC_HINT.search(text):
        return "doc"
    try:
        from ..llm import complete_once

        context = ""
        if history:
            lines = [f"{h['role']}: {h['content'][:MAX_HISTORY_CHARS]}" for h in history[-4:]]
            context = "Conversation so far:\n" + "\n".join(lines) + "\n\n"
        answer = await complete_once(
            [
                {"role": "system", "content": ROUTER_SYSTEM},
                {"role": "user", "content": context + text[:500]},
            ],
            settings,
            http,
            max_tokens=5,
        )
        first = (answer.strip().split() or ["chat"])[0].lower()
        return "doc" if first.startswith("doc") else "chat"
    except Exception as exc:
        log.warning("Router failed, defaulting to chat: %s", exc)
        return "chat"
