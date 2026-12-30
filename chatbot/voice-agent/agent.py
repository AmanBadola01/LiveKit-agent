"""Vocari voice worker (v1: simple conversation, one voice).

Run locally (from chatbot/voice-agent):  python agent.py dev
"""
import asyncio
import json
import logging
import time

from livekit import agents
from livekit.agents import Agent, AgentSession, RoomInputOptions, inference, room_io
from livekit.plugins import silero

from config import get_settings
from context import append_voice_turn, fetch_voice_context
from handoff import resolve_handoff
from prompts import (
    CONTINUATION_GREETING,
    DEFAULT_SYSTEM_PROMPT,
    GREETING_INSTRUCTION,
    build_continuation_prompt,
)
from usage import VoiceReport, post_report

log = logging.getLogger("vocari-voice")


def _first_remote_participant(room) -> tuple[str, str]:
    for p in room.remote_participants.values():
        return getattr(p, "metadata", "") or "", getattr(p, "identity", "") or ""
    return "", ""


def _chat_item_text(item) -> str:
    if item is None:
        return ""
    text = getattr(item, "text_content", None)
    if text:
        return str(text).strip()
    content = getattr(item, "content", "")
    if isinstance(content, str):
        return content.strip()
    return ""


async def entrypoint(ctx: agents.JobContext):
    cfg = get_settings()
    problems = cfg.validate_ready()
    if problems:
        for line in problems:
            log.error(line)
        raise SystemExit("Voice worker is missing LiveKit credentials. See voice-agent/.env.")

    await ctx.connect()
    loop = asyncio.get_running_loop()

    job_meta = getattr(ctx.job, "metadata", "") or ""
    p_meta, p_ident = _first_remote_participant(ctx.room)
    chat_id, user_id = resolve_handoff(job_meta, p_meta, p_ident)
    if not cfg.report_secret:
        log.warning("VOCARI_VOICE_REPORT_SECRET is empty — voice turns will not save to chat history.")

    if chat_id and user_id:
        log.info("Voice handoff chat_id=%s user_id=%s", chat_id, user_id)
    else:
        log.warning(
            "No chat handoff metadata (job=%r, participant=%r). "
            "Open voice from a chat (Voice button) so chat_id is set.",
            job_meta[:80] if job_meta else "",
            p_meta[:80] if p_meta else "",
        )

    system_instructions = DEFAULT_SYSTEM_PROMPT
    greeting = GREETING_INSTRUCTION
    if chat_id and user_id and cfg.report_secret:
        ctx_data = await fetch_voice_context(cfg.backend_url, cfg.report_secret, chat_id, user_id)
        if ctx_data and ctx_data.get("messages"):
            system_instructions = build_continuation_prompt(ctx_data["messages"])
            greeting = CONTINUATION_GREETING

    tts_kwargs = {"model": cfg.tts_model}
    if cfg.tts_voice:
        tts_kwargs["voice"] = cfg.tts_voice

    session = AgentSession(
        stt=inference.STT(model=cfg.stt_model, language=cfg.stt_language),
        llm=inference.LLM(model=cfg.llm_model),
        tts=inference.TTS(**tts_kwargs),
        vad=silero.VAD.load(),
    )

    report = VoiceReport(room=ctx.room.name, started_at=time.time())
    handoff = {"chat_id": chat_id, "user_id": user_id}

    async def publish(kind: str, text: str):
        try:
            await ctx.room.local_participant.publish_data(
                json.dumps({"type": kind, "text": text}), reliable=True
            )
        except Exception as exc:
            log.debug("publish_data failed: %s", exc)

    @ctx.room.on("participant_connected")
    def _on_participant(participant, *_):
        if not report.user_id:
            report.user_id = participant.identity
        if not handoff["chat_id"] or not handoff["user_id"]:
            c, u = resolve_handoff(
                job_meta,
                getattr(participant, "metadata", "") or "",
                getattr(participant, "identity", "") or "",
            )
            if c:
                handoff["chat_id"] = c
            if u:
                handoff["user_id"] = u

    @session.on("speech_created")
    def _on_speech_created(ev):
        """Publish assistant text as soon as the speech handle gets LLM output."""
        handle = getattr(ev, "speech_handle", None)
        if not handle:
            return
        last = {"text": ""}

        def _maybe_publish_assistant(item) -> None:
            role = getattr(item, "role", None)
            if role != "assistant":
                return
            text = _chat_item_text(item)
            if not text or text == last["text"]:
                return
            last["text"] = text
            loop.create_task(publish("reply_live", text))

        def _on_speech_item(item) -> None:
            _maybe_publish_assistant(item)

        handle._add_item_added_callback(_on_speech_item)
        for existing in handle.chat_items:
            _maybe_publish_assistant(existing)

    @session.on("user_input_transcribed")
    def _on_user_transcript(ev):
        if getattr(ev, "is_final", False):
            text = getattr(ev, "transcript", "") or ""
            report.add_turn("user", text)
            loop.create_task(publish("heard", text))
            cid, uid = handoff["chat_id"], handoff["user_id"]
            if cid and uid and text.strip() and cfg.report_secret:
                loop.create_task(
                    append_voice_turn(
                        cfg.backend_url, cfg.report_secret, cid, uid, "user", text
                    )
                )

    @session.on("conversation_item_added")
    def _on_item_added(ev):
        msg = getattr(ev, "item", None)
        role = getattr(msg, "role", "")
        text = _chat_item_text(msg)
        if role == "assistant" and text:
            report.add_turn("assistant", text)
            # UI text is delivered via lk.transcription (synced to audio). Keep data
            # channel only as a fallback for older clients.
            loop.create_task(publish("reply", text))
            cid, uid = handoff["chat_id"], handoff["user_id"]
            if cid and uid and cfg.report_secret:
                loop.create_task(
                    append_voice_turn(
                        cfg.backend_url,
                        cfg.report_secret,
                        cid,
                        uid,
                        "assistant",
                        text,
                    )
                )

    @session.on("session_usage_updated")
    def _on_usage(ev):
        try:
            report.usage = dict(getattr(ev, "usage", {}) or {})
        except Exception:
            pass

    @ctx.room.on("disconnected")
    def _on_disconnect(*_):
        report.ended_at = time.time()

        async def _send():
            ok = await post_report(cfg.backend_url, cfg.report_secret, report)
            log.info("Call report for %s: %s", report.room, "stored" if ok else "NOT stored")

        try:
            loop.create_task(_send())
        except RuntimeError:
            pass

    await session.start(
        room=ctx.room,
        agent=Agent(instructions=system_instructions),
        room_input_options=RoomInputOptions(),
        room_options=room_io.RoomOptions(
            text_output=room_io.TextOutputOptions(sync_transcription=True),
        ),
    )
    await session.generate_reply(instructions=greeting)


if __name__ == "__main__":
    agents.cli.run_app(
        agents.WorkerOptions(
            entrypoint_fnc=entrypoint,
            agent_name=get_settings().agent_name,
        )
    )