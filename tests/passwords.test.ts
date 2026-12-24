// Unit tests: Argon2id hashes verify correctly and reject wrong passwords.
import { describe, expect, it } from "vitest";
import { hashPassword, verifyPassword } from "../lib/passwords";

describe("passwords", () => {
  it("verifies the correct password", async () => {
    const hash = await hashPassword("correct-horse-battery");
    await expect(verifyPassword(hash, "correct-horse-battery")).resolves.toBe(true);
  });

  it("rejects the wrong password", async () => {
    const hash = await hashPassword("correct-horse-battery");
    await expect(verifyPassword(hash, "wrong-password")).resolves.toBe(false);
  });
});
