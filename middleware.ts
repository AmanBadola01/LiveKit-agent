// Middleware: keeps signed-in users off auth pages (UX only; routes own the real checks).
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

const AUTH_PAGES = ["/login", "/signup", "/forgot-password", "/reset-password", "/verify"];

// middleware redirects cookie-holding users away from auth pages to home.
export function middleware(req: NextRequest) {
  const hasSession = Boolean(req.cookies.get(process.env.SESSION_COOKIE_NAME || "session")?.value);
  const path = req.nextUrl.pathname;
  if (hasSession && AUTH_PAGES.some((p) => path === p || path.startsWith(`${p}/`))) {
    return NextResponse.redirect(new URL("/", req.url));
  }
  return NextResponse.next();
}

// config limits the middleware to page routes (API + static stay untouched).
export const config = { matcher: ["/((?!api|_next/static|_next/image|favicon.ico).*)"] };
