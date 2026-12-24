// POST /api/auth/signup: validates input, stores an unverified user, and emails a verify link.
import { NextResponse } from "next/server";
import { getPool } from "@/lib/db";
import { hashPassword } from "@/lib/passwords";
import { hashToken, newToken } from "@/lib/tokens";
import { signupSchema } from "@/lib/validation";
import { checkLimit } from "@/lib/rate-limit";
import { sendVerifyMail } from "@/lib/mailer";
import { logAudit } from "@/lib/audit";
import { clientIp, deviceLabel } from "@/lib/request";

// POST creates an unverified account and sends the verification mail.
export async function POST(req: Request) {
  const ip = await clientIp();
  const agent = await deviceLabel();
  const limited = await checkLimit(`signup:${ip}`, 5, 3600);
  if (!limited.allowed) {
    return NextResponse.json({ error: "Too many signups, try again later." }, { status: 429 });
  }

  const parsed = signupSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid signup data." }, { status: 400 });
  }
  const { email, password, name } = parsed.data;

  const pool = getPool();
  const existing = await pool.query(`SELECT id FROM users WHERE lower(email) = lower($1)`, [email]);
  if (existing.rowCount) {
    // Generic response: never reveal whether the email is taken.
    await logAudit("signup_exists", existing.rows[0].id, ip, agent);
    return NextResponse.json({ ok: true });
  }

  const { rows } = await pool.query(`INSERT INTO users (email, name, password_hash) VALUES ($1, $2, $3) RETURNING id`, [
    email,
    name ?? null,
    await hashPassword(password),
  ]);
  const userId = rows[0].id as string;

  const token = newToken();
  await pool.query(`INSERT INTO one_time_tokens (user_id, purpose, token_hash, expires_at) VALUES ($1, 'verify', $2, $3)`, [
    userId,
    hashToken(token),
    new Date(Date.now() + 60 * 60 * 1000),
  ]);
  await sendVerifyMail(email, token).catch((err) => console.error("verify mail failed", err));
  await logAudit("signup", userId, ip, agent);
  return NextResponse.json({ ok: true });
}
