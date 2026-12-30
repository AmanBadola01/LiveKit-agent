/* Editorial Personas: auth chrome, preloaded voice samples, optional API sync. */
"use strict";

/** Pre-rendered intro lines (no live TTS). Files: assets/personas/{id}-intro.mp3 */
const PERSONA_SAMPLES = {
  general: "/assets/personas/general-intro.mp3",
  support: "/assets/personas/support-intro.mp3",
  technical: "/assets/personas/technical-intro.mp3",
  sales: "/assets/personas/sales-intro.mp3",
};

let activeVoiceBtn = null;
let activeAudio = null;

function resetVoiceBtn(btn) {
  const icon = btn.querySelector("[data-voice-icon]");
  const label = btn.querySelector("[data-voice-label]");
  if (icon) icon.textContent = "play_arrow";
  if (label) label.textContent = "Hear voice";
  btn.setAttribute("aria-pressed", "false");
}

function stopVoiceSample() {
  if (activeAudio) {
    activeAudio.pause();
    activeAudio.currentTime = 0;
    activeAudio = null;
  }
  if (activeVoiceBtn) {
    resetVoiceBtn(activeVoiceBtn);
    activeVoiceBtn = null;
  }
}

function bindVoiceButtons() {
  document.querySelectorAll("[data-voice-btn]").forEach((btn) => {
    btn.setAttribute("aria-pressed", "false");
    btn.addEventListener("click", () => {
      const id = btn.getAttribute("data-voice-btn");
      const src = id && PERSONA_SAMPLES[id];
      if (!src) return;
      if (activeVoiceBtn === btn) {
        stopVoiceSample();
        return;
      }
      stopVoiceSample();
      const icon = btn.querySelector("[data-voice-icon]");
      const label = btn.querySelector("[data-voice-label]");
      const audio = new Audio(src);
      activeAudio = audio;
      activeVoiceBtn = btn;
      if (icon) icon.textContent = "pause";
      if (label) label.textContent = "Playing sample";
      btn.setAttribute("aria-pressed", "true");
      audio.addEventListener("ended", () => stopVoiceSample());
      audio.addEventListener("error", () => stopVoiceSample());
      audio.play().catch(() => stopVoiceSample());
    });
  });
}

function applyApiPersonas(personas) {
  if (!Array.isArray(personas) || !personas.length) return;
  const byId = Object.fromEntries(personas.map((p) => [p.id, p]));
  document.querySelectorAll("[data-persona-id]").forEach((el) => {
    const pid = el.getAttribute("data-persona-id");
    const p = byId[pid];
    if (!p) return;
    const nameEl = el.querySelector("[data-persona-name]");
    const tagEl = el.querySelector("[data-persona-tagline]");
    if (nameEl) nameEl.textContent = p.name;
    if (tagEl) tagEl.textContent = p.tagline;
  });
  const footer = document.getElementById("personaFooterList");
  if (footer) {
    footer.innerHTML = personas
      .map(
        (p) =>
          `<li><a href="#${encodeURIComponent(p.id)}" class="hover:text-ivory transition-colors">${p.name}</a></li>`
      )
      .join("");
  }
}

(async function personasBoot() {
  await VocariAuth.loadConfig();
  const logoutBtn = document.getElementById("logoutBtn");
  const userLine = document.getElementById("userLine");
  VocariAuth.bindLogout(logoutBtn);
  const user = await VocariAuth.refreshChrome({ userLine, logoutBtn }, { optional: true });
  if (user && userLine) userLine.classList.remove("hidden");
  bindVoiceButtons();
  if (user) {
    try {
      const personas = await VocariAuth.api("/api/personas");
      applyApiPersonas(personas);
    } catch {
      /* static copy remains */
    }
  }
})();