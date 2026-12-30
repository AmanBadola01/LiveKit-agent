/* Editorial About page: optional session chrome only. */
"use strict";

(async function aboutBoot() {
  await VocariAuth.loadConfig();
  const logoutBtn = document.getElementById("logoutBtn");
  const userLine = document.getElementById("userLine");
  VocariAuth.bindLogout(logoutBtn);
  const user = await VocariAuth.refreshChrome({ userLine, logoutBtn }, { optional: true });
  if (user && userLine) userLine.classList.remove("hidden");
})();