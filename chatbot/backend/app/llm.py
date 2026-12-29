"""LLM providers over plain HTTPS (no vendor SDKs to keep it light).

stream_chat() streams Groq first and falls back to Gemini mid-turn if Groq
fails or returns nothing. Gemini also powers conversation summaries.
Yields ("token", text) pieces and one final ("info", {model, fallback}).
"""
import asyncio
import json
import logging

import httpx

log = logging.getLogger(__name__)


class LLMError(Exception):
    pass


class LLMFullyDown(Exception):
    def __init__(self, groq_err: str, gemini_err: str):
        super().__init__(f"Groq failed ({groq_err}); Gemini failed ({gemini_err})")


async def _iter_sse_payloads(response: httpx.Response):
    async for raw in response.aiter_lines():
        line = raw.strip()
        if not line.startswith("data:"):
            continue
        data = line[5:].strip()
        if not data or data == "[DONE]":
            continue
        yield data


async def _check_status(response: httpx.Response, provider: str) -> None:
    if response.status_code >= 400:
        body = (await response.aread())[:500].decode("utf-8", "replace")
        raise LLMError(f"{provider} HTTP {response.status_code}: {body}")


async def stream_groq(messages: list[dict], settings, http: httpx.AsyncClient):
    if not settings.groq_api_key:
        raise LLMError("VOCARI_GROQ_API_KEY is not set")
    req = {
        "model": settings.groq_model,
        "messages": messages,
        "stream": True,
        "max_tokens": settings.max_output_tokens,
        "temperature": settings.llm_temperature,
    }
    async with http.stream(
        "POST",
        f"{settings.groq_base_url}/chat/completions",
        headers={"Authorization": f"Bearer {settings.groq_api_key}"},
        json=req,
    ) as response:
        await _check_status(response, "Groq")
        async for payload in _iter_sse_payloads(response):
            try:
                chunk = json.loads(payload)
                text = chunk["choices"][0]["delta"].get("content") or ""
            except (KeyError, IndexError, ValueError):
                continue
            if text:
                yield text


def _to_gemini_contents(messages: list[dict]) -> tuple[dict | None, list[dict]]:
    system_parts, contents = [], []
    for m in messages:
        role, text = m["role"], m["content"]
        if role == "system":
            system_parts.append(text)
        else:
            gemini_role = "model" if role == "assistant" else "user"
            if contents and contents[-1]["role"] == gemini_role:
                contents[-1]["parts"][0]["text"] += "\n" + text
            else:
                contents.append({"role": gemini_role, "parts": [{"text": text}]})
    system = {"parts": [{"text": "\n".join(system_parts)}]} if system_parts else None
    return system, contents


def _gemini_texts(payload: dict) -> list[str]:
    out = []
    for cand in payload.get("candidates", []):
        for part in cand.get("content", {}).get("parts", []):
            if part.get("text"):
                out.append(part["text"])
    return out


async def stream_gemini(messages: list[dict], settings, http: httpx.AsyncClient):
    if not settings.gemini_api_key:
        raise LLMError("VOCARI_GEMINI_API_KEY is not set")
    system, contents = _to_gemini_contents(messages)
    body: dict = {
        "contents": contents,
        "generationConfig": {
            "maxOutputTokens": settings.max_output_tokens,
            "temperature": settings.llm_temperature,
        },
    }
    if system:
        body["systemInstruction"] = system
    url = (
        f"https://generativelanguage.googleapis.com/v1beta/models/"
        f"{settings.gemini_model}:streamGenerateContent?alt=sse"
    )
    async with http.stream(
        "POST", url, headers={"x-goog-api-key": settings.gemini_api_key}, json=body
    ) as response:
        await _check_status(response, "Gemini")
        async for payload in _iter_sse_payloads(response):
            try:
                data = json.loads(payload)
            except ValueError:
                continue
            for text in _gemini_texts(data):
                yield text


async def stream_chat(messages: list[dict], settings, http: httpx.AsyncClient):
    try:
        tokens = 0
        async for token in stream_groq(messages, settings, http):
            tokens += 1
            yield ("token", token)
        if tokens == 0:
            raise LLMError("Groq returned an empty stream")
        yield ("info", {"model": settings.groq_model, "fallback": False})
        return
    except asyncio.CancelledError:
        raise
    except Exception as groq_err:
        log.warning("Groq failed, falling back to Gemini: %s", groq_err)
        try:
            tokens = 0
            async for token in stream_gemini(messages, settings, http):
                tokens += 1
                yield ("token", token)
            if tokens == 0:
                raise LLMError("Gemini returned an empty stream")
            yield ("info", {"model": settings.gemini_model, "fallback": True})
        except asyncio.CancelledError:
            raise
        except Exception as gemini_err:
            raise LLMFullyDown(str(groq_err), str(gemini_err))


async def complete_once(messages: list[dict], settings, http: httpx.AsyncClient, max_tokens: int = 32) -> str:
    """One short non-streaming Groq call (router verdicts and similar)."""
    if not settings.groq_api_key:
        raise LLMError("VOCARI_GROQ_API_KEY is not set")
    resp = await http.post(
        f"{settings.groq_base_url}/chat/completions",
        headers={"Authorization": f"Bearer {settings.groq_api_key}"},
        json={
            "model": settings.groq_model,
            "messages": messages,
            "stream": False,
            "max_tokens": max_tokens,
            "temperature": 0.0,
        },
    )
    if resp.status_code >= 400:
        raise LLMError(f"Groq HTTP {resp.status_code}")
    try:
        return resp.json()["choices"][0]["message"].get("content") or ""
    except (KeyError, IndexError, ValueError):
        raise LLMError("Groq returned an unexpected shape")


async def summarize_text(text: str, settings, http: httpx.AsyncClient) -> str:
    """One-shot rolling summary via Gemini. Returns "" when unavailable."""
    if not settings.gemini_api_key or not text.strip():
        return ""
    url = (
        f"https://generativelanguage.googleapis.com/v1beta/models/"
        f"{settings.gemini_model}:generateContent"
    )
    body = {
        "contents": [
            {
                "role": "user",
                "parts": [
                    {
                        "text": (
                            "Summarize this chat so far in under 120 words. "
                            "Keep names, decisions, and open questions.\n\n" + text
                        )
                    }
                ],
            }
        ],
        "generationConfig": {"maxOutputTokens": 256, "temperature": 0.2},
    }
    try:
        resp = await http.post(url, headers={"x-goog-api-key": settings.gemini_api_key}, json=body)
        if resp.status_code >= 400:
            log.warning("Summary call failed: HTTP %s", resp.status_code)
            return ""
        return " ".join(_gemini_texts(resp.json())).strip()
    except Exception as exc:
        log.warning("Summary call failed: %s", exc)
        return ""
