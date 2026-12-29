"""Per-user long-term memory shared by text chat and voice calls.

memory.py handles short-term recall (sliding window + rolling summary) and
stays per-chat. This module stores durable facts about the user ("my dog is
called Rex", "prefers short answers") that apply to every chat and call.
"""
import logging
import re

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from . import chats
from .config import settings as app_settings
from .llm import generate_gemini_text
from .models import UserMemory
from . import memory_vector

log = logging.getLogger(__name__)

# Explicit "remember ..." requests (leading phrase only, so "do you remember
# ...?" questions and mid-sentence "I remember ..." never match).
_REMEMBER_LEADS = (
    "please remember",
    "remember",
    "please don't forget",
    "please do not forget",
    "don't forget",
    "do not forget",
)
# "remember when/where/why/..." is reminiscing, not a fact to store.
_INTERROGATIVE_LEAD = re.compile(r"^(when|where|why|how|what|who|whom|whose)\b", re.IGNORECASE)
_CONNECTOR_LEAD = re.compile(r"^(that|this|to)\b\s*[:\-]?\s*", re.IGNORECASE)

_EXTRACTION_PROMPT = (
    "List durable facts about the user from this chat (name, preferences, "
    "ongoing projects, stable personal details), one per line. "
    "Skip greetings, questions, and anything transient. "
    "Reply with just the lines, or the single word: none"
)


def extract_explicit(text: str) -> str | None:
    """Return the fact from an explicit 'remember ...' request, else None."""
    cleaned = (text or "").strip()
    if not cleaned or cleaned.endswith("?"):
        return None
    # "Remember, my name is …" (comma) is common in speech; normalize to a space lead.
    cleaned = re.sub(r"^remember\s*[,:]\s*", "remember ", cleaned, flags=re.IGNORECASE)
    lowered = cleaned.lower()
    rest = None
    for lead in _REMEMBER_LEADS:
        if (
            lowered == lead
            or lowered.startswith(lead + " ")
            or lowered.startswith(lead + ":")
            or lowered.startswith(lead + "-")
        ):
            rest = cleaned[len(lead):].strip().lstrip(":-").strip()
            break
    if not rest:
        return None
    # Drop a leading "that/this/to" connector ("remember that X" -> "X").
    rest = _CONNECTOR_LEAD.sub("", rest).strip().rstrip(".")
    if len(rest) < 3 or _INTERROGATIVE_LEAD.match(rest):
        return None
    return rest


# Plain introductions ("my name is …") — saved immediately, no "remember" needed.
_NAME_LINE = re.compile(r"^my name(?:'s| is)\s+(.+)$", re.IGNORECASE)
_CALL_ME = re.compile(r"^(?:you can )?call me\s+(.+)$", re.IGNORECASE)
_I_AM = re.compile(r"^i(?:'m| am)\s+(.+)$", re.IGNORECASE)
_I_AM_NOT_NAME = frozenset({
    "a", "an", "the", "fine", "good", "okay", "ok", "here", "back", "ready", "sorry",
    "happy", "sad", "tired", "busy", "done", "new", "not", "just", "trying", "going",
    "looking", "feeling", "working", "running", "waiting", "glad", "sure", "right",
    "wrong", "joking", "kidding", "confused", "lost", "stuck", "late", "early",
})


def _clean_name_fragment(raw: str) -> str | None:
    text = (raw or "").strip().rstrip(".!,")
    if not text or len(text) < 2 or len(text) > 60:
        return None
    words = text.split()
    if not words or len(words) > 4:
        return None
    if words[0].lower() in _I_AM_NOT_NAME:
        return None
    if text.lower().startswith(("a ", "an ", "the ")):
        return None
    return text


def extract_voluntary_facts(text: str) -> list[str]:
    # Name introductions and similar plain statements (not questions).
    cleaned = (text or "").strip()
    if not cleaned or cleaned.endswith("?"):
        return []
    if extract_explicit(cleaned):
        return []
    for pat in (_NAME_LINE, _CALL_ME):
        m = pat.match(cleaned)
        if m:
            frag = _clean_name_fragment(m.group(1))
            return [f"User's name is {frag}"] if frag else []
    m = _I_AM.match(cleaned)
    if m:
        frag = _clean_name_fragment(m.group(1))
        if frag and len(frag.split()) <= 2:
            return [f"User's name is {frag}"]
    # "Remember … my name is X" when explicit lead matching failed (e.g. odd punctuation).
    if "remember" in cleaned.lower():
        m = re.search(r"\bmy name(?:'s| is)\s+(.+)$", cleaned, re.IGNORECASE)
        if m:
            frag = _clean_name_fragment(m.group(1))
            if frag:
                return [f"User's name is {frag}"]
    return []


async def save_facts_from_user_message(
    db: AsyncSession, user_id: str, text: str, settings,
) -> UserMemory | None:
    # Persist explicit remember requests plus plain introductions.
    last: UserMemory | None = None
    explicit = extract_explicit(text)
    if explicit:
        last = await add_memory(
            db, user_id, explicit, source="explicit",
            max_facts=settings.memory_max_facts,
            max_chars=settings.memory_fact_max_chars,
            settings=settings,
        )
    for fact in extract_voluntary_facts(text):
        row = await add_memory(
            db, user_id, fact, source="auto",
            max_facts=settings.memory_max_facts,
            max_chars=settings.memory_fact_max_chars,
            settings=settings,
        )
        if row is not None:
            last = row
    return last


async def list_memories(db: AsyncSession, user_id: str) -> list[UserMemory]:
    """All of one user's memories, oldest first. Never sees other users."""
    q = (
        select(UserMemory)
        .where(UserMemory.user_id == user_id)
        .order_by(UserMemory.created_at)
    )
    return list((await db.execute(q)).scalars().all())


def _anchor_memories(rows: list[UserMemory], limit: int) -> list[UserMemory]:
    """Keep a few explicit / identity facts even when semantic scores are weak."""
    if limit <= 0:
        return []
    anchors: list[UserMemory] = []
    for row in reversed(rows):
        fact_l = (row.fact or "").lower()
        if row.source == "explicit" or "name is" in fact_l or "user's name is" in fact_l:
            anchors.append(row)
        if len(anchors) >= limit:
            break
    return anchors


def _merge_memory_rows(*groups: list[UserMemory]) -> list[UserMemory]:
    seen: set[str] = set()
    out: list[UserMemory] = []
    for group in groups:
        for row in group:
            if row.id in seen:
                continue
            seen.add(row.id)
            out.append(row)
    return out


async def memories_for_prompt(
    db: AsyncSession,
    user_id: str,
    query_text: str,
    settings=None,
) -> list[UserMemory]:
    """Facts to inject this turn: semantic top-K on Postgres, else full list."""
    cfg = settings or app_settings
    rows = await list_memories(db, user_id)
    if not rows or not user_id:
        return rows
    mode = (getattr(cfg, "memory_retrieval", "semantic") or "semantic").strip().lower()
    if mode == "all" or len(rows) <= cfg.memory_semantic_min_facts:
        return rows
    if not await memory_vector.search_enabled(db):
        return rows
    try:
        anchors = _anchor_memories(rows, cfg.memory_anchor_explicit)
        hits = await memory_vector.search_similar(
            db,
            user_id,
            query_text,
            top_k=cfg.memory_top_k,
            max_distance=cfg.memory_max_distance,
            settings=cfg,
        )
        merged = _merge_memory_rows(anchors, hits)
        return merged if merged else rows
    except Exception as exc:
        log.warning("Semantic memory retrieval failed for %s: %s", user_id, exc)
        return rows


async def count_memories(db: AsyncSession, user_id: str) -> int:
    q = select(func.count()).select_from(UserMemory).where(UserMemory.user_id == user_id)
    return int((await db.execute(q)).scalar() or 0)


async def add_memory(
    db: AsyncSession, user_id: str, fact: str, source: str = "explicit",
    max_facts: int = 50, max_chars: int = 300, settings=None,
) -> UserMemory | None:
    """Store one fact. Dedups case-insensitively; at the cap the oldest
    auto memory goes first, else the oldest explicit one."""
    text = (fact or "").strip()
    if not text or not user_id:
        return None
    text = text[:max_chars]
    cfg = settings or app_settings
    rows = await list_memories(db, user_id)
    for row in rows:
        if row.fact.strip().lower() == text.lower():
            await memory_vector.embed_and_store(db, row, cfg)
            await db.commit()
            return row
    while len(rows) >= max_facts:
        victim = next((r for r in rows if r.source == "auto"), rows[0])
        await db.delete(victim)
        rows = [r for r in rows if r.id != victim.id]
    row = UserMemory(user_id=user_id, fact=text, source=source)
    db.add(row)
    await db.flush()
    await memory_vector.embed_and_store(db, row, cfg)
    await db.commit()
    await db.refresh(row)
    return row


async def delete_memory(db: AsyncSession, user_id: str, mem_id: str) -> bool:
    """Delete one memory. False when it is missing or belongs to nobody here."""
    q = select(UserMemory).where(UserMemory.id == mem_id, UserMemory.user_id == user_id)
    row = (await db.execute(q)).scalar_one_or_none()
    if row is None:
        return False
    await db.delete(row)
    await db.commit()
    return True


async def clear_memories(db: AsyncSession, user_id: str) -> int:
    """Delete all of one user's memories. Returns how many went."""
    rows = await list_memories(db, user_id)
    for row in rows:
        await db.delete(row)
    await db.commit()
    return len(rows)


def format_memories_for_prompt(rows: list, max_chars: int = 1500) -> str:
    """Render memories as a system-prompt block (newest first, "" when none)."""
    facts = [r.fact.strip() for r in rows if (r.fact or "").strip()]
    if not facts:
        return ""
    lines, used = [], 0
    for fact in reversed(facts):
        cost = len(fact) + 3
        if used + cost > max_chars:
            break
        lines.append(f"- {fact}")
        used += cost
    if not lines:
        return ""
    return "Things you remember about this user:\n" + "\n".join(lines)


async def extract_facts_from_text(text: str, settings, http, max_facts: int = 5) -> list[str]:
    """Ask Gemini for durable user facts in free text. Never raises."""
    if not (text or "").strip():
        return []
    try:
        out = await generate_gemini_text(
            _EXTRACTION_PROMPT + "\n\n" + text.strip()[:4000], settings, http
        )
    except Exception as exc:
        log.warning("Memory extraction failed: %s", exc)
        return []
    facts = []
    for line in out.splitlines():
        line = line.strip().lstrip("-*0123456789. ").strip()
        if not line or line.lower() == "none":
            continue
        facts.append(line[:300])
        if len(facts) >= max_facts:
            break
    return facts


async def maybe_extract_memories(session_factory, chat_id: str, user_id: str, settings, http) -> None:
    """Save durable user facts once the chat outgrows the summary window."""
    try:
        async with session_factory() as db:
            total = await chats.count_messages(db, chat_id)
            current = await chats.get_summary(db, chat_id)
            done = current.message_count if current else 0
            if total < settings.summary_threshold or total - done < settings.memory_extract_every:
                return
            older = await chats.list_older_than_window(db, chat_id, settings.window_messages)
            user_lines = [m.content for m in older if m.role == "user" and (m.content or "").strip()]
            if not user_lines:
                return
            blob = "\n".join(f"user: {line}" for line in user_lines[-12:])
            if current and current.summary:
                blob = f"Previous summary: {current.summary}\n\n{blob}"
            for fact in await extract_facts_from_text(blob, settings, http):
                await add_memory(
                    db, user_id, fact, source="auto",
                    max_facts=settings.memory_max_facts,
                    max_chars=settings.memory_fact_max_chars,
                    settings=settings,
                )
    except Exception as exc:
        log.warning("Background memory extraction failed for %s: %s", chat_id, exc)


async def backfill_missing_embeddings(db: AsyncSession, settings=None) -> int:
    """Embed rows saved before pgvector was enabled (safe to run at startup)."""
    cfg = settings or app_settings
    return await memory_vector.backfill_missing_embeddings(db, cfg)
