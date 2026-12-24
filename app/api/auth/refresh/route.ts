// POST /api/auth/refresh: rotates the session token and extends its life.
import { NextResponse } from "next/server";
import { rotateSession } from "@/lib/session";

// POST swaps the current session token for a fresh one.
export async function POST() {
  const ok = await rotateSession();
  if (!ok) return NextResponse.json({ error: "Session expired, sign in again." }, { status: 401 });
  return NextResponse.json({ ok: true });
}
