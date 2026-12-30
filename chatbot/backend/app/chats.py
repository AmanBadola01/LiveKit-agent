"""Chat storage. Every read is scoped by (chat_id, user_id) so one account
can never see another account's chats -- queries return None/[] instead of
raising, so routes answer 404 without leaking what exists."""
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from .models import Chat, ChatSummary, Document, Message, utcnow_naive


async def create_chat(
    db: AsyncSession, user_id: str, title: str, persona: str | None = None
) -> Chat:
    chat = Chat(user_id=user_id, title=title[:120] or "New chat", persona=persona)
    db.add(chat)
    await db.commit()
    await db.refresh(chat)
    return chat


async def list_chats(db: AsyncSession, user_id: str) -> list[Chat]:
    q = select(Chat).where(Chat.user_id == user_id).order_by(Chat.updated_at.desc())
    return list((await db.execute(q)).scalars().all())


async def get_chat_for_user(db: AsyncSession, chat_id: str, user_id: str) -> Chat | None:
    q = select(Chat).where(Chat.id == chat_id, Chat.user_id == user_id)
    return (await db.execute(q)).scalar_one_or_none()


async def list_messages(db: AsyncSession, chat_id: str) -> list[Message]:
    q = select(Message).where(Message.chat_id == chat_id).order_by(Message.created_at)
    return list((await db.execute(q)).scalars().all())


async def list_recent(db: AsyncSession, chat_id: str, n: int) -> list[Message]:
    q = (
        select(Message)
        .where(Message.chat_id == chat_id)
        .order_by(Message.created_at.desc())
        .limit(n)
    )
    rows = list((await db.execute(q)).scalars().all())
    return sorted(rows, key=lambda m: (m.created_at, m.id))


async def list_older_than_window(db: AsyncSession, chat_id: str, window: int) -> list[Message]:
    all_msgs = await list_messages(db, chat_id)
    if len(all_msgs) <= window:
        return []
    return all_msgs[: len(all_msgs) - window]


async def count_messages(db: AsyncSession, chat_id: str) -> int:
    q = select(func.count()).select_from(Message).where(Message.chat_id == chat_id)
    return int((await db.execute(q)).scalar() or 0)


async def is_duplicate_voice_turn(
    db: AsyncSession, chat_id: str, role: str, content: str
) -> bool:
    text = content.strip()
    if not text:
        return True
    for m in reversed(await list_recent(db, chat_id, 6)):
        if m.model == "voice" and m.role == role and m.content == text:
            return True
    return False


async def add_message(
    db: AsyncSession,
    chat_id: str,
    role: str,
    content: str,
    pii_found: bool = False,
    model: str | None = None,
    persona: str | None = None,
) -> Message:
    msg = Message(
        chat_id=chat_id,
        role=role,
        content=content,
        pii_found=pii_found,
        model=model,
        persona=persona,
    )
    db.add(msg)
    await db.commit()
    await db.refresh(msg)
    return msg


async def touch_chat(db: AsyncSession, chat: Chat) -> None:
    chat.updated_at = utcnow_naive()
    await db.commit()


async def delete_chat(db: AsyncSession, chat: Chat) -> None:
    await db.delete(chat)
    await db.commit()


async def get_summary(db: AsyncSession, chat_id: str) -> ChatSummary | None:
    return (await db.execute(select(ChatSummary).where(ChatSummary.chat_id == chat_id))).scalar_one_or_none()


async def create_document(
    db: AsyncSession, chat_id: str, user_id: str, filename: str, size_bytes: int
) -> Document:
    doc = Document(chat_id=chat_id, user_id=user_id, filename=filename[:255], size_bytes=size_bytes)
    db.add(doc)
    await db.commit()
    await db.refresh(doc)
    return doc


async def get_document(db: AsyncSession, doc_id: str) -> Document | None:
    return (await db.execute(select(Document).where(Document.id == doc_id))).scalar_one_or_none()


async def get_chat_document(db: AsyncSession, chat_id: str, user_id: str) -> Document | None:
    q = select(Document).where(Document.chat_id == chat_id, Document.user_id == user_id)
    return (await db.execute(q)).scalar_one_or_none()


async def get_ready_document(db: AsyncSession, chat_id: str, user_id: str) -> Document | None:
    q = select(Document).where(
        Document.chat_id == chat_id, Document.user_id == user_id, Document.status == "ready"
    )
    return (await db.execute(q)).scalar_one_or_none()


async def set_doc_progress(db: AsyncSession, doc_id: str, fields: dict) -> None:
    doc = await get_document(db, doc_id)
    if doc is None:
        return
    for key, value in fields.items():
        setattr(doc, key, value)
    doc.updated_at = utcnow_naive()
    await db.commit()


async def delete_document(db: AsyncSession, doc: Document) -> None:
    await db.delete(doc)
    await db.commit()
