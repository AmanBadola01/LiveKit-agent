// GET /api/auth/me: returns the signed-in profile or 401.
import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/session";

// GET returns the current session's profile.
export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  return NextResponse.json({ user });
}
