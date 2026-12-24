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
