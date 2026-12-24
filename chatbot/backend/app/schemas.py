"""Pydantic shapes for the REST API."""
from datetime import datetime

from pydantic import BaseModel


class LoginIn(BaseModel):
    email: str
    password: str


class ChatCreate(BaseModel):
    title: str | None = None


class ChatOut(BaseModel):
    id: str
    title: str
    created_at: datetime
    updated_at: datetime


class MessageOut(BaseModel):
    id: str
    role: str
    content: str
    model: str | None = None
    created_at: datetime


class ChatDetail(ChatOut):
    messages: list[MessageOut]
