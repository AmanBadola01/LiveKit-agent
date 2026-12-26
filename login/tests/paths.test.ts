// Unit tests: API prefixing and base-stripping stay consistent on every host.
import { describe, expect, it } from "vitest";
import { AUTH_BASE, absoluteAppUrl, apiUrl, publicAppBase, publicOrigin, stripAuthBase } from "../lib/paths";

describe("login paths", () => {
  it("exposes the /auth base", () => {
    expect(AUTH_BASE).toBe("/auth");
  });

  it("prefixes API routes with the base", () => {
    expect(apiUrl("/api/auth/login")).toBe("/auth/api/auth/login");
    expect(apiUrl("/")).toBe("/auth/");
  });

  it("strips the base for page matching", () => {
    expect(stripAuthBase("/auth/login")).toBe("/login");
    expect(stripAuthBase("/auth")).toBe("/");
    expect(stripAuthBase("/")).toBe("/");
  });

  it("leaves unprefixed paths alone", () => {
    expect(stripAuthBase("/login")).toBe("/login");
    expect(stripAuthBase("/api/auth/login")).toBe("/api/auth/login");
  });

  it("builds Google OAuth callback with basePath", () => {
    const prev = process.env.APP_URL;
    process.env.APP_URL = "http://localhost:8080";
    try {
    expect(absoluteAppUrl("/api/auth/google/callback")).toBe(
      "http://localhost:8080/auth/api/auth/google/callback"
    );
    expect(publicOrigin()).toBe("http://localhost:8080");
      expect(publicAppBase()).toBe("http://localhost:8080/auth");
    } finally {
      if (prev === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = prev;
    }
  });

  it("strips /auth from APP_URL when present", () => {
    const prev = process.env.APP_URL;
    process.env.APP_URL = "http://localhost:8080/auth";
    try {
      expect(absoluteAppUrl("/api/auth/google/callback")).toBe(
        "http://localhost:8080/auth/api/auth/google/callback"
      );
    } finally {
      if (prev === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = prev;
    }
  });
});
