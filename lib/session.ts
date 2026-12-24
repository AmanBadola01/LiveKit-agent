// Sessions: opaque refresh tokens in Postgres, surfaced as one secure cookie.
import { cookies } from "next/headers";
import { getPool } from "./db";
import { asInet } from "./request";
import { hashToken, newToken } from "./tokens";

const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days, extended on rotation

// SessionUser is the safe profile slice returned for a valid session.
export type SessionUser = {
  id: string;
  email: string;
  name: string | null;
  email_verified_at: string | null;
};

// cookieName reads the session cookie name from env.
function cookieName(): string {
  return process.env.SESSION_COOKIE_NAME || "session";
}

// isProd reports whether Secure cookies are safe to set (HTTPS only).
function isProd(): boolean {
  return process.env.NODE_ENV === "production";
}

// createSession mints a refresh token, stores its hash, and sets the cookie.
export async function createSession(userId: string, device?: string | null, ip?: string | null): Promise<void> {
  const secret = newToken();
  await getPool().query(
    `INSERT INTO sessions (user_id, refresh_hash, device, ip, expires_at) VALUES ($1, $2, $3, $4, $5)`,
    [userId, hashToken(secret), device ?? null, asInet(ip), new Date(Date.now() + SESSION_TTL_SECONDS * 1000)]
  );
  const store = await cookies();
  store.set(cookieName(), secret, {
    httpOnly: true,
    secure: isProd(),
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  });
}

// getSessionUser verifies the cookie token and returns the user row or null.
export async function getSessionUser(): Promise<SessionUser | null> {
  const store = await cookies();
  const secret = store.get(cookieName())?.value;
  if (!secret) return null;
  const { rows } = await getPool().query(
    `SELECT u.id, u.email, u.name, u.email_verified_at
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.refresh_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now()`,
    [hashToken(secret)]
  );
  return rows[0] ?? null;
}

// rotateSession swaps the current token for a fresh one (call on sensitive actions).
export async function rotateSession(): Promise<boolean> {
  const store = await cookies();
  const secret = store.get(cookieName())?.value;
  if (!secret) return false;
  const next = newToken();
  const { rowCount } = await getPool().query(
    `UPDATE sessions SET refresh_hash = $1, expires_at = $2
     WHERE refresh_hash = $3 AND revoked_at IS NULL AND expires_at > now()`,
    [hashToken(next), new Date(Date.now() + SESSION_TTL_SECONDS * 1000), hashToken(secret)]
  );
  if (!rowCount) return false;
  store.set(cookieName(), next, {
    httpOnly: true,
    secure: isProd(),
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  });
  return true;
}

// destroySession revokes the current token and clears the cookie.
export async function destroySession(): Promise<void> {
  const store = await cookies();
  const secret = store.get(cookieName())?.value;
  if (secret) {
    await getPool().query(`UPDATE sessions SET revoked_at = now() WHERE refresh_hash = $1`, [hashToken(secret)]);
  }
  store.delete(cookieName());
}

// destroyAllSessions revokes every session for a user (password change, "log out everywhere").
export async function destroyAllSessions(userId: string): Promise<void> {
  await getPool().query(`UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, [userId]);
}
