// Password hashing with Argon2id plus an optional server pepper (never stored in the DB).
import argon2 from "argon2";

// hashPassword turns a plain password into a salted Argon2id hash.
export async function hashPassword(plain: string): Promise<string> {
  return argon2.hash(withPepper(plain), { type: argon2.argon2id });
}

// verifyPassword checks a plain password against a stored hash, returning false on any error.
export async function verifyPassword(hash: string, plain: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, withPepper(plain));
  } catch {
    return false;
  }
}

// withPepper appends the server pepper so a DB leak alone can't crack hashes.
function withPepper(plain: string): string {
  return plain + (process.env.PASSWORD_PEPPER ?? "");
}
