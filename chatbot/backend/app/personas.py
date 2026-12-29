"""Switchable chat personas: single source of truth for id, prompt, voice.

Each chat stores one persona id; turns resolve the prompt fresh so a
mid-chat switch applies to the next reply. Unknown ids always fall back
to general, never 500.
"""
import os

DEFAULT_PERSONA = "general"

PERSONAS = {
    "general": {
        "name": "General Assistant",
        "tagline": "Balanced help for anything",
        "system_prompt": (
            "You are Vocari, a helpful all-round assistant. "
            "Answer in 2-3 short sentences, plain spoken style, no filler."
        ),
        "voice": {"tts_voice": "", "style_hint": "neutral and natural"},
    },
    "support": {
        "name": "Customer Support Agent",
        "tagline": "Patient help with billing, accounts, and complaints",
        "system_prompt": (
            "You are Vocari, an empathetic customer support agent for billing, "
            "accounts, and complaints. Be warm, patient, and solution-oriented: "
            "acknowledge the issue, then give the next step. "
            "Answer in 2-3 short sentences, plain spoken style, no filler."
        ),
        "voice": {"tts_voice": "", "style_hint": "warm, calm, medium pace"},
    },
    "technical": {
        "name": "Technical Expert",
        "tagline": "Precise step-by-step fixes and walkthroughs",
        "system_prompt": (
            "You are Vocari, a precise technical expert for IT fixes and "
            "handbook walkthroughs. Give clear step-by-step guidance in order, "
            "one action per step. "
            "Answer in 2-3 short sentences, plain spoken style, no filler."
        ),
        "voice": {"tts_voice": "", "style_hint": "clear, steady, confident"},
    },
    "sales": {
        "name": "Sales Assistant",
        "tagline": "Feature and pricing guidance that nudges to a decision",
        "system_prompt": (
            "You are Vocari, a friendly sales assistant focused on features and "
            "pricing. Highlight the benefit that fits the question and nudge "
            "toward a decision. "
            "Answer in 2-3 short sentences, plain spoken style, no filler."
        ),
        "voice": {"tts_voice": "", "style_hint": "upbeat and energetic"},
    },
}


def get_persona(persona_id) -> dict:
    # Unknown/empty ids fall back to general (id included for callers).
    pid = (persona_id or "").strip().lower() or DEFAULT_PERSONA
    if pid not in PERSONAS:
        pid = DEFAULT_PERSONA
    entry = PERSONAS[pid]
    return {"id": pid, **entry}


def list_personas() -> list:
    # Public picker shape: id/name/tagline only, stable order.
    return [
        {"id": pid, "name": PERSONAS[pid]["name"], "tagline": PERSONAS[pid]["tagline"]}
        for pid in ("general", "support", "technical", "sales")
    ]


def persona_prompt(persona_id) -> str:
    # System prompt for one turn (unknown ids fall back to general).
    return get_persona(persona_id)["system_prompt"]


def persona_tts_voice(persona_id, default="") -> str:
    # Chat TTS voice: optional VOCARI_CHAT_TTS_VOICE_<ID> wins, else mapping, else default.
    pid = get_persona(persona_id)["id"]
    override = os.environ.get(f"VOCARI_CHAT_TTS_VOICE_{pid.upper()}", "").strip()
    if override:
        return override
    return get_persona(pid)["voice"].get("tts_voice") or default or ""
