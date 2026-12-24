# LiveKit Agent — Production Login (v1)

Custom email + password and Google login for the Vocari voice agent, built with Next.js (App Router) and Postgres. No managed auth vendor: hashing, sessions, tokens, rate limiting, and OAuth all live in this repo.

## Features

- Email + password signup with Terms/Privacy consent (server-enforced)
- Email verification via single-use expiring link (SMTP) — required before login
- Login with generic errors, timing-safe dummy hash, and progressive lockout
- Forgot / reset password via single-use expiring link; reset logs out all sessions
- Continue with Google (OAuth authorization-code flow with PKCE + state)
- Opaque rotating sessions in Postgres, `HttpOnly + Secure + SameSite=Lax` cookie
- Postgres-backed rate limits on all auth routes; audit log for security events
- Unit tests (vitest) for validation, hashing, tokens, and lockout

## Stack

Next.js 15 (App Router) · React 19 · TypeScript · Postgres 16 · Argon2id · Nodemailer SMTP · Zod · Vitest

## Prerequisites

- Node 20+ (`node -v`) and npm
- Postgres 16+ installed locally and running
- An SMTP sender for dev mail (e.g. Gmail + app password) and a Mailinator inbox to receive
- (Optional, for Google login) a Google Cloud OAuth client with redirect URI `http://localhost:3000/api/auth/google/callback`

## Quickstart

```bash
# 1. Postgres role + database (once):
psql -U postgres -c "CREATE USER app WITH PASSWORD 'app_dev_password';"
psql -U postgres -c "CREATE DATABASE livekit_login OWNER app;"

# 2. Env (in this folder):
cp .env.example .env.local   # then set DATABASE_URL, SMTP_USER, SMTP_PASS, Google keys

# 3. Install, migrate, run:
npm install
npm run db:migrate           # creates users/sessions/tokens/oauth/audit/rate-limit tables
npm run dev                  # open http://localhost:3000/signup with a xxx@mailinator.com address
```

## Scripts

- `npm run dev` — local dev server
- `npm run build` / `npm run start` — production build and serve
- `npm run test` — unit tests (vitest)
- `npm run typecheck` — TypeScript check (`tsc --noEmit`)
- `npm run db:migrate` — apply SQL migrations in `migrations/`

## Layout

- `app/` — pages (`login`, `signup`, `verify`, `forgot-password`, `reset-password`) and `app/api/auth/*` routes
- `lib/` — server-only helpers: db pool, passwords (Argon2id), sessions, tokens, rate limit, mailer, validation, Google OAuth, audit, request
- `migrations/` — versioned SQL schema, applied in order via `schema_migrations`
- `scripts/migrate.mjs` — minimal migration runner (no extra deps, reads `.env.local` then `.env`)
- `tests/` — vitest unit tests
- `.github/workflows/ci.yml` — CI: install, test, typecheck, build

## Environment

All vars are documented in `.env.example`. Required: `DATABASE_URL`, `APP_URL`, SMTP settings for any mail flow, `GOOGLE_CLIENT_ID` + `GOOGLE_CLIENT_SECRET` for Google login. Optional: `PASSWORD_PEPPER` (server-side pepper), `SESSION_COOKIE_NAME` (default `session`).

## Security notes

- Passwords: Argon2id (+ optional server pepper from `PASSWORD_PEPPER`), never logged; dummy hash on unknown emails to block enumeration
- Sessions: opaque 32-byte tokens, only SHA-256 hashes stored, 30-day TTL with rotation, `HttpOnly + Secure (prod) + SameSite=Lax`
- Tokens: verify (60 min) and reset (30 min) links are single-use with atomic burn
- Rate limits + progressive lockout (30s at 5 fails, 5 min at 7, 30 min at 10); generic auth errors throughout
- Baseline security headers in `next.config.mjs` (HSTS in production); consent + MFA columns reserved in schema for post-v1 TOTP

## Testing

```bash
npm test        # unit tests
npm run typecheck
npm run build   # production build check
```

Signup → verify → login → forgot → reset → Google flows were all verified manually against local Postgres + Gmail SMTP + Mailinator before this PR.
