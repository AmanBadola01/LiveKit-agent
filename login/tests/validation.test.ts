// Unit tests: auth schemas accept good input and reject bad, short, or unconsented data.
import { describe, expect, it } from "vitest";
import { forgotSchema, loginSchema, resetSchema, signupSchema, verifySchema } from "../lib/validation";

describe("signupSchema", () => {
  it("accepts a complete signup and lowercases the email", () => {
    const out = signupSchema.parse({ email: "Aman@Example.com", password: "long-enough-pass", name: "Aman", consent: true });
    expect(out.email).toBe("aman@example.com");
  });

  it("rejects short passwords", () => {
    expect(() => signupSchema.parse({ email: "a@b.co", password: "short", consent: true })).toThrow();
  });

  it("rejects missing consent", () => {
    expect(() => signupSchema.parse({ email: "a@b.co", password: "long-enough-pass", consent: false })).toThrow();
  });

  it("rejects malformed emails", () => {
    expect(() => signupSchema.parse({ email: "not-an-email", password: "long-enough-pass", consent: true })).toThrow();
  });
});

describe("loginSchema", () => {
  it("accepts email and password", () => {
    expect(loginSchema.safeParse({ email: "a@b.co", password: "x" }).success).toBe(true);
  });

  it("rejects empty passwords", () => {
    expect(loginSchema.safeParse({ email: "a@b.co", password: "" }).success).toBe(false);
  });
});

describe("forgotSchema", () => {
  it("accepts a valid email", () => {
    expect(forgotSchema.safeParse({ email: "a@b.co" }).success).toBe(true);
  });

  it("rejects malformed emails", () => {
    expect(forgotSchema.safeParse({ email: "nope" }).success).toBe(false);
  });
});

describe("resetSchema", () => {
  it("accepts a token plus strong password", () => {
    expect(resetSchema.safeParse({ token: "t".repeat(43), password: "new-strong-pass" }).success).toBe(true);
  });

  it("rejects short tokens", () => {
    expect(resetSchema.safeParse({ token: "abc", password: "new-strong-pass" }).success).toBe(false);
  });
});

describe("verifySchema", () => {
  it("accepts a token", () => {
    expect(verifySchema.safeParse({ token: "t".repeat(43) }).success).toBe(true);
  });

  it("rejects missing tokens", () => {
    expect(verifySchema.safeParse({}).success).toBe(false);
  });
});
