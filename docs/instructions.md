# Project Instructions

_Last updated: 2026-12-24. Compiled from user decisions in this project._

## 0. Global rule — all code lives on this laptop

- All project code (login app, chatbot, everything built later) lives ONLY in `C:\Users\atule\Desktop\LiveKit`.
- Agents must write code here via the laptop write tools, never keep code only on the server.
- The server project folder holds docs, designs, and memory — not canonical code.

## 1. Vocari — Build order

Build in this order:

1. Text chatbot first
2. Then add RAG to it
3. Then implement the voice agent last

Voice pieces (Deepgram Nova-3 STT, Silero/Flux VAD, LiveKit room) are deferred to phase 3.

## 2. Vocari — App concept

- App is named **Vocari**.
- Access flow: open the chatbot link → login screen → chat. The chatbot proxies sign-in to the login app and mirrors its session cookie (same session, no duplicated auth).
- Post-auth landing: after ANY login-app flow (login, Google, signup→verify, forgot→reset), users return to the chatbot via `NEXT_PUBLIC_POST_LOGIN_URL=http://localhost:8000` in `login/.env.local`.
- Always use `localhost`, never `127.0.0.1` — cookies are host-scoped, so only one host keeps the session shared.
- Text mode: user text → LLM → answer displayed AND spoken in the chat screen.
- Voice mode (phase 3): voice → STT → LLM → answer displayed AND spoken in the voice screen (live waveform + "Vocari heard" transcript panel, LiveKit room).
- One agent session serves both modes via a shared session ID, so history carries over when switching screens.
- User is on one screen at a time: either chatting only or speaking only.
- $0 running-cost constraint stands; free plans may be used for the demo.

## 3. Vocari — Locked stack decisions

- **Chat transport:** plain WebSocket for the chat screen. LiveKit data channel only for typing inside an active voice call.
- **LLM:** Groq free tier primary (fast open-weights model such as gpt-oss-20b or Llama instant-class). Backup: Gemini Flash free tier. Free-forever fallback: local Ollama small model.
- **STT (phase 3):** Deepgram Nova-3 on free plan (~$200 non-expiring credit). Fallback: faster-whisper `small` local.
- **TTS:** Cartesia Sonic on free plan (~27 TTS min/month) for the demo. Fallback: Piper `medium` voice local (e.g. en_US-lessac-medium).
- **VAD (phase 3):** Silero default (free, bundled with LiveKit). Upgrade option: Deepgram Flux turn detection on the same credit if turn-taking feels awkward.
- **Display + speak sync:** sentence-streamed TTS with sentence IDs. Backend tags each finished sentence (s1, s2…), streams tokens live, sends audio per sentence on the same socket. Frontend plays audio strictly in order and highlights the speaking sentence. Always speak whole sentences, strip markdown for speech, keep a speaker toggle and stop button.
- **Latency targets:** first words on screen <0.5s, speech starting ~1s. Keep prompts short, cap output ~250-300 tokens, truncate history to last ~6 turns, run guardrails async.

## 4. Vocari — Four personas (planned)

- Vocari will later offer 4 personas (like the assistant picker in the chat screenshot).
- STT is unaffected (speaker-independent).
- TTS must support 4 distinct switchable voices: Piper = preload 4 models at startup; Cartesia = voice ID per request.
- Build a persona config from day one: each persona maps to `{system_prompt, voice_id, temperature}`. Switching personas swaps prompt + voice; the pipeline never changes.

## 5. Standing preference

- Whenever recommending a model or service, also suggest the best free or limited-trial option for that job alongside the free-forever path.

## 6. Login work — V1 scope (this LiveKit folder)

- Building in `C:\Users\atule\Desktop\LiveKit\login`: Next.js App Router, custom auth (Argon2id, rotating sessions), local Postgres only. Run all npm commands from inside `login/`.
- Redis dropped, no OTP yet; re-add with OTP/SSO later. Email verification required before login; TOTP MFA on new devices follows v1.
- V1 routes: signup/verify/login/logout/refresh/forgot/reset + Google OAuth code flow.
- Post-auth landing is the chatbot (see §2); login home links to the chat.
- Dev mail: real SMTP sender + Mailinator inbox.
- User runs all laptop commands themselves; agent gives step-by-step commands.

## 7. Login work — 7 standing build rules

Follow strictly; only deviate on explicit request, informing the user first:

1. Write code directly in the folder via laptop write tools, never locally-then-copy.
2. Test every feature in depth; each must be production-ready.
3. Delete test files or ask user to; after 2 reminders, auto-add them to .gitignore.
4. Use standard production-grade file architecture.
5. Ask required follow-ups before building a production-grade feature.
6. After generate+test, explain fully: what, how, why, alternatives, and why this choice.
7. One single-line comment on every function describing what it does.

## 8. Repo layout + design docs

- Single root README: `README.md` (project overview + both quickstarts). No per-service READMEs.
- `login/` — Next.js login app (run npm commands from inside it).
- `chatbot/` — FastAPI backend + basic UI + tests (run from `chatbot\backend\`; needs the login app running for sign-in).
- `docs/` — this file: decisions, stack, rules.
- `dev.py` — one command to run login + chatbot together.
- Design docs (server project folder, docs only): `outputs/LLD-voice-agent-rag.md`, `outputs/lld-architecture.png` + `.svg`, `outputs/hld-architecture.png` + `.svg`, `uploads/` (UI reference screenshots).
