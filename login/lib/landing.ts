// Shared post-auth landing: every sign-in flow ends here (login, Google,
// middleware bounce). Client-safe: pure env read, no server imports.
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { AUTH_BASE } from "./paths";

/** Chat UI on the same origin as the login proxy (not the login app root). */
export const DEFAULT_POST_LOGIN_PATH = "/agent.html";

// postLoginUrl reads NEXT_PUBLIC_POST_LOGIN_URL, else same-origin chat (never /auth/).
export function postLoginUrl(): string {
  const fromEnv = process.env.NEXT_PUBLIC_POST_LOGIN_URL?.trim();
  if (fromEnv) return fromEnv;
  if (typeof window !== "undefined") {
    return `${window.location.origin}${DEFAULT_POST_LOGIN_PATH}`;
  }
  return DEFAULT_POST_LOGIN_PATH;
}

// marketingHomeUrl is the public marketing home (chatbot index), not the login app root.
export function marketingHomeUrl(): string {
  const post = postLoginUrl();
  try {
    const origin = new URL(post).origin;
    return `${origin}/index.html`;
  } catch {
    return "http://localhost:8080/index.html";
  }
}

// landingRedirect builds an absolute redirect to the landing.
export function landingRedirect(req: NextRequest | Request): NextResponse {
  const landing = postLoginUrl();
  const url = landing.startsWith("/") ? new URL(landing, req.url).toString() : landing;
  return NextResponse.redirect(url);
}
