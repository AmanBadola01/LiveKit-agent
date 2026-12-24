// Unit tests: progressive lockout waits grow at 5, 7, and 10 failures.
import { describe, expect, it } from "vitest";
import { lockoutSeconds } from "../lib/rate-limit";

describe("lockoutSeconds", () => {
  it("allows login below 5 failures", () => {
    expect(lockoutSeconds(0)).toBe(0);
    expect(lockoutSeconds(4)).toBe(0);
  });

  it("waits 30 seconds from 5 failures", () => {
    expect(lockoutSeconds(5)).toBe(30);
    expect(lockoutSeconds(6)).toBe(30);
  });

  it("waits 5 minutes from 7 failures", () => {
    expect(lockoutSeconds(7)).toBe(300);
    expect(lockoutSeconds(9)).toBe(300);
  });

  it("waits 30 minutes from 10 failures", () => {
    expect(lockoutSeconds(10)).toBe(1800);
    expect(lockoutSeconds(99)).toBe(1800);
  });
});
