// Middleware: keeps signed-in users off auth pages (UX only; routes own the real checks).
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { landingRedirect } from "@/lib/landing";
import { stripAuthBase } from "@/lib/paths";

const AUTH_PAGES = ["/login", "/signup", "/forgot-password", "/reset-password", "/verify"];

// middleware redirects cookie-holding users away from auth pages to the landing.
export function middleware(req: NextRequest) {
  const hasSession = Boolean(req.cookies.get(process.env.SESSION_COOKIE_NAME || "session")?.value);
  const path = stripAuthBase(req.nextUrl.pathname);
  if (hasSession && (path === "/" || AUTH_PAGES.some((p) => path === p || path.startsWith(`${p}/`)))) {
    return landingRedirect(req);
  }
  return NextResponse.next();
}

// config limits the middleware to page routes (API + static stay untouched).
export const config = { matcher: ["/((?!api|_next/static|_next/image|favicon.ico).*)"] };
