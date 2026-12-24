// POST /api/auth/forgot: always succeeds publicly, emailing a reset link only if the account exists.
import { NextResponse } from "next/server";
import { getPool } from "@/lib/db";
import { hashToken, newToken } from "@/lib/tokens";
import { forgotSchema } from "@/lib/validation";
import { checkLimit } from "@/lib/rate-limit";
import { sendResetMail } from "@/lib/mailer";
import { logAudit } from "@/lib/audit";
import { clientIp, deviceLabel } from "@/lib/request";

// POST requests a password-reset mail without revealing whether the email exists.
export async function POST(req: Request) {
  const ip = await clientIp();
  const agent = await deviceLabel();
  const limited = await checkLimit(`forgot:${ip}`, 5, 3600);
  if (!limited.allowed) {
    return NextResponse.json({ error: "Too many requests, try again later." }, { status: 429 });
  }
  const parsed = forgotSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Enter a valid email." }, { status: 400 });
  }

  const { rows } = await getPool().query(`SELECT id FROM users WHERE lower(email) = lower($1)`, [parsed.data.email]);
  if (rows.length) {
    const token = newToken();
    await getPool().query(
      `INSERT INTO one_time_tokens (user_id, purpose, token_hash, expires_at) VALUES ($1, 'reset', $2, $3)`,
      [rows[0].id, hashToken(token), new Date(Date.now() + 30 * 60 * 1000)]
    );
    await sendResetMail(parsed.data.email, token).catch((err) => console.error("reset mail failed", err));
    await logAudit("reset_request", rows[0].id, ip, agent);
  } else {
    await logAudit("reset_request_missing", null, ip, agent);
  }
  return NextResponse.json({ ok: true });
}
