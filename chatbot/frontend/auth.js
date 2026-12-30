/* Shared Vocari auth helpers for site pages and optional reuse. */
"use strict";

window.VocariAuth = (function () {
  let loginAppUrl = "";

  function normalizeLoginAppBase(url) {
    const fallback = "http://localhost:3000";
    let raw = (url || fallback).trim() || fallback;
    try {
      const u = new URL(raw);
      let path = u.pathname.replace(/\/$/, "") || "";
      while (path.includes("/auth/auth")) path = path.replace("/auth/auth", "/auth");
      if (path.endsWith("/login")) path = path.slice(0, -"/login".length);
      if (!path.endsWith("/auth")) path = path ? `${path}/auth` : "/auth";
      u.pathname = path;
      return u.toString().replace(/\/$/, "");
    } catch {
      return "http://localhost:3000/auth";
    }
  }

  function loginAppHref(subpath) {
    const suffix = subpath.startsWith("/") ? subpath : `/${subpath}`;
    return `${normalizeLoginAppBase(loginAppUrl)}${suffix}`;
  }

  async function loadConfig() {
    try {
      const cfg = await fetch("/api/config").then((r) => r.json());
      loginAppUrl = cfg.loginAppUrl || "";
    } catch {
      loginAppUrl = "";
    }
  }

  async function api(path, opts = {}) {
    const resp = await fetch(path, {
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      ...opts,
    });
    if (resp.status === 401) throw new Error("Signed out");
    if (!resp.ok) {
      const body = await resp.json().catch(() => ({}));
      throw new Error(body.detail || `Request failed (${resp.status})`);
    }
    return resp.json();
  }

  function redirectToLogin() {
    window.location.href = loginAppHref("/login");
  }

  function bindLogout(btn) {
    if (!btn) return;
    btn.addEventListener("click", async () => {
      await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" }).catch(() => {});
      redirectToLogin();
    });
  }

  // Optional auth: signed-in chrome on marketing pages; redirect when requireAuth.
  async function refreshChrome(els, { optional = true } = {}) {
    const { userLine, logoutBtn } = els || {};
    try {
      const me = await api("/api/auth/me");
      if (userLine) userLine.textContent = me.user.email || "";
      if (logoutBtn) logoutBtn.hidden = false;
      const navUser = document.getElementById("siteNavUserLine");
      if (navUser) navUser.textContent = me.user.email || "";
      const navLogout = document.getElementById("siteNavLogout");
      if (navLogout) navLogout.hidden = false;
      return me.user;
    } catch {
      if (userLine) userLine.textContent = "";
      if (logoutBtn) logoutBtn.hidden = true;
      const navUser = document.getElementById("siteNavUserLine");
      if (navUser) navUser.textContent = "";
      const navLogout = document.getElementById("siteNavLogout");
      if (navLogout) navLogout.hidden = true;
      if (!optional) redirectToLogin();
      return null;
    }
  }

  return { loadConfig, loginAppHref, redirectToLogin, api, bindLogout, refreshChrome };
})();