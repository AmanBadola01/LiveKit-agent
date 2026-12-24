// Shared post-auth landing: every sign-in flow ends here (login, Google,
// middleware bounce). Client-safe: pure env read, no server imports.
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { AUTH_BASE } from "./paths";

// postLoginUrl reads the landing (NEXT_PUBLIC_POST_LOGIN_URL or login home).
export function postLoginUrl(): string {
  return process.env.NEXT_PUBLIC_POST_LOGIN_URL || `${AUTH_BASE}/`;
}

// landingRedirect builds an absolute redirect to the landing.
export function landingRedirect(req: NextRequest | Request): NextResponse {
  const landing = postLoginUrl();
  const url = landing.startsWith("/") ? new URL(landing, req.url).toString() : landing;
  return NextResponse.redirect(url);
}
