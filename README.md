# Vocari — chat + voice assistant with PDF answers (local-first)

Vocari is a local-first assistant: text chat and voice calls that share one conversation thread, with answers grounded in an attached PDF.
Sign in once through the login app, then chat in the Agent workspace or continue the same chat by voice.
One command (`py dev.py`) runs the login app, the chat API, the front-door proxy, and the voice worker.

## Screenshots

| Home | Agent chat |
|---|---|
| ![Home page with hero, feature sections, and footer](docs/screenshots/01-home.png) | ![Agent chat workspace with thread, history sidebar, and composer](docs/screenshots/02-agent-chat.png) |
| Voice call | Personas |
| ![Voice call screen with controls and live transcript](docs/screenshots/03-voice-call.png) | ![Personas page with the four assistant cards](docs/screenshots/04-personas.png) |
| About | PDF + RAG |
| ![About page explaining the two modes](docs/screenshots/05-about.png) | ![Chat answer grounded in an attached PDF with page citations](docs/screenshots/06-pdf-rag.png) |
| Login | |
| ![Login page with email/password and Google sign-in](docs/screenshots/07-login.png) | |

Screenshots: save your captures as the filenames above; no external image hosts.

## Features

### 1. Site: Home, Agent, Personas, About, Voice

Five pages on the chatbot frontend, all behind sign-in. Home (`/`) introduces the product and links into the Agent. Agent (`/agent.html`) is the chat workspace. Personas (`/personas.html`) presents the four assistants. About (`/about.html`) explains the two modes. Voice (`/voice.html?chat_id=...`) is the call screen for one chat.

- Where to click: the top nav on every page (Home, Agent, Personas, About); the Agent opens at `/agent.html?chat_id=...` per chat.
- Theme: editorial light theme (paper `#F4F0E6`); phone and tablet get a stacked layout while laptop widths are unchanged (`editorial-responsive.css`).
- Screenshot: `01-home.png` (Home), `05-about.png` (About).

### 2. Text chat: streaming replies, markdown, stop, history sidebar

Replies stream token by token over the `/ws/chat` WebSocket and render as markdown. A Stop button in the composer cancels the turn. The left sidebar lists your chats with a New conversation button, per-chat open (`/agent.html?chat_id=...`), and delete.

- Where to click: Agent page → type in the composer → Send; Stop appears while streaming; sidebar for history.
- Sidebar covers create, list, open, and delete. `PATCH /api/chats/{id}` switches the chat's persona only; there is no rename endpoint.
- Screenshot: `02-agent-chat.png`.

### 3. Spoken replies: every chat reply also speaks

Each assistant sentence is also spoken through `POST /api/chat/tts` (LiveKit Inference, `cartesia/sonic-2` by default). The sentence being spoken shows in a speak line under the thread.

- Where to click: the speaker toggle in the sidebar footer turns spoken replies on/off (on by default, remembered per tab).
- Screenshot: `02-agent-chat.png` (speaker toggle in the sidebar, speak line under the thread).

### 4. Voice calls: LiveKit mic call on the same chat

The call screen connects to LiveKit Cloud with a per-user room token, enables the mic, and shows a live transcript panel. Voice turns are saved into the same chat transcript (marked `model="voice"`, deduplicated), so text and voice stay in one thread.

- Where to click: in the Agent composer, press the copper voice button — it deep-links to `/voice.html?chat_id=...` for the open chat. On the call screen: mute/unmute, retry-mic on blocked permission, back to the Agent when done.
- Note: the composer voice button is the entry point; there is no separate "Continue in voice" topbar link in the current UI.
- Screenshot: `03-voice-call.png`.

### 5. PDF attach + RAG: cited answers from your document

Attach one PDF per chat with the paperclip button (max 25 MB / 200 pages). Ingest shows live progress (uploading → extracting → chunking → embedding → ready). Document questions get grounded answers with `[n]` citations plus a Sources line with page labels; when the document has no evidence, the reply says it plainly instead of guessing. Re-uploading replaces the chat's PDF.

- Where to click: paperclip in the composer → pick a PDF → ask about it; the doc chip shows filename, page count, and chunk count.
- Storage: per-chat FAISS index at `chatbot/backend/vectors/{chat_id}.faiss` plus `{chat_id}.meta.json`.
- Screenshot: `06-pdf-rag.png`.

### 6. Shared RAG: voice answers from the same PDF

Voice calls read the same attached PDF as chat: the worker plans each turn through `POST /api/voice/internal/rag-turn` with the call's `chat_id`, and retrieval is scoped to that chat and user. One chat's document never leaks into another chat.

- Where to click: attach the PDF in the Agent first, then start the voice call from that chat and ask document questions.
- Screenshots: `06-pdf-rag.png` (the attached PDF), `03-voice-call.png` (voice answers from it).

### 7. Personas: 4 assistants, switchable mid-chat

Ids `general`, `support`, `technical`, `sales`: General Assistant (default), Customer Support Agent, Technical Expert, Sales Assistant. The Personas page has a card and intro audio per persona. Inside a chat, the persona dots in the Agent header switch the style from the next reply on; unknown ids fall back to `general`. The active persona carries into voice calls (style prompt plus per-persona TTS voice).

- Where to click: `/personas.html` to browse; the persona dots in the Agent header to switch mid-chat.
- Screenshot: `04-personas.png`.

### 8. User-wise memory: facts carry across chats, history stays per-chat

Durable facts ("remember that I prefer short answers", "my name is …") are stored per user and recalled in every later chat and call for that user only — something told in chat 1 is available in chat 10. Chat message history stays isolated per chat per user: every read is scoped by `(chat_id, user_id)`.

- Where to click: just chat — say "remember …" in the Agent; inspect or clear via `GET /api/memories`, `POST /api/memories`, `DELETE /api/memories`, `DELETE /api/memories/{id}`.
- Screenshot: `02-agent-chat.png` (memory works inside the Agent chat; rows are inspectable via the API above).

### 9. Auth: email/password + Google, sessions in Postgres

The Next.js login app is served under `/auth`: signup, login (email/password with argon2 plus "Continue with Google" OAuth with PKCE), forgot/reset password (single-use tokens; a reset revokes all sessions), email verify page, rotating sessions stored in the Postgres `sessions` table (30-day TTL, `sha256(secret)` lookup), logout and logout-everywhere. A successful login lands on `/agent.html` (or `NEXT_PUBLIC_POST_LOGIN_URL` when set).

- Where to click: `/auth/login`, `/auth/signup`, `/auth/forgot-password`, `/auth/verify`.
- Screenshot: `07-login.png`.

## Architecture

```mermaid
flowchart LR
    U["Browser"] --> P["Caddy :8080<br/>single front door"]
    P -->|"/"| A["Chatbot API :8000<br/>FastAPI + static UI"]
    P -->|"/auth"| L["Login app :3000<br/>Next.js"]
    L --> PG[("Postgres<br/>users + sessions")]
    A -->|read-only session checks| PG
    A --> CDB[("Chatbot DB<br/>chats, docs, memories")]
    A --> VEC[("vectors/{chat_id}.faiss<br/>per-chat FAISS")]
    U -->|mic + transcripts| LC["LiveKit Cloud"]
    W["Voice worker"] -->|agent session| LC
    W -->|"context, RAG turns, reports"| A
```

One front door, one cookie. The browser only ever talks to `http://localhost:8080`: Caddy routes `/` to the chatbot API on :8000 and `/auth` to the login app on :3000, so both share the `session` cookie (always use `localhost`, never `127.0.0.1`). The chatbot never owns auth state — it validates each request's cookie against the login Postgres `sessions` table read-only, and proxies login/logout to the login app.

## Tech stack

| Part | Stack | Versions (from repo files) |
|---|---|---|
| Login app (`login/`) | Next.js, React, TypeScript, `pg`, argon2, nodemailer, zod | next ^15, react ^19, typescript ^5.6, vitest ^2.1, node >= 20 (`.nvmrc`: 20) |
| Chat API (`chatbot/backend/`) | FastAPI + uvicorn, SQLAlchemy, httpx | fastapi >= 0.115, uvicorn >= 0.30, sqlalchemy >= 2.0, asyncpg + aiosqlite, pydantic >= 2 |
| RAG | PyMuPDF extract, local BGE embeddings, per-chat FAISS | pymupdf >= 1.24, sentence-transformers >= 3.0 (`BAAI/bge-small-en-v1.5`), faiss-cpu == 1.16.1 |
| Chat LLM | Groq primary, Gemini fallback + summaries | `llama-3.1-8b-instant` / `gemini-2.0-flash` (config defaults) |
| Chat TTS + voice | LiveKit Cloud; worker on livekit-agents | livekit-agents == 1.9.7, STT `deepgram/nova-3`, TTS `cartesia/sonic-2`, worker LLM `google/gemma-4-31b-it`, worker Python 3.10–3.12 |
| Data | Postgres for login sessions; chatbot DB is SQLite by default, Postgres-ready; pgvector optional | pgvector == 0.3.6 (semantic memory / message vectors) |
| Front door | Caddy | `:8080`, chatbot at `/`, login under `/auth` |

## Quick start (Windows, PowerShell)

```powershell
# 0) Prerequisites: Python (py), Node 20+, Caddy, and Postgres 14+ running locally.
py --version; node --version; caddy version

# 1) Create the login role + database (must match DATABASE_URL in login/.env.local).
psql -U postgres -c "CREATE USER app WITH PASSWORD 'app_dev_password';"
psql -U postgres -c "CREATE DATABASE livekit_login OWNER app;"

# 2) From the repo root, copy the env examples and fill in real secrets.
copy login\.env.example login\.env.local
copy chatbot\backend\env.example.txt chatbot\backend\.env
copy chatbot\voice-agent\env.example.txt chatbot\voice-agent\.env
```

Fill in: `DATABASE_URL` (same value copied verbatim into the chatbot `.env` as `VOCARI_LOGIN_DATABASE_URL`), `SMTP_*`, `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET`, `VOCARI_GROQ_API_KEY`, `VOCARI_GEMINI_API_KEY`, `VOCARI_VOICE_REPORT_SECRET` (same string in backend and voice-agent `.env`), and `LIVEKIT_URL`/`LIVEKIT_API_KEY`/`LIVEKIT_API_SECRET`.

```powershell
# 3) Login deps + database tables.
cd login; npm install; npm run db:migrate; cd ..

# 4) Run everything: login :3000 + API :8000 + Caddy :8080 (+ voice worker when LIVEKIT_* is set).
py dev.py
```

Then open `http://localhost:8080` (use `localhost`, not `127.0.0.1`, so the login cookie is shared). Without `LIVEKIT_*` keys the voice worker is skipped with a warning and chat still works. The first RAG use downloads the embedding model once. `Ctrl+C` stops everything.

## Repo layout

```text
LiveKit/
├── dev.py                    # one command: login :3000 + API :8000 + Caddy :8080 + voice worker
├── Caddyfile                 # :8080 front door: / -> :8000, /auth -> :3000
├── README.md                 # this file
├── docs/
│   ├── instructions.md       # standing rules for agents working here
│   └── screenshots/          # UI captures referenced above (save PNGs here)
├── login/                    # Next.js auth app (basePath /auth)
│   ├── app/login|signup|forgot-password|reset-password|verify/  # pages
│   ├── app/api/auth/*/       # login, logout, logout-all, me, refresh, signup, forgot, reset, verify, google
│   ├── lib/                  # session, google, mailer, tokens, passwords
│   ├── migrations/           # 001_init.sql, 002_rate_limits.sql
│   └── scripts/migrate.mjs   # npm run db:migrate
├── chatbot/backend/          # FastAPI: REST chats/history/docs + /ws/chat streaming + static UI
│   ├── app/main.py           # routes, websocket, lifespan
│   ├── app/chats.py          # storage, every read scoped by (chat_id, user_id)
│   ├── app/rag/              # chunking, embeddings, per-chat FAISS store, router
│   ├── app/personas.py       # general|support|technical|sales
│   ├── app/memories.py       # per-user facts (+ memory_vector.py for semantic recall)
│   ├── app/voice_api.py, app/voice_handoff.py  # tokens, dispatch, turns, voice RAG
│   ├── app/chat_tts*.py      # spoken replies for chat
│   ├── vectors/              # local only: {chat_id}.faiss + {chat_id}.meta.json
│   └── tests/                # pytest suite
├── chatbot/frontend/         # static UI: index, agent, personas, about, voice (+ assets, shared JS/CSS)
└── chatbot/voice-agent/      # LiveKit worker: agent.py, handoff.py, prompts.py, context.py
```

## Tests

| Area | Command (from repo root, PowerShell) | What it runs |
|---|---|---|
| Login unit tests | `cd login; npm test` | vitest suite (8 files; 35/36 pass on this laptop, 1 pre-existing failure in `tests/google-redirect.test.ts`) |
| Login build | `cd login; npm run build` | Next.js production build |
| Login migrations | `cd login; npm run db:migrate` | applies pending `migrations/*.sql` once each |
| Chatbot backend | `cd chatbot\backend; .\.venv\Scripts\python -m pytest` | backend pytest suite (24 test files; venv created by `dev.py`) |
| Voice worker | `cd chatbot\voice-agent; .\.venv\Scripts\python -m pytest` | worker pytest suite (4 test files) |

Note: the laptop `login/package.json` has no `typecheck` script (scripts are `dev`, `build`, `start`, `test`, `db:migrate`).

## Security notes

- Never commit `.env` files: `login/.env.local`, `chatbot/backend/.env`, `chatbot/voice-agent/.env`. Only the `*.example` files belong in version control.
- Google OAuth: register the redirect URI `{APP_URL}/auth/api/auth/google/callback` (built as `absoluteAppUrl("/api/auth/google/callback")` under the `/auth` basePath) in the Google Cloud console, matching the origin you actually serve.
- Sharing over a tunnel: point `VOCARI_LOGIN_APP_URL` at `https://<your-tunnel>/auth` (see `chatbot/backend/env.example.txt`) and serve login from the same origin, otherwise the shared-cookie sign-in breaks. Prefer a password-protected tunnel URL for anything beyond a quick demo.

## API map (all paths verified in repo code)

Chatbot backend (served via `:8080`, auth cookie required unless noted):

| Method + path | Purpose |
|---|---|
| `GET /api/health`, `GET /api/config` | liveness (public); public `{loginAppUrl}` (public) |
| `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me` | login/logout proxy + session check |
| `GET /api/chats`, `POST /api/chats` | list / create chat |
| `GET /api/chats/{id}`, `PATCH /api/chats/{id}`, `DELETE /api/chats/{id}` | chat detail / switch persona / delete |
| `POST /api/chats/{id}/documents`, `GET /api/chats/{id}/documents` | upload PDF (replaces existing) / list |
| `GET /api/chats/{id}/documents/{doc_id}`, `DELETE ...` | doc status / delete |
| `GET /api/personas` | the 4 personas (id, name, tagline) |
| `GET /api/memories`, `POST /api/memories` | inspect / add a memory |
| `DELETE /api/memories`, `DELETE /api/memories/{id}` | clear all / delete one |
| `POST /api/chat/tts` | sentence audio for spoken replies |
| `POST /api/voice/token`, `POST /api/voice/dispatch` | room token (optional `chat_id`) / start worker on room |
| `GET /api/voice/sessions` | your past call reports |
| `GET /api/chats/{id}/voice-context` | recent turns + persona + doc + memories for a call |
| `POST /api/chats/{id}/voice-message` | browser saves one voice line on the chat |
| `POST /api/voice/turns`, `GET /api/voice/internal/context`, `POST /api/voice/internal/rag-turn`, `POST /api/voice/usage` | worker-only (shared report secret): turns, context, per-turn RAG plan, call report |
| `WS /ws/chat` | `message`/`stop`/`ping` → `typing`/`token`/`sentence`/`done` (model, route, citations)/`stopped`/`error`/`pong` |

Login app (served under `/auth`): pages `/auth/login`, `/auth/signup`, `/auth/forgot-password`, `/auth/reset-password`, `/auth/verify`, and API routes `/auth/api/auth/login|logout|logout-all|me|refresh|signup|forgot|reset|verify|google|google/callback`.

## More docs

- `docs/instructions.md` — standing rules for anyone working in this repo (build order, local-first rule, auth contract, endpoint history).
