// Request helpers: trustworthy client IP and device label for audit and lockout.
import { isIP } from "node:net";
import { headers } from "next/headers";

// clientIp returns the leftmost forwarded IP or "unknown" when headers hide it.
export async function clientIp(): Promise<string> {
  const h = await headers();
  const forwarded = h.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim();
  return h.get("x-real-ip") ?? "unknown";
}

// asInet returns the ip only if it is a valid v4/v6 address, else null for INET columns.
export function asInet(ip?: string | null): string | null {
  if (!ip || isIP(ip) === 0) return null;
  return ip;
}

// deviceLabel returns the raw user-agent string for session rows.
export async function deviceLabel(): Promise<string | null> {
  const h = await headers();
  return h.get("user-agent");
}
