// Opaque token helpers: crypto-random secrets, only SHA-256 hashes touch the database.
import { createHash, randomBytes } from "node:crypto";

// newToken mints a URL-safe secret to send to the user (session, verify, reset).
export function newToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

// hashToken digests a secret for storage and lookup.
export function hashToken(secret: string): string {
  return createHash("sha256").update(secret).digest("hex");
}
