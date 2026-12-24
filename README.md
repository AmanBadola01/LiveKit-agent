# Vocari — Voice + Chat Assistant (LiveKit Project)

One project, two services: a production login system (Next.js) and a streaming
AI chatbot (FastAPI). Both run on this laptop and share one Postgres-backed
login session. Build order: chatbot → RAG → voice agent.

## Structure

```
LiveKit/
  README.md        <- this file (the only README)
  dev.py           <- one command to run everything (see below)
  login/           <- Next.js login app (signup, verify, login, OAuth, sessions)
  chatbot/         <- FastAPI chatbot (REST + WebSocket streaming + basic UI)
  docs/            <- decisions, stack, build rules (start with instructions.md)
```

| Service | Folder | URL |
|---|---|---|
| Login | `login/` | http://localhost:3000 |
| Chatbot | `chatbot/backend/` | http://localhost:8000 |

Always use `localhost` (not `127.0.0.1`) so both apps share the login cookie.
After any sign-in flow (login, Google, reset → login), you land on the chatbot.

## Run everything (one command)

From this folder (needs Python 3.10+ and Node 20+):

```
py dev.py
```

First run also installs both apps' dependencies and checks env files; later
runs just boot. It starts login, waits for it, then starts the chatbot, shows
both logs tagged `[login]` / `[chatbot]`, and Ctrl+C stops both. Open
http://localhost:8000 → sign in with your login-app account → chat.

Prerequisites (one-time): local Postgres 16+ with role + DB
(`CREATE USER app ...; CREATE DATABASE livekit_login OWNER app;`),
`login/.env.local` filled (copy from `.env.example`, including
`NEXT_PUBLIC_POST_LOGIN_URL=http://localhost:8000`), chatbot `.env` filled
(copy `chatbot/backend/env.example.txt` to `.env`): set both API keys AND
`VOCARI_LOGIN_DATABASE_URL` — copy `DATABASE_URL` verbatim from
`login/.env.local` (any `postgres://` scheme works, converted automatically).

## Run separately (optional)

Login, from `login/`: `npm install` → `npm run db:migrate` → `npm run dev`.
Chatbot, from `chatbot/backend/`: venv → `pip install -r requirements.txt` →
`python -m uvicorn app.main:app --host 127.0.0.1 --port 8000`.

Checks: `npm test` + `npm run typecheck` + `npm run build` (login),
`python -m pytest` — 21 tests (chatbot).

## How they connect

- The chatbot shows its own sign-in screen and proxies email+password to the
  login app server-side, then mirrors the login session cookie on its own host.
- Auth side-flows (signup, forgot/reset, Google) run on the login app; after
  completion the login app redirects to `NEXT_PUBLIC_POST_LOGIN_URL` (chatbot).
- Chat requests validate that cookie against the shared login Postgres
  (`sha256(secret)` → `sessions.refresh_hash`, not revoked, not expired).
- Point `VOCARI_LOGIN_DATABASE_URL` (chatbot `.env`) at the same Postgres URL
  the login app uses (`DATABASE_URL` in `login/.env.local`).
- The chatbot never writes to the login database; the login app owns that schema.

## Key facts

- Chatbot streams Groq first, falls back to Gemini mid-turn; Gemini also writes
  rolling conversation summaries (sliding window + summary memory).
- Safety: per-account chat isolation, 4000-char input cap, prompt-injection
  screen, PII redaction in logs, 30 msgs/min per-user limit.
- Login: Argon2id passwords, opaque rotating sessions (30-day TTL), single-use
  verify/reset links, Google OAuth, Postgres rate limits, audit log.
- Decisions, stack, personas, and build rules: `docs/instructions.md`.

## Before real deployment

Tighten chatbot CORS · vendor `marked`/`dompurify` instead of CDN · Postgres for both
chatbot DB URLs · HTTPS so cookies are Secure · Redis rate limits for replicas.
