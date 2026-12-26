// Deployment paths: the login app lives under /auth (Next basePath) on every host.
export const AUTH_BASE = "/auth";

// apiUrl prefixes a login API route with the app base (fetch skips basePath on its own).
export function apiUrl(route: string): string {
  return `${AUTH_BASE}${route}`;
}

// stripAuthBase removes the app base so middleware matches pages with or without it.
export function stripAuthBase(path: string): string {
  if (path === AUTH_BASE) return "/";
  if (path.startsWith(`${AUTH_BASE}/`)) return path.slice(AUTH_BASE.length);
  return path;
}

// publicOrigin is the site origin (scheme + host) from APP_URL, without a trailing /auth segment.
export function publicOrigin(): string {
  const raw = (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");
  if (raw.endsWith(AUTH_BASE)) return raw.slice(0, -AUTH_BASE.length);
  return raw;
}

// publicAppBase is the absolute URL prefix for login pages and OAuth callbacks (/auth/...).
export function publicAppBase(): string {
  return `${publicOrigin()}${AUTH_BASE}`;
}

// absoluteAppUrl joins origin + basePath + route (OAuth redirect URIs, email links).
export function absoluteAppUrl(route: string): string {
  const path = route.startsWith("/") ? route : `/${route}`;
  if (path === AUTH_BASE || path.startsWith(`${AUTH_BASE}/`)) {
    return `${publicOrigin()}${path}`;
  }
  return `${publicOrigin()}${apiUrl(path)}`;
}
