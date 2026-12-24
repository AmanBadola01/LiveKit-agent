// Unit tests: token minting is unique and URL-safe, hashing is stable hex.
import { describe, expect, it } from "vitest";
import { hashToken, newToken } from "../lib/tokens";

describe("newToken", () => {
  it("mints 43-char URL-safe secrets for 32 bytes", () => {
    const token = newToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it("never mints the same secret twice", () => {
    expect(newToken()).not.toBe(newToken());
  });
});

describe("hashToken", () => {
  it("returns stable 64-char hex digests", () => {
    expect(hashToken("abc")).toBe(hashToken("abc"));
    expect(hashToken("abc")).toMatch(/^[0-9a-f]{64}$/);
  });

  it("digests differ per input", () => {
    expect(hashToken("abc")).not.toBe(hashToken("abd"));
  });
});
