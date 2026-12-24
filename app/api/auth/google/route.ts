// GET /api/auth/google: sets PKCE + state cookies and redirects to Google.
import { NextResponse } from "next/server";
import { codeChallenge, googleAuthUrl } from "@/lib/google";
import { newToken } from "@/lib/tokens";

// GET starts the Google sign-in by redirecting to the consent screen.
export async function GET() {
  try {
    const state = newToken(16);
    const verifier = newToken(32);
    const res = NextResponse.redirect(googleAuthUrl(state, codeChallenge(verifier)));
    const secure = process.env.NODE_ENV === "production";
    res.cookies.set("oauth_state", state, { httpOnly: true, secure, sameSite: "lax", path: "/", maxAge: 600 });
    res.cookies.set("oauth_verifier", verifier, { httpOnly: true, secure, sameSite: "lax", path: "/", maxAge: 600 });
    return res;
  } catch {
    return NextResponse.json({ error: "Google sign-in is not available right now." }, { status: 503 });
  }
}
