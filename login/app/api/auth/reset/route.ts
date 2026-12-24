// POST /api/auth/reset: burns a single-use token, sets the new hash, and kills all sessions.
import { NextResponse } from "next/server";
import { getPool } from "@/lib/db";
import { hashPassword } from "@/lib/passwords";
import { hashToken } from "@/lib/tokens";
import { resetSchema } from "@/lib/validation";
import { checkLimit, clearFailures } from "@/lib/rate-limit";
import { destroyAllSessions } from "@/lib/session";
import { logAudit } from "@/lib/audit";
import { clientIp, deviceLabel } from "@/lib/request";

// POST sets a new password from a valid reset token.
export async function POST(req: Request) {
  const ip = await clientIp();
  const agent = await deviceLabel();
  const limited = await checkLimit(`reset:${ip}`, 10, 3600);
  if (!limited.allowed) {
    return NextResponse.json({ error: "Too many requests, try again later." }, { status: 429 });
  }
  const parsed = resetSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid reset data." }, { status: 400 });
  }

  // Atomic burn: only one request can ever redeem the token.
  const pool = getPool();
  const { rows } = await pool.query(
    `UPDATE one_time_tokens SET used_at = now()
     WHERE purpose = 'reset' AND token_hash = $1 AND used_at IS NULL AND expires_at > now()
     RETURNING user_id`,
    [hashToken(parsed.data.token)]
  );
  if (!rows.length) {
    await logAudit("reset_fail", null, ip, agent);
    return NextResponse.json({ error: "This link is invalid or expired." }, { status: 400 });
  }
  const userId = rows[0].user_id as string;
  await pool.query(`UPDATE users SET password_hash = $1 WHERE id = $2`, [
    await hashPassword(parsed.data.password),
    userId,
  ]);
  await destroyAllSessions(userId);
  const { rows: urows } = await pool.query(`SELECT email FROM users WHERE id = $1`, [userId]);
  if (urows.length) await clearFailures(urows[0].email);
  await logAudit("reset_ok", userId, ip, agent);
  return NextResponse.json({ ok: true });
}
