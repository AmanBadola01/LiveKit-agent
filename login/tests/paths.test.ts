// Unit tests: API prefixing and base-stripping stay consistent on every host.
import { describe, expect, it } from "vitest";
import { AUTH_BASE, apiUrl, stripAuthBase } from "../lib/paths";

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
});
