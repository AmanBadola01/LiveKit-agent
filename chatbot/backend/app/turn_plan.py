"""Shared per-turn RAG planning for text chat and voice (same chat_id)."""
import asyncio
import logging

from . import chats
from .config import settings
from .memory import build_messages, build_rag_messages
from .rag import retrieve as rag_retrieve
from .rag import router as rag_router
from .rag.prompts import page_label
from .speech import text_for_speech

log = logging.getLogger(__name__)

VOICE_HINT_CHARS = 2000


async def plan_user_turn(db, chat_id, user_id, text, http, *, latest_saved=True):
    """Route one user turn and build its LLM input (chat + voice share this)."""
    route, citations, doc_id, chunks = "chat", [], None, []
    # Fresh persona read every turn so a mid-chat switch applies immediately.
    chat = await chats.get_chat_for_user(db, chat_id, user_id)
    persona = getattr(chat, "persona", None) or "general"
    ready_doc = await chats.get_ready_document(db, chat_id, user_id)
    if ready_doc is None:
        llm_messages = await build_messages(db, chat_id, text, settings, persona=persona, user_id=user_id)
    else:
        prior = await chats.list_recent(db, chat_id, 5)
        if latest_saved:
            prior = prior[:-1]
        context = [{"role": m.role, "content": m.content} for m in prior][-4:]
        try:
            decision, chunks = await asyncio.gather(
                rag_router.classify(text, settings, http, history=context),
                rag_retrieve.retrieve_evidence(text, chat_id, user_id, settings),
            )
        except Exception as exc:
            log.warning("RAG branch failed, answering as plain chat: %s", exc)
            decision, chunks = "chat", []
        if decision == "doc":
            route, doc_id = "rag", ready_doc.id
            llm_messages = await build_rag_messages(db, chat_id, text, chunks, settings, persona=persona, user_id=user_id)
            citations = [{"n": i + 1, "pages": c["pages"]} for i, c in enumerate(chunks)]
        else:
            llm_messages = await build_messages(db, chat_id, text, settings, persona=persona, user_id=user_id)
    return {
        "route": route,
        "not_found": route == "rag" and not chunks,
        "llm_messages": llm_messages,
        "citations": citations,
        "doc_id": doc_id,
        "chunks": chunks,
        "voice_evidence_text": voice_evidence_text(chunks),
    }


# Plain spoken-style evidence text for the voice agent (no markdown or URLs).
def voice_evidence_text(chunks):
    parts = []
    for c in (chunks or [])[:4]:
        clean = text_for_speech(c.get("text", ""))
        if clean:
            parts.append(clean)
    return "\n".join(parts)[:VOICE_HINT_CHARS]


# Spoken-style instruction block grounding the voice reply in excerpts.
def build_voice_hint(chunks):
    ev = voice_evidence_text(chunks)
    if not ev:
        return ""
    return (
        "Answer ONLY from these document excerpts in 1-3 short spoken sentences, "
        "no markdown, no citations read aloud.\n" + ev
    )


# Short UI-only origin label for voice answers (never read aloud).
def speak_pages_label(chunks):
    if not chunks:
        return ""
    label = page_label(chunks[0].get("pages", []))
    return "from document" + (" (" + label + ")" if label else "")
