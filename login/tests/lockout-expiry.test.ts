// Unit tests: failures arm a real expiring lockout row, and success paths clear it.
import { beforeEach, describe, expect, it, vi } from "vitest";

const { query } = vi.hoisted(() => ({ query: vi.fn() }));

vi.mock("../lib/db", () => ({
  getPool: () => ({ query }),
}));

vi.spyOn(Math, "random").mockReturnValue(1);

import { clearFailures, lockoutRemaining, recordFailure } from "../lib/rate-limit";

describe("expiring lockout", () => {
  beforeEach(() => {
    query.mockReset();
  });

  it("arms a 30-second lockout on the 5th failure", async () => {
    query.mockResolvedValueOnce({ rows: [{ count: 5 }] });
    query.mockResolvedValueOnce({ rows: [] });
    await expect(recordFailure("User@Example.com")).resolves.toBe(5);
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[1][1][0]).toBe("login_lock:user@example.com");
    expect(query.mock.calls[1][1][1]).toBe(30);
  });

  it("arms no lockout below 5 failures", async () => {
    query.mockResolvedValueOnce({ rows: [{ count: 2 }] });
    await expect(recordFailure("a@b.com")).resolves.toBe(2);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it("reports live seconds left on an active lockout", async () => {
    query.mockResolvedValueOnce({ rows: [{ remaining: 17 }] });
    await expect(lockoutRemaining("A@B.com")).resolves.toBe(17);
    expect(query.mock.calls[0][1][0]).toBe("login_lock:a@b.com");
  });

  it("reports zero when no lockout row exists", async () => {
    query.mockResolvedValueOnce({ rows: [] });
    await expect(lockoutRemaining("a@b.com")).resolves.toBe(0);
  });

  it("clears both the counter and the lockout row", async () => {
    query.mockResolvedValueOnce({ rows: [] });
    await clearFailures("A@B.com");
    expect(query.mock.calls[0][1]).toEqual(["login_fail:a@b.com", "login_lock:a@b.com"]);
  });
});
