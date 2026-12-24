// POST /api/auth/logout: revokes the current session and clears the cookie.
import { NextResponse } from "next/server";
import { destroySession, getSessionUser } from "@/lib/session";
import { logAudit } from "@/lib/audit";
import { clientIp, deviceLabel } from "@/lib/request";

// POST logs the user out of this device only.
export async function POST() {
  const user = await getSessionUser();
  await destroySession();
  await logAudit("logout", user?.id ?? null, await clientIp(), await deviceLabel());
  return NextResponse.json({ ok: true });
}
