// GET /api/auth/verify: burns a single-use token and marks the email verified.
import { NextResponse } from "next/server";
import { getPool } from "@/lib/db";
import { hashToken } from "@/lib/tokens";
import { verifySchema } from "@/lib/validation";
import { logAudit } from "@/lib/audit";
import { clientIp, deviceLabel } from "@/lib/request";

// GET verifies an email address from the signup link.
export async function GET(req: Request) {
  const url = new URL(req.url);
  const parsed = verifySchema.safeParse({ token: url.searchParams.get("token") });
  if (!parsed.success) {
    return NextResponse.json({ error: "This link is invalid." }, { status: 400 });
  }

  // Atomic burn: only one request can ever redeem the token.
  const { rows } = await getPool().query(
    `UPDATE one_time_tokens SET used_at = now()
     WHERE purpose = 'verify' AND token_hash = $1 AND used_at IS NULL AND expires_at > now()
     RETURNING user_id`,
    [hashToken(parsed.data.token)]
  );
  if (!rows.length) {
    await logAudit("verify_fail", null, await clientIp(), await deviceLabel());
    return NextResponse.json({ error: "This link is invalid or expired." }, { status: 400 });
  }
  const userId = rows[0].user_id as string;
  await getPool().query(`UPDATE users SET email_verified_at = now() WHERE id = $1`, [userId]);
  await logAudit("verify_ok", userId, await clientIp(), await deviceLabel());
  return NextResponse.json({ ok: true });
}
