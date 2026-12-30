/* Shared mobile site nav drawer (additive; desktop nav unchanged). */
"use strict";

function bindSiteNav() {
  const toggle = document.getElementById("siteNavToggle");
  const drawer = document.getElementById("siteNavDrawer");
  const backdrop = document.getElementById("siteNavBackdrop");
  const closeBtn = document.getElementById("siteNavClose");
  const logoutBtn = document.getElementById("logoutBtn");
  const drawerLogout = document.getElementById("siteNavLogout");
  if (!toggle || !drawer) return;

  let lastFocus = null;

  const close = () => {
    drawer.hidden = true;
    if (backdrop) backdrop.hidden = true;
    toggle.setAttribute("aria-expanded", "false");
    document.body.classList.remove("site-nav-open");
    if (lastFocus && typeof lastFocus.focus === "function") lastFocus.focus();
  };

  const open = () => {
    lastFocus = document.activeElement;
    drawer.hidden = false;
    if (backdrop) backdrop.hidden = false;
    toggle.setAttribute("aria-expanded", "true");
    document.body.classList.add("site-nav-open");
    const first = drawer.querySelector("a, button");
  first?.focus();
  };

  toggle.addEventListener("click", () => (drawer.hidden ? open() : close()));
  closeBtn?.addEventListener("click", close);
  backdrop?.addEventListener("click", close);
  drawer.querySelectorAll("a").forEach((a) => a.addEventListener("click", close));
  drawerLogout?.addEventListener("click", () => {
    close();
    logoutBtn?.click();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !drawer.hidden) close();
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bindSiteNav);
} else {
  bindSiteNav();
}