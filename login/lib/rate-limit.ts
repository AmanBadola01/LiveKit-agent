// Postgres-backed rate limits and progressive lockout for login, signup, and reset routes.
import { getPool } from "./db";

// maybeSweep occasionally clears expired counters so the table stays small.
function maybeSweep(): void {
  if (Math.random() < 0.02) {
    getPool()
      .query(`DELETE FROM rate_limits WHERE expires_at <= now()`)
      .catch((err) => console.error("rate sweep failed", err));
  }
}

// checkLimit atomically bumps a counter and reports whether the caller is still allowed.
export async function checkLimit(
  key: string,
  max: number,
  windowSeconds: number
): Promise<{ allowed: boolean; remaining: number }> {
  const { rows } = await getPool().query(
    `INSERT INTO rate_limits (key, count, expires_at)
     VALUES ($1, 1, now() + ($2 || ' seconds')::interval)
     ON CONFLICT (key) DO UPDATE SET
       count = CASE WHEN rate_limits.expires_at <= now() THEN 1 ELSE rate_limits.count + 1 END,
       expires_at = CASE WHEN rate_limits.expires_at <= now() THEN now() + ($2 || ' seconds')::interval ELSE rate_limits.expires_at END
     RETURNING count`,
    [key, windowSeconds]
  );
  maybeSweep();
  const count = rows[0].count as number;
  return { allowed: count <= max, remaining: Math.max(0, max - count) };
}

// lockoutSeconds returns how long an account must wait after n recent failures.
export function lockoutSeconds(failures: number): number {
  if (failures >= 10) return 30 * 60;
  if (failures >= 7) return 5 * 60;
  if (failures >= 5) return 30;
  return 0;
}

// recordFailure bumps the failure counter and arms a real expiring lockout past the threshold.
export async function recordFailure(email: string): Promise<number> {
  const { rows } = await getPool().query(
    `INSERT INTO rate_limits (key, count, expires_at)
     VALUES ($1, 1, now() + interval '1 hour')
     ON CONFLICT (key) DO UPDATE SET
       count = CASE WHEN rate_limits.expires_at <= now() THEN 1 ELSE rate_limits.count + 1 END,
       expires_at = CASE WHEN rate_limits.expires_at <= now() THEN now() + interval '1 hour' ELSE rate_limits.expires_at END
     RETURNING count`,
    [`login_fail:${email.toLowerCase()}`]
  );
  const count = rows[0].count as number;
  const wait = lockoutSeconds(count);
  if (wait > 0) {
    await getPool().query(
      `INSERT INTO rate_limits (key, count, expires_at)
       VALUES ($1, 1, now() + ($2 || ' seconds')::interval)
       ON CONFLICT (key) DO UPDATE SET count = 1, expires_at = now() + ($2 || ' seconds')::interval`,
      [`login_lock:${email.toLowerCase()}`, wait]
    );
  }
  maybeSweep();
  return count;
}

// lockoutRemaining returns live seconds left on an account lockout, or zero when free to try.
export async function lockoutRemaining(email: string): Promise<number> {
  const { rows } = await getPool().query(
    `SELECT CEIL(EXTRACT(EPOCH FROM (expires_at - now())))::int AS remaining FROM rate_limits WHERE key = $1 AND expires_at > now()`,
    [`login_lock:${email.toLowerCase()}`]
  );
  return rows.length ? Math.max(0, rows[0].remaining as number) : 0;
}

// clearFailures wipes the failure counter and any active lockout after login or reset success.
export async function clearFailures(email: string): Promise<void> {
  await getPool().query(`DELETE FROM rate_limits WHERE key = $1 OR key = $2`, [
    `login_fail:${email.toLowerCase()}`,
    `login_lock:${email.toLowerCase()}`,
  ]);
}

// failureCount reads the live failure total for an email (expired windows count as zero).
export async function failureCount(email: string): Promise<number> {
  const { rows } = await getPool().query(`SELECT count FROM rate_limits WHERE key = $1 AND expires_at > now()`, [
    `login_fail:${email.toLowerCase()}`,
  ]);
  return rows.length ? (rows[0].count as number) : 0;
}
