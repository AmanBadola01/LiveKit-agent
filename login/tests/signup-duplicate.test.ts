// Route tests: repeat signups answer 409 without inserting, racing inserts included.
import { beforeEach, describe, expect, it, vi } from "vitest";

const { query, checkLimit } = vi.hoisted(() => ({ query: vi.fn(), checkLimit: vi.fn() }));

vi.mock("@/lib/db", () => ({ getPool: () => ({ query }) }));
vi.mock("@/lib/request", () => ({ clientIp: async () => "127.0.0.1", deviceLabel: async () => "test-agent" }));
vi.mock("@/lib/mailer", () => ({ sendVerifyMail: vi.fn() }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("@/lib/rate-limit", () => ({ checkLimit }));

import { POST } from "../app/api/auth/signup/route";

// signupRequest builds a JSON POST the way the signup page sends it.
function signupRequest(body: unknown): Request {
  return new Request("http://localhost/api/auth/signup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

const validBody = { email: "user@example.com", password: "password-123", consent: true };
const takenError = { error: "Email already exists. Try logging in instead." };

describe("POST /api/auth/signup duplicates", () => {
  beforeEach(() => {
    query.mockReset();
    checkLimit.mockReset();
    checkLimit.mockResolvedValue({ allowed: true, remaining: 4 });
  });

  it("answers 409 and skips the insert when the email is taken", async () => {
    query.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: "user-1" }] });
    const res = await POST(signupRequest(validBody));
    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toEqual(takenError);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it("answers 409 when a racing insert hits the unique index", async () => {
    query.mockResolvedValueOnce({ rowCount: 0, rows: [] });
    query.mockRejectedValueOnce({ code: "23505" });
    const res = await POST(signupRequest(validBody));
    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toEqual(takenError);
  });
});
