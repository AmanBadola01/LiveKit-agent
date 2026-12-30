"""Pydantic shapes for the REST API."""
from datetime import datetime

from pydantic import BaseModel


class LoginIn(BaseModel):
    email: str
    password: str


class ChatCreate(BaseModel):
    title: str | None = None
    persona: str | None = None


class ChatOut(BaseModel):
    id: str
    title: str
    persona: str | None = None
    created_at: datetime
    updated_at: datetime


class MessageOut(BaseModel):
    id: str
    role: str
    content: str
    model: str | None = None
    persona: str | None = None
    created_at: datetime


class ChatDetail(ChatOut):
    messages: list[MessageOut]


class DocumentOut(BaseModel):
    id: str
    filename: str
    size_bytes: int
    page_count: int
    chunk_count: int
    status: str
    stage: str
    progress: int
    error: str | None = None
    created_at: datetime


class VoiceTokenIn(BaseModel):
    chat_id: str | None = None


class VoiceTokenOut(BaseModel):
    url: str
    token: str
    room: str
    chat_id: str | None = None


class VoiceDispatchIn(BaseModel):
    room: str
    chat_id: str | None = None


class VoiceUsageIn(BaseModel):
    room: str
    user_id: str = ""
    duration_s: int = 0
    turns: list[dict] = []
    usage: dict = {}


class VoiceSessionOut(BaseModel):
    id: str
    room: str
    duration_s: int
    turns: list[dict]
    usage: dict
    created_at: datetime


class PersonaOut(BaseModel):
    id: str
    name: str
    tagline: str


class ChatPersonaUpdate(BaseModel):
    persona: str


class MemoryIn(BaseModel):
    fact: str


class MemoryOut(BaseModel):
    id: str
    fact: str
    source: str | None = None
    created_at: datetime
