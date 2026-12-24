// POST /api/auth/login: rate-limits, verifies hash, enforces verification, and opens a session.
import { NextResponse } from "next/server";
import { getPool } from "@/lib/db";
import { hashPassword, verifyPassword } from "@/lib/passwords";
import { loginSchema } from "@/lib/validation";
import { checkLimit, clearFailures, lockoutRemaining, recordFailure } from "@/lib/rate-limit";
import { createSession } from "@/lib/session";
import { logAudit } from "@/lib/audit";
import { clientIp, deviceLabel } from "@/lib/request";

let dummyHash: string | null = null;

// dummyVerify burns the same hashing time when no account exists, hiding enumeration.
async function dummyVerify(password: string): Promise<void> {
  dummyHash ??= await hashPassword("dummy-password-for-timing-equality");
  await verifyPassword(dummyHash, password);
}

// POST authenticates with email + password and sets the session cookie.
export async function POST(req: Request) {
  const ip = await clientIp();
  const agent = await deviceLabel();
  const limited = await checkLimit(`login:${ip}`, 20, 60);
  if (!limited.allowed) {
    return NextResponse.json({ error: "Too many attempts, try again shortly." }, { status: 429 });
  }

  const parsed = loginSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid email or password." }, { status: 401 });
  }
  const { email, password } = parsed.data;

  const wait = await lockoutRemaining(email);
  if (wait > 0) {
    await logAudit("login_lockout", null, ip, agent);
    const waitLabel = wait < 60 ? `${wait} second(s)` : `${Math.ceil(wait / 60)} minute(s)`;
    return NextResponse.json(
      { error: `Too many failed attempts. Try again in ${waitLabel}.` },
      { status: 429 }
    );
  }

  const pool = getPool();
  const { rows } = await pool.query(`SELECT id, password_hash, email_verified_at FROM users WHERE lower(email) = lower($1)`, [
    email,
  ]);
  const user = rows[0] as { id: string; password_hash: string | null; email_verified_at: string | null } | undefined;
  if (!user?.password_hash) await dummyVerify(password);
  const ok = user?.password_hash ? await verifyPassword(user.password_hash, password) : false;
  if (!user || !ok) {
    await recordFailure(email);
    await logAudit("login_fail", user?.id ?? null, ip, agent);
    return NextResponse.json({ error: "Invalid email or password." }, { status: 401 });
  }
  if (!user.email_verified_at) {
    await logAudit("login_unverified", user.id, ip, agent);
    return NextResponse.json({ error: "Verify your email first. Check your inbox for the link." }, { status: 403 });
  }

  await clearFailures(email);
  await createSession(user.id, agent, ip);
  await logAudit("login_ok", user.id, ip, agent);
  return NextResponse.json({ ok: true });
}
