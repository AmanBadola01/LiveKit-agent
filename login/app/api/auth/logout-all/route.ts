// POST /api/auth/logout-all: revokes every session for the current user.
import { NextResponse } from "next/server";
import { destroyAllSessions, destroySession, getSessionUser } from "@/lib/session";
import { logAudit } from "@/lib/audit";
import { clientIp, deviceLabel } from "@/lib/request";

// POST logs the user out everywhere, including this device.
export async function POST() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  await destroyAllSessions(user.id);
  await destroySession();
  await logAudit("logout_all", user.id, await clientIp(), await deviceLabel());
  return NextResponse.json({ ok: true });
}
