/* Vocari marketing home: auth chrome + optional live personas from API. */
"use strict";

function personaInitial(name) {
  const ch = (name || "V").trim().charAt(0).toUpperCase();
  return ch || "V";
}

function renderPersonaCards(personas) {
  const grid = document.getElementById("personaGrid");
  if (!grid || !Array.isArray(personas) || !personas.length) return;
  const samples = {
    general:
      "“Here is the short version first—we can go deeper into any section if you want.”",
    support:
      "“I hear you on the billing surprise. Let’s confirm the invoice date, then fix the charge.”",
    technical:
      "“Step one: open Settings → Integrations. Step two: rotate the API key and save.”",
    sales:
      "“The Pro tier covers voice plus document chat—want a quick comparison before you decide?”",
  };
  grid.innerHTML = personas
    .map((p) => {
      const initial = personaInitial(p.name);
      const tag = (p.tagline || "").split("·")[0].trim() || p.tagline || "";
      const quote = samples[p.id] || `“${p.tagline || p.name}”`;
      const accent = p.id === "general";
      return `<article class="flex flex-col gap-lg p-xl rounded-lg border border-ivory/15 bg-ivory/[0.03]">
  <div class="flex items-center gap-md">
    <span class="w-11 h-11 rounded-full border ${accent ? "border-copper bg-copper/20" : "border-ivory/30 bg-ivory/10"} text-ivory font-serif text-lg font-medium inline-flex items-center justify-center shrink-0">${initial}</span>
    <div class="flex flex-col">
      <h3 class="font-serif text-feature-title text-ivory">${p.name}</h3>
      <span class="font-mono text-mono-label uppercase text-ivory-muted">${tag}</span>
    </div>
  </div>
  <p class="font-sans text-body-lg text-ivory/85 text-pretty">${quote}</p>
</article>`;
    })
    .join("");
  const footerList = document.getElementById("personaFooterList");
  if (footerList) {
    footerList.innerHTML = personas
      .map(
        (p) =>
          `<li><a href="/personas.html#${encodeURIComponent(p.id)}" class="hover:text-ivory transition-colors">${p.name}</a></li>`
      )
      .join("");
  }
}

// Back-forward cache can restore the pre-redesign home for "/"; reload when restored.
window.addEventListener("pageshow", (event) => {
  if (event.persisted) window.location.reload();
});

(async function homeBoot() {
  await VocariAuth.loadConfig();
  const logoutBtn = document.getElementById("logoutBtn");
  const userLine = document.getElementById("userLine");
  VocariAuth.bindLogout(logoutBtn);
  const user = await VocariAuth.refreshChrome({ userLine, logoutBtn }, { optional: true });
  if (user && userLine) {
    userLine.classList.remove("hidden");
  }
  if (user) {
    try {
      const personas = await VocariAuth.api("/api/personas");
      renderPersonaCards(personas);
    } catch {
      /* static markup in index.html stays */
    }
  }
})();