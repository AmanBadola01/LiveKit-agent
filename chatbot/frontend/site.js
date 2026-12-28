/* Marketing pages: auth chrome only (no chat boot). */
"use strict";

(async function siteBoot() {
  const userLine = document.getElementById("userLine");
  const logoutBtn = document.getElementById("logoutBtn");
  await VocariAuth.loadConfig();
  VocariAuth.bindLogout(logoutBtn);
  await VocariAuth.refreshChrome({ userLine, logoutBtn }, { optional: true });
})();