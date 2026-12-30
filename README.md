# Vocari

Production-oriented **text + voice AI assistant** with shared sign-in, streaming chat, PDF-grounded answers (RAG), optional LiveKit voice calls, and an editorial web UI.

## Screenshots

| Chat & voice home | Personas | How it works |
| --- | --- | --- |
| ![Chat and voice modes](chatbot/frontend/assets/about/two-modes-hero.png) | ![Persona picker](chatbot/frontend/assets/personas/general-voice-hero.png) | ![Architecture overview](chatbot/frontend/assets/about/how-it-works-hero.png) |

Static marketing pages and the signed-in app (`index.html`, `agent.html`, `voice.html`) share the same visual system (dark editorial layout, responsive nav).

## What you get

- **Auth (Next.js)** — Email/password with verification, password reset, Google OAuth, Argon2id, rotating sessions in Postgres, rate limits and audit logging.
- **Chat (FastAPI + WebSocket)** — Groq-first streaming with Gemini fallback; per-user chat history; PDF attach with ingest → chunk → embed → cite-on-answer RAG.
- **Voice (LiveKit worker)** — Room token + dispatch APIs; worker reports usage; voice UI links from chat when `LIVEKIT_*` is configured.
- **One session** — Login cookie is validated against the same Postgres the login app uses; chatbot reads sessions only (no writes to auth tables).
- **Guardrails** — Input length cap, injection screening, PII redaction in logs, per-user rate limits, account-isolated chats.

## Architecture

```mermaid
flowchart LR
  Browser["Browser\nlocalhost:8080"]
  Caddy["Caddy proxy"]
  Login["login/\nNext.js :3000"]
  API["chatbot/backend\nFastAPI :8000"]
  PG[("Postgres\nsessions + users")]
  Worker["chatbot/voice-agent\nLiveKit worker"]
  LK["LiveKit Cloud"]

  Browser --> Caddy
  Caddy -->|"/ auth/*"| Login
  Caddy -->|"/"| API
  Login --> PG
  API --> PG
  API --> Worker
  Worker --> LK
```

Use the **proxy URL** in the browser (`http://localhost:8080`, not `127.0.0.1`) so the session cookie is shared across login and chat.

## Tech stack

| Layer | Choices |
| --- | --- |
| Login | Next.js 15, React 19, Postgres, Zod, Vitest |
| API | FastAPI, SQLAlchemy async, WebSockets, httpx |
| LLM | Groq (primary), Gemini (fallback / summaries) |
| RAG | PDF ingest, embeddings, vector retrieval |
| Voice | LiveKit Agents, Cartesia TTS (via inference), Silero VAD |
| Dev orchestration | `dev.py` + Caddy (`Caddyfile`) |

## Quick start

**Requirements:** Python 3.10+, Node 20+, Postgres 16+, [Caddy](https://caddyserver.com/) on `PATH`. API keys for Groq and Gemini; LiveKit credentials optional (voice skipped if missing).

1. **Clone** and from the repo root:

   ```bash
   py dev.py
   ```

   First run installs dependencies and checks env files; later runs start services only.

2. **Postgres** (once):

   ```sql
   CREATE USER app WITH PASSWORD 'your_password';
   CREATE DATABASE livekit_login OWNER app;
   ```

3. **Login app** — copy `login/.env.example` → `login/.env.local`, set `DATABASE_URL`, SMTP/Google if used, and:

   ```env
   APP_URL=http://localhost:8080
   NEXT_PUBLIC_POST_LOGIN_URL=http://localhost:8080/agent.html
   ```

   Migrate: `cd login && npm run db:migrate`

4. **Chatbot** — copy `chatbot/backend/env.example.txt` → `chatbot/backend/.env`. Set Groq/Gemini keys and point `VOCARI_LOGIN_DATABASE_URL` at the **same** Postgres as `DATABASE_URL` in login (async URL is fine).

5. **Voice (optional)** — copy `chatbot/voice-agent/env.example.txt` → `chatbot/voice-agent/.env` with `LIVEKIT_*` and matching report secret.

6. Open **http://localhost:8080** → sign in → chat or voice.

## Repository layout

```
├── dev.py              # Start login + chatbot + Caddy (+ voice worker if configured)
├── Caddyfile           # Routes / → chatbot, /auth → login
├── login/              # Next.js auth app (base path /auth)
├── chatbot/
│   ├── backend/        # FastAPI API + static frontend
│   ├── frontend/       # HTML/CSS/JS UI + assets
│   └── voice-agent/    # LiveKit agent worker
└── docs/instructions.md  # Product decisions and build rules
```

## Development

| Area | Command |
| --- | --- |
| Login tests / build | `cd login && npm test && npm run typecheck && npm run build` |
| Chatbot tests | `cd chatbot/backend && python -m pytest` |
| Voice agent tests | `cd chatbot/voice-agent && python -m pytest` |

CI (`.github/workflows/ci.yml`) runs login unit tests, typecheck, and production build on push/PR.

## Security notes

- Never commit `.env` / `.env.local`; examples use placeholders only.
- Register Google OAuth redirect: `http://localhost:8080/auth/api/auth/google/callback` when using `dev.py`.
- Before production: HTTPS, strict CORS, secure cookies, Postgres for both app DBs, and review rate-limit strategy for multiple replicas.

## Further reading

Product and stack decisions: [`docs/instructions.md`](docs/instructions.md).