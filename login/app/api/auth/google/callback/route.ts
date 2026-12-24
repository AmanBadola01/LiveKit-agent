// GET /api/auth/google/callback: validates state, links or creates the user, and opens a session.
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { exchangeCode, googleProfile } from "@/lib/google";
import { getPool } from "@/lib/db";
import { createSession } from "@/lib/session";
import { logAudit } from "@/lib/audit";
import { clientIp, deviceLabel } from "@/lib/request";
import { landingRedirect } from "@/lib/landing";

// appBase returns the app URL used for post-login redirects.
function appBase(): string {
  return process.env.APP_URL || "http://localhost:3000";
}

// fail sends the user back to login with a generic Google error flag.
function fail(): NextResponse {
  return NextResponse.redirect(`${appBase()}/login?error=google`);
}

// GET finishes Google sign-in and lands the user in the app.
export async function GET(req: Request) {
  const ip = await clientIp();
  const agent = await deviceLabel();
  const url = new URL(req.url);
  const store = await cookies();
  const stateOk = url.searchParams.get("state") && url.searchParams.get("state") === store.get("oauth_state")?.value;
  const code = url.searchParams.get("code");
  const verifier = store.get("oauth_verifier")?.value;
  if (!code || !verifier || !stateOk) {
    await logAudit("google_state_fail", null, ip, agent);
    return fail();
  }

  let profile;
  try {
    const { accessToken } = await exchangeCode(code, verifier);
    profile = await googleProfile(accessToken);
  } catch (err) {
    console.error("google oauth failed", err);
    await logAudit("google_fail", null, ip, agent);
    return fail();
  }
  if (!profile.email_verified) {
    await logAudit("google_unverified", null, ip, agent);
    return NextResponse.redirect(`${appBase()}/login?error=google_unverified`);
  }

  const pool = getPool();
  const linked = await pool.query(`SELECT user_id FROM oauth_accounts WHERE provider = 'google' AND provider_user_id = $1`, [
    profile.sub,
  ]);
  let userId: string;
  if (linked.rowCount) {
    userId = linked.rows[0].user_id;
    await pool.query(`UPDATE users SET email_verified_at = COALESCE(email_verified_at, now()) WHERE id = $1`, [userId]);
  } else {
    const byEmail = await pool.query(`SELECT id FROM users WHERE lower(email) = lower($1)`, [profile.email]);
    if (byEmail.rowCount) {
      userId = byEmail.rows[0].id;
      await pool.query(
        `INSERT INTO oauth_accounts (user_id, provider, provider_user_id) VALUES ($1, 'google', $2) ON CONFLICT DO NOTHING`,
        [userId, profile.sub]
      );
      await pool.query(`UPDATE users SET email_verified_at = COALESCE(email_verified_at, now()) WHERE id = $1`, [userId]);
    } else {
      const created = await pool.query(`INSERT INTO users (email, name, email_verified_at) VALUES ($1, $2, now()) RETURNING id`, [
        profile.email.toLowerCase(),
        profile.name ?? null,
      ]);
      userId = created.rows[0].id;
      await pool.query(`INSERT INTO oauth_accounts (user_id, provider, provider_user_id) VALUES ($1, 'google', $2)`, [
        userId,
        profile.sub,
      ]);
      await logAudit("signup_google", userId, ip, agent);
    }
  }

  await createSession(userId, agent, ip);
  await logAudit("login_ok", userId, ip, agent);
  const res = landingRedirect(req);
  res.cookies.delete("oauth_state");
  res.cookies.delete("oauth_verifier");
  return res;
}
