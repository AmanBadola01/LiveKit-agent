import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_POST_LOGIN_PATH, postLoginUrl } from "../lib/landing";

describe("postLoginUrl", () => {
  const prev = process.env.NEXT_PUBLIC_POST_LOGIN_URL;

  afterEach(() => {
    if (prev === undefined) delete process.env.NEXT_PUBLIC_POST_LOGIN_URL;
    else process.env.NEXT_PUBLIC_POST_LOGIN_URL = prev;
  });

  it("uses NEXT_PUBLIC_POST_LOGIN_URL when set", () => {
    process.env.NEXT_PUBLIC_POST_LOGIN_URL = "http://localhost:8080/agent.html";
    expect(postLoginUrl()).toBe("http://localhost:8080/agent.html");
  });

  it("falls back to chat path, not the login app home", () => {
    delete process.env.NEXT_PUBLIC_POST_LOGIN_URL;
    expect(postLoginUrl()).toBe(DEFAULT_POST_LOGIN_PATH);
    expect(postLoginUrl()).not.toContain("/auth/");
  });
});