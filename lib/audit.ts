// Audit log: one insert-only row per security event (signups, logins, resets, MFA changes).
import { getPool } from "./db";
import { asInet } from "./request";

// logAudit records an event; audit writes never fail the request they describe.
export async function logAudit(
  action: string,
  userId?: string | null,
  ip?: string | null,
  userAgent?: string | null
): Promise<void> {
  try {
    await getPool().query(`INSERT INTO audit_logs (user_id, action, ip, user_agent) VALUES ($1, $2, $3, $4)`, [
      userId ?? null,
      action,
      asInet(ip),
      userAgent ?? null,
    ]);
  } catch (err) {
    console.error("audit log failed", err);
  }
}
