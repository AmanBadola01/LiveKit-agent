/* Vocari chat: Next.js auth UI, REST + WebSocket streaming, reference mockup DOM. */
"use strict";

const ICON_CHAT =
  '<svg class="chat-item-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M21 11.5a8.4 8.4 0 0 1-1.1 4.2 8.5 8.5 0 0 1-7.4 4.3 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.6A8.4 8.4 0 0 1 3 11.5 8.5 8.5 0 0 1 11.5 3 8.5 8.5 0 0 1 21 11.5z"/></svg>';
const ICON_TRASH =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/></svg>';
const ICON_AVATAR =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M4 10v4"/><path d="M8 8v8"/><path d="M12 5v14"/><path d="M16 9v6"/><path d="M20 11v2"/></svg>';

const els = {
  userLine: document.getElementById("userLine"),
  logoutBtn: document.getElementById("logoutBtn"),
  layout: document.getElementById("layout"),
  chatList: document.getElementById("chatList"),
  newChatBtn: document.getElementById("newChatBtn"),
  docArea: document.getElementById("docArea"),
  chatPanel: document.getElementById("chatPanel"),
  messages: document.getElementById("messages"),
  emptyHint: document.getElementById("emptyHint"),
  typingRow: document.getElementById("typingRow"),
  composer: document.getElementById("composer"),
  attachBtn: document.getElementById("attachBtn"),
  fileInput: document.getElementById("fileInput"),
  box: document.getElementById("box"),
  sendBtn: document.getElementById("sendBtn"),
  stopBtn: document.getElementById("stopBtn"),
  chatMsg: document.getElementById("chatMsg"),
  speakerBtn: document.getElementById("speakerBtn"),
  speakLine: document.getElementById("speakLine"),
  voiceLink: document.getElementById("voiceLink") || document.getElementById("voiceModeLink"),
  chatTitle: document.getElementById("chatTitle"),
  chatDocMeta: document.getElementById("chatDocMeta"),
  activePersonaName: document.getElementById("activePersonaName"),
  personaStack: document.getElementById("persona-stack"),
  memoryBtn: document.getElementById("memoryBtn"),
  memoryPanel: document.getElementById("memoryPanel"),
  memoryList: document.getElementById("memoryList"),
  memoryCount: document.getElementById("memoryCount"),
  memoryClearBtn: document.getElementById("memoryClearBtn"),
  userNameLine: document.getElementById("userNameLine"),
  userAvatar: document.getElementById("userAvatar"),
  composerDocChip: document.getElementById("composerDocChip"),
  composerUpload: document.getElementById("composerUpload"),
  composerUploadFill: document.getElementById("composerUploadFill"),
  composerUploadPct: document.getElementById("composerUploadPct"),
  composerUploadTrack: document.querySelector("#composerUpload .composer-upload-track"),
  micBtn: document.getElementById("micBtn"),
  side: document.getElementById("side"),
  sidebarOpenBtn: document.getElementById("sidebarOpenBtn"),
  sidebarCloseBtn: document.getElementById("sidebarCloseBtn"),
  sidebarBackdrop: document.getElementById("sidebarBackdrop"),
};

const EDITORIAL = document.documentElement.dataset.vocariAgent === "journal-v1";

const state = {
  ws: null,
  chatId: null,
  streaming: false,
  streamEl: null,
  /** In-flight WS reply: { chatId: string | null } (null = new chat until server assigns id). */
  activeStream: null,
  loginAppUrl: "",
  doc: null,
  pollTimer: null,
  speakerOn: true,
  ttsQueue: [],
  ttsPlaying: false,
  ttsAudio: null,
  ttsOrder: 0,
  ttsWarnedOnce: false,
  preferredPersona: null,
  chatPersona: "general",
  personaCatalog: [],
  bulkLoadingMessages: false,
  stickToBottom: true,
};

let scrollChatRaf = 0;

const VALID_PERSONAS = new Set(["general", "support", "technical", "sales"]);

function readPreferredPersona() {
  try {
    const p = new URLSearchParams(window.location.search).get("persona");
    if (p && VALID_PERSONAS.has(p.trim().toLowerCase())) return p.trim().toLowerCase();
  } catch { /* ignore */ }
  return null;
}

const SPEAKER_KEY = "vocari_speaker_on";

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
  return `${normalizeLoginAppBase(state.loginAppUrl)}${suffix}`;
}

function loadSpeakerPref() {
  try {
    const v = sessionStorage.getItem(SPEAKER_KEY);
    if (v === "0") state.speakerOn = false;
  } catch { /* ignore */ }
  syncSpeakerUi();
}

function syncSpeakerUi() {
  if (!els.speakerBtn) return;
  els.speakerBtn.setAttribute("aria-pressed", state.speakerOn ? "true" : "false");
  if (EDITORIAL) {
    const icon = state.speakerOn ? "volume_up" : "volume_off";
    els.speakerBtn.innerHTML = `<span class="material-symbols-outlined text-[18px]">${icon}</span>`;
    els.speakerBtn.title = state.speakerOn ? "Spoken replies on" : "Spoken replies off";
  } else {
    els.speakerBtn.textContent = state.speakerOn ? "Speaker on" : "Speaker off";
  }
}

function syncChatHeader(title) {
  if (!EDITORIAL || !els.chatTitle) return;
  els.chatTitle.textContent = title || "New conversation";
}

function syncDocMetaLabel() {
  if (!EDITORIAL || !els.chatDocMeta) return;
  if (state.doc && state.doc.status === "ready") {
    const n = state.doc.page_count;
    const pages = n ? `${n} PAGE${n === 1 ? "" : "S"}` : "DOCUMENT";
    els.chatDocMeta.textContent = `DOCUMENT-BACKED · ${pages}`;
  } else if (state.doc) els.chatDocMeta.textContent = "DOCUMENT PROCESSING";
  else els.chatDocMeta.textContent = "TEXT THREAD";
}

function syncComposerDocChip() {
  if (!EDITORIAL) return;
  if (els.composerDocChip) els.composerDocChip.hidden = true;
}

function setComposerUploadProgress(pct) {
  if (!EDITORIAL || !els.composerUpload) return;
  if (pct == null || pct < 0) {
    els.composerUpload.hidden = true;
    if (els.composerUploadTrack) els.composerUploadTrack.setAttribute("aria-valuenow", "0");
    return;
  }
  const n = Math.min(100, Math.max(0, Math.round(pct)));
  els.composerUpload.hidden = false;
  if (els.composerUploadFill) els.composerUploadFill.style.width = `${n}%`;
  if (els.composerUploadPct) els.composerUploadPct.textContent = `${n}%`;
  if (els.composerUploadTrack) els.composerUploadTrack.setAttribute("aria-valuenow", String(n));
}

function postFormUpload(url, form, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.withCredentials = true;
    xhr.upload.onprogress = (e) => {
      if (!onProgress) return;
      if (e.lengthComputable && e.total > 0) {
        onProgress(Math.min(100, Math.round((e.loaded / e.total) * 100)));
      }
    };
    xhr.onload = () => {
      let body = null;
      try {
        body = xhr.responseText ? JSON.parse(xhr.responseText) : null;
      } catch {
        reject(new Error("Invalid upload response"));
        return;
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(body);
        return;
      }
      const detail = (body && body.detail) || `Upload failed (${xhr.status})`;
      reject(new Error(detail));
    };
    xhr.onerror = () => reject(new Error("Upload failed"));
    xhr.send(form);
  });
}

const PERSONA_BTN_ACTIVE =
  "persona-pick w-10 h-10 rounded-full bg-ink text-ivory border-2 border-paper font-serif text-base flex items-center justify-center z-30";
const PERSONA_BTN_IDLE =
  "persona-pick w-8 h-8 rounded-full bg-paper border border-rule text-muted font-serif text-sm flex items-center justify-center hover:border-primary transition-colors";

function syncPersonaUi() {
  if (!EDITORIAL) return;
  if (els.activePersonaName) els.activePersonaName.textContent = personaDisplayName(state.chatPersona);
  const order = ["general", "support", "technical", "sales"];
  els.personaStack?.querySelectorAll(".persona-pick").forEach((btn) => {
    const on = btn.dataset.persona === state.chatPersona;
    const zi = order.indexOf(btn.dataset.persona);
    btn.className = on ? PERSONA_BTN_ACTIVE : `${PERSONA_BTN_IDLE} z-${Math.max(0, zi) * 10}`;
    btn.setAttribute("aria-pressed", on ? "true" : "false");
  });
}

function renderPersonaStack() {
  if (!EDITORIAL || !els.personaStack) return;
  const order = ["general", "support", "technical", "sales"];
  els.personaStack.innerHTML = order
    .map((id, i) => {
      const p = state.personaCatalog.find((x) => x.id === id) || { id, name: id };
      const on = id === state.chatPersona;
      const cls = on ? PERSONA_BTN_ACTIVE : `${PERSONA_BTN_IDLE} z-${i * 10}`;
      return `<button type="button" class="${cls}" data-persona="${escapeHtml(p.id)}" title="${escapeHtml(p.name)}" aria-label="${escapeHtml(p.name)}" aria-pressed="${on}">${personaLetter(id)}</button>`;
    })
    .join("");
  els.personaStack.querySelectorAll(".persona-pick").forEach((btn) => {
    btn.addEventListener("click", () => setChatPersona(btn.dataset.persona));
  });
}

async function loadPersonaCatalog() {
  if (!EDITORIAL) return;
  try {
    state.personaCatalog = await api("/api/personas");
  } catch {
    state.personaCatalog = [
      { id: "general", name: "General Assistant" },
      { id: "support", name: "Customer Support Agent" },
      { id: "technical", name: "Technical Expert" },
      { id: "sales", name: "Sales Assistant" },
    ];
  }
  renderPersonaStack();
}

async function setChatPersona(pid) {
  const id = (pid || "").trim().toLowerCase();
  if (!VALID_PERSONAS.has(id)) return;
  state.chatPersona = id;
  syncPersonaUi();
  if (!state.chatId) return;
  try {
    await api(`/api/chats/${state.chatId}`, { method: "PATCH", body: JSON.stringify({ persona: id }) });
  } catch (e) {
    notifyUser(e.message || "Could not switch persona", { title: "Persona" });
  }
}

async function refreshMemory() {
  if (!EDITORIAL) return;
  try {
    const rows = await api("/api/memories");
    if (els.memoryCount) els.memoryCount.textContent = String(rows.length);
    if (!els.memoryList) return;
    els.memoryList.innerHTML = rows
      .map(
        (m) =>
          `<li><span class="flex-1">${escapeHtml(m.fact)}</span><button type="button" data-mem-id="${escapeHtml(m.id)}" aria-label="Remove">×</button></li>`
      )
      .join("");
    els.memoryList.querySelectorAll("button[data-mem-id]").forEach((b) => {
      b.addEventListener("click", async () => {
        try {
          await api(`/api/memories/${b.dataset.memId}`, { method: "DELETE" });
          await refreshMemory();
        } catch (e) {
          notifyUser(e.message || "Could not delete memory", { title: "Memory" });
        }
      });
    });
  } catch (e) {
    console.warn("Memory load failed:", e);
  }
}

function initEditorialUser(user) {
  if (!EDITORIAL) return;
  const email = user.email || "";
  const name = (user.name || email.split("@")[0] || "You").trim();
  if (els.userNameLine) els.userNameLine.textContent = name;
  if (els.userAvatar) els.userAvatar.textContent = (name.charAt(0) || "?").toUpperCase();
}

let editorialUiReady = false;
function bindEditorialUi() {
  if (!EDITORIAL || editorialUiReady) return;
  editorialUiReady = true;
  els.memoryBtn?.addEventListener("click", () => {
    if (!els.memoryPanel) return;
    const willOpen = els.memoryPanel.hidden;
    els.memoryPanel.hidden = !willOpen;
    if (willOpen) refreshMemory();
  });
  els.memoryClearBtn?.addEventListener("click", async () => {
    if (!confirm("Clear all saved memory?")) return;
    try {
      await api("/api/memories", { method: "DELETE" });
      await refreshMemory();
    } catch (e) {
      notifyUser(e.message || "Could not clear memory", { title: "Memory" });
    }
  });
  bindComposerInset();
  els.chatPanel?.addEventListener(
    "scroll",
    () => {
      const panel = els.chatPanel;
      if (!panel) return;
      const gap = panel.scrollHeight - panel.scrollTop - panel.clientHeight;
      state.stickToBottom = gap < 120;
    },
    { passive: true }
  );
}

// Keep the header Voice entry bound to the open chat only (shared chat_id).
function updateVoiceLink() {
  const a = els.voiceLink;
  if (!a) return;
  const ready = !!state.chatId && !state.streaming;
  a.href = state.chatId ? `/voice.html?chat_id=${encodeURIComponent(state.chatId)}` : "/voice.html";
  a.classList.toggle("mode-disabled", !ready);
  a.setAttribute("aria-disabled", ready ? "false" : "true");
}

if (typeof document !== "undefined") {
  const vl = document.getElementById("voiceLink") || document.getElementById("voiceModeLink");
  if (vl && !vl._vocariGuard) {
    vl._vocariGuard = true;
    vl.addEventListener("click", (e) => {
      if (!state.chatId || state.streaming) {
        e.preventDefault();
        notifyUser(
          !state.chatId
            ? "Open or create a chat first, then continue in voice."
            : "Wait for the reply to finish before switching to voice.",
          { title: "Voice" }
        );
      }
    });
  }
}

function clearSpeechQueue() {
  state.ttsQueue = [];
  state.ttsPlaying = false;
  if (state.ttsAudio) {
    try { state.ttsAudio.pause(); } catch { /* ignore */ }
    state.ttsAudio = null;
  }
  if (els.speakLine) els.speakLine.hidden = true;
  document.querySelectorAll("#messages li.speaking").forEach((el) => el.classList.remove("speaking"));
}

async function fetchTtsWav(sentenceId, text) {
  const resp = await fetch("/api/chat/tts", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sentence_id: sentenceId, text }),
  });
  if (resp.status === 401) {
    redirectToLogin();
    throw new Error("Signed out");
  }
  if (!resp.ok) {
    if (!state.ttsWarnedOnce && (resp.status === 503 || resp.status === 502)) {
      state.ttsWarnedOnce = true;
      console.info("Chat speech skipped (TTS not available or misconfigured). Text chat unchanged.");
    }
    return null;
  }
  return resp.blob();
}

function playNextTts() {
  if (!state.speakerOn || state.ttsPlaying) return;
  const next = state.ttsQueue.shift();
  if (!next) {
    if (els.speakLine) els.speakLine.hidden = true;
    return;
  }
  state.ttsPlaying = true;
  if (els.speakLine) {
    els.speakLine.hidden = false;
    els.speakLine.textContent = next.text;
  }
  if (state.streamEl) state.streamEl.classList.add("speaking");
  const url = URL.createObjectURL(next.blob);
  const audio = new Audio(url);
  state.ttsAudio = audio;
  const finish = () => {
    URL.revokeObjectURL(url);
    state.ttsAudio = null;
    state.ttsPlaying = false;
    if (state.streamEl) state.streamEl.classList.remove("speaking");
    playNextTts();
  };
  audio.onended = finish;
  audio.onerror = finish;
  const p = audio.play();
  if (p) p.catch(() => { state.ttsPlaying = false; playNextTts(); });
}

function enqueueSentence(msg) {
  if (!state.speakerOn || !msg.text) return;
  const order = ++state.ttsOrder;
  const id = msg.id || `s${order}`;
  fetchTtsWav(id, msg.text)
    .then((blob) => {
      if (!blob) return;
      state.ttsQueue.push({ blob, text: msg.text, order });
      state.ttsQueue.sort((a, b) => a.order - b.order);
      playNextTts();
    })
    .catch(() => {});
}


const WS_ERROR_TITLES = {
  rate_limited: "Too many messages",
  llm_down: "Assistant unavailable",
  turn_failed: "Could not answer",
  not_found: "Chat not found",
  input_too_long: "Message too long",
  blocked: "Message blocked",
  busy: "Please wait",
  bad_request: "Invalid request",
  empty: "Empty message",
};

let userToastBackdrop = null;
let userToastDismiss = null;

function detailToText(detail) {
  if (detail == null) return "";
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) {
    return detail
      .map((item) => {
        if (typeof item === "string") return item;
        if (item && typeof item === "object") return item.msg || item.message || "";
        return "";
      })
      .filter(Boolean)
      .join(" ");
  }
  if (typeof detail === "object") return detail.msg || detail.message || "";
  return String(detail);
}

function formatUserError(err) {
  const raw = err instanceof Error ? err.message : String(err ?? "");
  if (!raw || raw === "NETWORK_UNREACHABLE") {
    return "The server is unreachable. Check that Vocari is running and try again.";
  }
  if (/failed to fetch|networkerror|network error|load failed/i.test(raw)) {
    return "The server is unreachable. Check your connection and try again.";
  }
  if (/rate limit reached/i.test(raw)) {
    return "The AI provider rate limit was reached. Wait a minute and try sending again.";
  }
  if (/Groq failed/i.test(raw) && /rate limit/i.test(raw)) {
    return "The AI provider rate limit was reached. Wait a minute and try sending again.";
  }
  if (/Groq failed/i.test(raw) && /Gemini failed/i.test(raw)) {
    return "The assistant is temporarily unavailable. Try again in a moment.";
  }
  if (raw === "Service unavailable" || /login service is unreachable/i.test(raw)) {
    return "A required service is unavailable. If this persists, restart the Vocari stack.";
  }
  return raw;
}

function dismissUserToast() {
  userToastBackdrop?.remove();
  userToastBackdrop = null;
  userToastDismiss = null;
  const root = document.getElementById("userToastRoot");
  if (root) {
    root.hidden = true;
    root.innerHTML = "";
  }
}

function showUserToast(title, body) {
  const root = document.getElementById("userToastRoot");
  if (!root) return;
  dismissUserToast();
  const backdrop = document.createElement("button");
  backdrop.type = "button";
  backdrop.className = "user-toast-backdrop";
  backdrop.setAttribute("aria-label", "Dismiss notice");
  backdrop.addEventListener("click", dismissUserToast);
  userToastBackdrop = backdrop;
  document.body.appendChild(backdrop);
  root.hidden = false;
  root.innerHTML = `<div class="user-toast" role="alertdialog" aria-labelledby="userToastTitle" aria-describedby="userToastBody">
    <h2 class="user-toast-title" id="userToastTitle">${escapeHtml(title)}</h2>
    <p class="user-toast-body" id="userToastBody">${escapeHtml(body)}</p>
    <div class="user-toast-actions">
      <button type="button" class="user-toast-dismiss">OK</button>
    </div>
  </div>`;
  const btn = root.querySelector(".user-toast-dismiss");
  userToastDismiss = btn;
  btn?.addEventListener("click", dismissUserToast);
  btn?.focus();
}

function notifyUser(message, { title = "Notice", popup = true } = {}) {
  const body = formatUserError(message);
  if (els.chatMsg) els.chatMsg.textContent = body;
  if (popup) showUserToast(title, body);
}

function wsErrorCopy(msg) {
  const code = msg.code;
  let body = msg.message || "Something went wrong.";
  if (code === "rate_limited" && msg.retry_after_s) {
    body = `${body} Try again in about ${msg.retry_after_s} seconds.`;
  }
  return { title: WS_ERROR_TITLES[code] || "Could not complete", body: formatUserError(body) };
}

async function api(path, opts = {}) {
  let resp;
  try {
    resp = await fetch(path, {
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      ...opts,
    });
  } catch {
    throw new Error("NETWORK_UNREACHABLE");
  }
  if (resp.status === 401) {
    redirectToLogin();
    throw new Error("Signed out");
  }
  if (resp.status === 503) {
    const body = await resp.json().catch(() => ({}));
    throw new Error(detailToText(body.detail) || "Service unavailable");
  }
  if (!resp.ok) {
    const body = await resp.json().catch(() => ({}));
    throw new Error(detailToText(body.detail) || body.error || `Request failed (${resp.status})`);
  }
  if (resp.status === 204) return null;
  return resp.json();
}

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function renderMarkdown(src) {
  const code = [];
  const NUL = String.fromCharCode(0);
  let html = escapeHtml(src).replace(/```([\s\S]*?)```/g, (_, b) => {
    code.push(b);
    return NUL + (code.length - 1) + NUL;
  });
  html = html
    .replace(/`([^`\n]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|\W)\*([^*\n]+)\*/g, "$1<em>$2</em>")
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  html = html
    .split("\n")
    .map((line) => (/^\s*[-*]\s+/.test(line) ? `<li>${line.replace(/^\s*[-*]\s+/, "")}</li>` : line))
    .join("\n")
    .replace(/(<li>.*<\/li>\n?)+/g, "<ul>$&</ul>")
    .replace(/\n/g, "<br>");
  return html.replace(new RegExp(NUL + "([0-9]+)" + NUL, "g"), (_, i) => `<pre><code>${code[Number(i)]}</code></pre>`);
}

function updateEmptyHint() {
  els.emptyHint.hidden = els.messages.children.length > 0 || state.streaming;
}

function setMessageMeta(li, model, extra) {
  if (!li._meta) return;
  if (!model) {
    li._meta.hidden = true;
    return;
  }
  li._meta.hidden = false;
  li._meta.textContent = extra ? `${model}${extra}` : model;
}

function personaDisplayName(id) {
  const p = state.personaCatalog.find((x) => x.id === id);
  return p ? p.name : id || "Assistant";
}

function personaForMessage(m) {
  if (m?.persona && VALID_PERSONAS.has(m.persona)) return m.persona;
  return "general";
}

function personaLetter(id) {
  const name = personaDisplayName(id);
  return (name.trim().charAt(0) || "V").toUpperCase();
}

/** API stores UTC but often serializes without a Z; naive strings must be read as UTC. */
function parseMsgInstant(raw) {
  if (raw == null || raw === "") return null;
  if (raw instanceof Date) return Number.isNaN(raw.getTime()) ? null : raw;
  let s = String(raw).trim();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2} \d{2}:/.test(s)) s = `${s.replace(" ", "T")}`;
  const hasTz = /[zZ]$|[+-]\d{2}:?\d{2}$/.test(s);
  const d = new Date(hasTz ? s : `${s}Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

function formatMsgTime(iso) {
  const d = parseMsgInstant(iso);
  if (!d) return "";
  return d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}

function msgTimeNow() {
  return new Date().toISOString();
}

function scrollChatToBottom({ behavior = "auto" } = {}) {
  const panel = els.chatPanel;
  if (!panel) return;
  const top = panel.scrollHeight - panel.clientHeight;
  panel.scrollTo({ top: Math.max(0, top), behavior });
}

function scheduleScrollChatToBottom({ behavior = "auto" } = {}) {
  if (scrollChatRaf) cancelAnimationFrame(scrollChatRaf);
  scrollChatRaf = requestAnimationFrame(() => {
    scrollChatRaf = 0;
    scrollChatToBottom({ behavior });
    if (behavior === "auto") {
      requestAnimationFrame(() => scrollChatToBottom({ behavior: "auto" }));
    }
  });
}

function bindComposerInset() {
  const foot = document.querySelector(".composer-foot");
  const panel = els.chatPanel;
  if (!foot || !panel) return;
  const sync = () => {
    const h = foot.getBoundingClientRect().height;
    panel.style.setProperty("--composer-inset", `${Math.ceil(h) + 16}px`);
  };
  sync();
  if (typeof ResizeObserver !== "undefined") {
    new ResizeObserver(sync).observe(foot);
  }
  window.addEventListener("resize", sync, { passive: true });
}

function afterMessageAppended(meta = {}) {
  if (state.bulkLoadingMessages) return;
  const behavior = meta.scrollBehavior || (meta.role === "user" ? "auto" : "smooth");
  if (state.stickToBottom || meta.role === "user") {
    scheduleScrollChatToBottom({ behavior });
  }
}

function addBubble(role, text, model, meta = {}) {
  if (EDITORIAL) return addBubbleEditorial(role, text, model, meta);
  const li = document.createElement("li");
  li.className = `msg-item ${role}`;

  if (role === "assistant") {
    const avatar = document.createElement("div");
    avatar.className = "msg-avatar";
    avatar.innerHTML = ICON_AVATAR;
    const bubble = document.createElement("div");
    bubble.className = "msg-bubble assistant";
    const body = document.createElement("div");
    body.className = "msg-body";
    body.innerHTML = renderMarkdown(text);
    const meta = document.createElement("div");
    meta.className = "msg-meta";
    meta.hidden = !model;
    if (model) meta.textContent = model;
    bubble.append(body, meta);
    li.append(avatar, bubble);
    li._body = body;
    li._meta = meta;
    li._scroll = bubble;
  } else {
    const bubble = document.createElement("div");
    bubble.className = "msg-bubble user";
    bubble.innerHTML = renderMarkdown(text);
    li.appendChild(bubble);
    li._body = bubble;
    li._scroll = bubble;
  }

  els.messages.appendChild(li);
  afterMessageAppended({ role });
  updateEmptyHint();
  return li;
}

function addBubbleEditorial(role, text, model, meta = {}) {
  const li = document.createElement("li");
  li.className = `journal-entry msg-item ${role}`;
  const time = formatMsgTime(meta.created_at);
  const personaId = meta.persona || state.chatPersona || "general";
  const pName = personaDisplayName(personaId).toUpperCase();

  if (role === "user") {
    li.innerHTML = `<section class="journal-entry-grid pb-2xl border-b border-rule"><div class="flex flex-col gap-xl"><div class="flex flex-col gap-xs pl-md border-l-2 border-rule"><span class="msg-user-label font-mono text-mono-label uppercase text-muted">YOU${time ? ` · ${time}` : ""}</span><h2 class="msg-user-text font-serif text-question text-ink-text text-balance">${renderMarkdown(text)}</h2></div></div><div aria-hidden="true"></div></section>`;
    li._body = li.querySelector(".msg-user-text");
    li._scroll = li;
  } else {
    const bodyHtml = renderMarkdown(text);
    const marginBody = meta.citationNote
      ? meta.citationNote
      : model
        ? `<span class="font-mono text-mono-label uppercase text-muted">${escapeHtml(model)}</span>`
        : "";
    const marginAside = marginBody
      ? `<aside class="msg-margin flex flex-col gap-lg pt-xl" aria-label="Margin note">${marginBody}</aside>`
      : `<div aria-hidden="true"></div>`;
    li.innerHTML = `<section class="journal-entry-grid pb-2xl border-b border-rule"><div class="flex flex-col gap-md"><div class="msg-assistant-head flex items-center gap-sm pt-xs"><span class="msg-avatar-letter w-6 h-6 rounded-full bg-ink text-ivory font-serif text-xs flex items-center justify-center shrink-0" aria-hidden="true">${personaLetter(personaId)}</span><span class="msg-assistant-label font-mono text-mono-label uppercase text-primary font-medium">${escapeHtml(pName)}${time ? ` · ${time}` : ""}</span></div><div class="msg-body font-sans text-answer-body text-ink-text">${bodyHtml}</div><div class="msg-meta hidden text-sm text-muted"></div></div>${marginAside}</section>`;
    li._body = li.querySelector(".msg-body");
    li._meta = li.querySelector(".msg-meta");
    li._scroll = li.querySelector("section");
    if (model && li._meta) {
      li._meta.hidden = false;
      li._meta.textContent = model;
    }
  }

  els.messages.appendChild(li);
  afterMessageAppended({ role, scrollBehavior: meta.scrollBehavior });
  updateEmptyHint();
  return li;
}

function setBusy(streaming) {
  state.streaming = streaming;
  els.typingRow.hidden = !streaming;
  els.stopBtn.hidden = !streaming;
  els.sendBtn.disabled = streaming;
  updateEmptyHint();
  updateVoiceLink();
  if (streaming && state.stickToBottom) scheduleScrollChatToBottom({ behavior: "auto" });
}

function activeStreamVisible() {
  if (!state.activeStream) return false;
  const id = state.activeStream.chatId;
  if (id == null) return state.chatId == null;
  return state.chatId === id;
}

function detachActiveStream({ sendStop = false } = {}) {
  if (sendStop && state.activeStream && state.ws?.readyState === WebSocket.OPEN) {
    try {
      state.ws.send(JSON.stringify({ type: "stop" }));
    } catch {
      /* ignore */
    }
  }
  clearSpeechQueue();
  if (state.streamEl) {
    state.streamEl.remove();
    state.streamEl = null;
  }
  state.activeStream = null;
  setBusy(false);
}

function bindStreamChatId(serverChatId) {
  if (!state.activeStream || serverChatId == null) return;
  if (state.activeStream.chatId == null) state.activeStream.chatId = serverChatId;
}

function wsTargetsActiveStream(msg) {
  if (!state.activeStream) return false;
  const cid = msg.chat_id ?? state.activeStream.chatId;
  if (state.activeStream.chatId != null && cid != null && cid !== state.activeStream.chatId) return false;
  if (cid != null) bindStreamChatId(cid);
  return activeStreamVisible();
}

const STAGE_TEXT = {
  uploading: "Uploading",
  extracting: "Reading pages",
  chunking: "Chunking text",
  embedding: "Indexing for search",
  ready: "Ready",
  failed: "Failed",
};

function stageText(doc) {
  let label = STAGE_TEXT[doc.stage] || doc.stage;
  if (doc.stage === "extracting" && doc.total_pages) {
    label += ` (${doc.processed_pages}/${doc.total_pages})`;
  }
  return label;
}

function stopPolling() {
  if (state.pollTimer) {
    clearInterval(state.pollTimer);
    state.pollTimer = null;
  }
}

function renderDoc() {
  const doc = state.doc;
  els.docArea.innerHTML = "";
  if (!doc) {
    syncDocMetaLabel();
    syncComposerDocChip();
    return;
  }
  if (doc.status === "ready") {
    if (EDITORIAL) {
      els.docArea.innerHTML =
        `<span class="material-symbols-outlined text-[16px] text-primary" aria-hidden="true">description</span>` +
        `<span class="font-mono text-mono-label text-muted lowercase">${escapeHtml((doc.filename || "document.pdf").toLowerCase())}</span>` +
        `<button type="button" class="doc-remove" aria-label="Remove PDF">×</button>`;
      els.docArea.querySelector(".doc-remove").onclick = removeDoc;
      syncDocMetaLabel();
      syncComposerDocChip();
      return;
    }
    const chip = document.createElement("div");
    chip.className = "doc-chip";
    const pages = doc.page_count ? ` · ${doc.page_count} page${doc.page_count === 1 ? "" : "s"}` : "";
    const chunks = doc.chunk_count ? ` · ${doc.chunk_count} chunk${doc.chunk_count === 1 ? "" : "s"}` : "";
    chip.innerHTML = `<span>PDF: ${escapeHtml(doc.filename)}${pages}${chunks}</span>`;
    const remove = document.createElement("button");
    remove.type = "button";
    remove.setAttribute("aria-label", "Remove PDF");
    remove.textContent = "×";
    remove.onclick = removeDoc;
    chip.appendChild(remove);
    els.docArea.appendChild(chip);
    syncDocMetaLabel();
    syncComposerDocChip();
    return;
  }
  if (doc.status === "failed") {
    const err = document.createElement("div");
    err.className = "doc-error";
    err.innerHTML = `<span>PDF failed: ${escapeHtml(doc.error || "could not process")}</span>`;
    const retry = document.createElement("button");
    retry.type = "button";
    retry.textContent = "Try again";
    retry.onclick = () => els.fileInput.click();
    err.appendChild(retry);
    els.docArea.appendChild(err);
    syncDocMetaLabel();
    syncComposerDocChip();
    return;
  }
  const wrap = document.createElement("div");
  wrap.className = "doc-progress";
  wrap.innerHTML =
    `<span class="doc-name">${escapeHtml(doc.filename)}</span>` +
    `<span class="doc-stage">${escapeHtml(stageText(doc))}</span>` +
    `<div class="doc-bar"><div class="doc-fill" style="width:${doc.progress}%"></div></div>` +
    `<span class="doc-pct">${doc.progress}%</span>`;
  els.docArea.appendChild(wrap);
  syncDocMetaLabel();
  syncComposerDocChip();
}

async function loadDoc(chatId) {
  stopPolling();
  state.doc = null;
  renderDoc();
  if (!chatId) return;
  try {
    const docs = await api(`/api/chats/${chatId}/documents`);
    if (!docs.length) return;
    state.doc = docs[0];
    renderDoc();
    if (state.doc.status === "processing") pollDoc(chatId, state.doc.id);
  } catch (e) {
    console.warn("Doc load failed:", e);
  }
}

function pollDoc(chatId, docId) {
  stopPolling();
  state.pollTimer = setInterval(async () => {
    try {
      const doc = await api(`/api/chats/${chatId}/documents/${docId}`);
      if (state.chatId !== chatId) return;
      state.doc = doc;
      renderDoc();
      if (doc.status !== "processing") stopPolling();
    } catch (e) {
      console.warn("Doc poll failed:", e);
    }
  }, 600);
}

async function uploadDoc(file) {
  if (!file) return;
  if (!/\.pdf$/i.test(file.name)) {
    notifyUser("Only PDF files are accepted.", { title: "Upload" });
    return;
  }
  els.chatMsg.textContent = "";
  try {
    if (!state.chatId) {
      const body = {};
      const persona = state.preferredPersona || state.chatPersona;
      if (persona) body.persona = persona;
      const chat = await api("/api/chats", { method: "POST", body: JSON.stringify(body) });
      state.chatId = chat.id;
      if (chat.persona && VALID_PERSONAS.has(chat.persona)) state.chatPersona = chat.persona;
      syncPersonaUi();
      syncChatHeader(chat.title);
      await refreshList();
      updateVoiceLink();
    }
    const form = new FormData();
    form.append("file", file, file.name);
    const uploadUrl = `/api/chats/${state.chatId}/documents`;
    if (EDITORIAL) {
      setComposerUploadProgress(0);
      state.doc = await postFormUpload(uploadUrl, form, setComposerUploadProgress);
      setComposerUploadProgress(100);
      window.setTimeout(() => setComposerUploadProgress(-1), 350);
    } else {
      const resp = await fetch(uploadUrl, { method: "POST", credentials: "same-origin", body: form });
      if (!resp.ok) {
        const body = await resp.json().catch(() => ({}));
        throw new Error(body.detail || `Upload failed (${resp.status})`);
      }
      state.doc = await resp.json();
    }
    renderDoc();
    if (state.doc.status === "processing") pollDoc(state.chatId, state.doc.id);
  } catch (e) {
    setComposerUploadProgress(-1);
    notifyUser(e.message, { title: "Upload failed" });
  } finally {
    els.fileInput.value = "";
  }
}

async function removeDoc() {
  if (!state.doc || !state.chatId) return;
  stopPolling();
  try {
    await api(`/api/chats/${state.chatId}/documents/${state.doc.id}`, { method: "DELETE" });
  } catch (e) {
    notifyUser(e.message, { title: "Could not remove PDF" });
    return;
  }
  state.doc = null;
  renderDoc();
}

async function refreshList() {
  let chats;
  try {
    chats = await api("/api/chats");
  } catch (e) {
    notifyUser(e.message, { title: "Could not load chats" });
    return;
  }
  els.chatList.innerHTML = "";
  for (const c of chats) {
    const li = document.createElement("li");
    if (c.id === state.chatId) li.classList.add("active");
    const open = document.createElement("button");
    open.type = "button";
    open.className = "chat-item-btn";
    open.innerHTML = EDITORIAL
      ? `<span class="chat-item-title">${escapeHtml(c.title || "New chat")}</span>`
      : `${ICON_CHAT}<span class="chat-item-title">${escapeHtml(c.title || "New chat")}</span>`;
    open.onclick = () => openChat(c.id);
    const del = document.createElement("button");
    del.type = "button";
    del.className = "chat-del";
    del.setAttribute("aria-label", "Delete chat");
    del.innerHTML = EDITORIAL
      ? '<span class="material-symbols-outlined" aria-hidden="true">delete</span>'
      : ICON_TRASH;
    del.onclick = async (ev) => {
      ev.stopPropagation();
      await api(`/api/chats/${c.id}`, { method: "DELETE" });
      if (state.chatId === c.id) newChat();
      else refreshList();
    };
    if (EDITORIAL) {
      const row = document.createElement("div");
      row.className = "chat-item-row";
      row.append(open, del);
      li.appendChild(row);
    } else {
      li.append(open, del);
    }
    els.chatList.appendChild(li);
  }
}

function syncAgentChromeHeight() {
  const chrome = document.querySelector(".agent-chrome");
  if (!chrome) return;
  const h = Math.ceil(chrome.getBoundingClientRect().height);
  if (h > 0) document.documentElement.style.setProperty("--agent-chrome-h", `${h}px`);
}

function closeMobileSidebar() {
  setMobileSidebarOpen(false);
}

function setMobileSidebarOpen(open) {
  if (!els.side) return;
  const mobile = window.matchMedia("(max-width: 1023px)").matches;
  if (!mobile) open = false;
  els.side.classList.toggle("is-open", open);
  if (els.sidebarBackdrop) {
    els.sidebarBackdrop.hidden = !open;
    els.sidebarBackdrop.classList.toggle("is-open", open);
    els.sidebarBackdrop.setAttribute("aria-hidden", open ? "false" : "true");
  }
  document.body.classList.toggle("agent-sidebar-open", open);
}

async function openChat(id) {
  detachActiveStream();
  stopPolling();
  state.chatId = id;
  closeMobileSidebar();
  let detail;
  try {
    detail = await api(`/api/chats/${id}`);
  } catch (e) {
    notifyUser(e.message, { title: "Could not open chat" });
    return;
  }
  if (state.chatId !== id) return;
  if (detail.persona && VALID_PERSONAS.has(detail.persona)) state.chatPersona = detail.persona;
  syncPersonaUi();
  syncChatHeader(detail.title);
  els.messages.innerHTML = "";
  state.bulkLoadingMessages = true;
  state.stickToBottom = true;
  for (const m of detail.messages) {
    const meta = { created_at: m.created_at };
    if (m.role === "assistant") meta.persona = personaForMessage(m);
    addBubble(m.role, m.content, m.model, meta);
  }
  state.bulkLoadingMessages = false;
  scheduleScrollChatToBottom({ behavior: "auto" });
  updateEmptyHint();
  refreshList();
  loadDoc(id);
  updateVoiceLink();
  try {
    const u = new URL(window.location.href);
    u.searchParams.set("chat_id", id);
    window.history.replaceState({}, "", u);
  } catch { /* ignore */ }
}

function newChat() {
  detachActiveStream();
  stopPolling();
  closeMobileSidebar();
  state.chatId = null;
  state.doc = null;
  state.chatPersona = state.preferredPersona || "general";
  syncPersonaUi();
  syncChatHeader("New conversation");
  renderDoc();
  els.messages.innerHTML = "";
  els.chatMsg.textContent = "";
  refreshList();
  updateEmptyHint();
  updateVoiceLink();
  try {
    const u = new URL(window.location.href);
    u.searchParams.delete("chat_id");
    window.history.replaceState({}, "", u.pathname + u.search);
  } catch { /* ignore */ }
}

function pageLabel(pages) {
  const nums = [...new Set(pages)].map(Number).filter((n) => !Number.isNaN(n)).sort((a, b) => a - b);
  if (!nums.length) return "";
  return nums.length === 1 ? `p.${nums[0]}` : `p.${nums[0]}-${nums[nums.length - 1]}`;
}

function connectWs() {
  if (state.ws) state.ws.close();
  const proto = location.protocol === "https:" ? "wss" : "ws";
  const ws = new WebSocket(`${proto}://${location.host}/ws/chat`);
  state.ws = ws;
  ws.onmessage = (ev) => {
    let msg;
    try {
      msg = JSON.parse(ev.data);
    } catch {
      setBusy(false);
      state.activeStream = null;
      notifyUser("Received an invalid response from the server.", { title: "Connection problem" });
      return;
    }
    if (msg.type === "typing") {
      if (!state.activeStream) return;
      if (msg.chat_id != null && state.activeStream.chatId != null && msg.chat_id !== state.activeStream.chatId) {
        return;
      }
      if (!wsTargetsActiveStream(msg)) return;
      if (msg.chat_id && state.chatId == null && state.activeStream.chatId == null) {
        state.chatId = msg.chat_id;
        state.activeStream.chatId = msg.chat_id;
        refreshList();
        updateVoiceLink();
      } else if (msg.chat_id) {
        refreshList();
      }
      clearSpeechQueue();
      state.ttsOrder = 0;
      state.streamEl = addBubble("assistant", "", null, {
        created_at: msgTimeNow(),
        persona: state.chatPersona,
      });
      state.streamEl._md = "";
      setBusy(true);
      scheduleScrollChatToBottom({ behavior: "auto" });
    } else if (msg.type === "token") {
      if (!wsTargetsActiveStream(msg)) return;
      if (!state.streamEl || !state.streamEl._body) return;
      state.streamEl._md += msg.text;
      state.streamEl._body.innerHTML = renderMarkdown(state.streamEl._md);
      if (state.stickToBottom) scheduleScrollChatToBottom({ behavior: "auto" });
    } else if (msg.type === "sentence") {
      if (!wsTargetsActiveStream(msg)) return;
      enqueueSentence(msg);
    } else if (msg.type === "done") {
      const doneChat = msg.chat_id ?? state.activeStream?.chatId;
      if (!state.activeStream || (doneChat != null && state.activeStream.chatId != null && doneChat !== state.activeStream.chatId)) {
        if (msg.chat_id) refreshList();
        return;
      }
      if (!activeStreamVisible()) {
        if (state.streamEl) {
          state.streamEl.remove();
          state.streamEl = null;
        }
        state.activeStream = null;
        setBusy(false);
        refreshList();
        return;
      }
      if (state.streamEl) {
        if (msg.citations && msg.citations.length) {
          const labels = [...new Set(msg.citations.map((c) => pageLabel(c.pages)).filter(Boolean))];
          if (labels.length) state.streamEl._md += `\n\n*Sources: ${labels.join(", ")}*`;
          state.streamEl._body.innerHTML = renderMarkdown(state.streamEl._md);
        }
        if (msg.model) {
          setMessageMeta(state.streamEl, msg.model, msg.route === "rag" ? " · from document" : "");
        }
        refreshList();
        scheduleScrollChatToBottom({ behavior: "auto" });
        state.streamEl = null;
      }
      state.activeStream = null;
      setBusy(false);
    } else if (msg.type === "stopped") {
      if (!state.activeStream || (msg.chat_id != null && state.activeStream.chatId != null && msg.chat_id !== state.activeStream.chatId)) {
        return;
      }
      clearSpeechQueue();
      if (state.streamEl && !state.streamEl._md) state.streamEl.remove();
      state.streamEl = null;
      state.activeStream = null;
      setBusy(false);
    } else if (msg.type === "error") {
      if (state.activeStream && msg.chat_id != null && state.activeStream.chatId != null && msg.chat_id !== state.activeStream.chatId) {
        return;
      }
      clearSpeechQueue();
      if (state.streamEl && !state.streamEl._md) {
        state.streamEl.remove();
        state.streamEl = null;
      }
      state.activeStream = null;
      setBusy(false);
      if (activeStreamVisible() || !msg.chat_id) {
        const copy = wsErrorCopy(msg);
        notifyUser(copy.body, { title: copy.title });
      }
    }
  };
  ws.onclose = (ev) => {
    const hadStream = !!state.activeStream;
    detachActiveStream();
    if (hadStream && ev.code !== 1000) {
      notifyUser("The chat connection closed unexpectedly. Try sending your message again.", {
        title: "Connection lost",
      });
    }
  };
}

function sendMessage(text) {
  if (!state.ws || state.ws.readyState !== WebSocket.OPEN) connectWs();
  state.activeStream = { chatId: state.chatId ?? null };
  state.stickToBottom = true;
  addBubble("user", text, null, { created_at: msgTimeNow(), scrollBehavior: "auto" });
  scheduleScrollChatToBottom({ behavior: "auto" });
  els.chatMsg.textContent = "";
  setBusy(true);
  const payload = { type: "message", text };
  if (state.chatId) payload.chat_id = state.chatId;
  const ws = state.ws;
  const sendPayload = () => {
    try {
      ws.send(JSON.stringify(payload));
    } catch {
      setBusy(false);
      state.activeStream = null;
      notifyUser("Could not send your message. Check the connection and try again.", {
        title: "Send failed",
      });
    }
  };
  if (ws.readyState === WebSocket.OPEN) {
    sendPayload();
  } else {
    const onFail = () => {
      if (state.activeStream) {
        setBusy(false);
        state.activeStream = null;
        notifyUser("Could not reach the chat server. Is Vocari running?", { title: "Connection failed" });
      }
    };
    ws.addEventListener("open", sendPayload, { once: true });
    ws.addEventListener("error", onFail, { once: true });
    ws.addEventListener("close", (ev) => {
      if (ev.code !== 1000) onFail();
    }, { once: true });
  }
}

function redirectToLogin() {
  if (state.ws) {
    state.ws.close();
    state.ws = null;
  }
  stopPolling();
  window.location.href = loginAppHref("/login");
}

async function showApp(user) {
  els.layout.hidden = false;
  syncAgentChromeHeight();
  requestAnimationFrame(syncAgentChromeHeight);
  els.userLine.textContent = user.email || "";
  els.logoutBtn.hidden = false;
  const navUser = document.getElementById("siteNavUserLine");
  if (navUser) navUser.textContent = user.email || "";
  const navLogout = document.getElementById("siteNavLogout");
  if (navLogout) navLogout.hidden = false;
  if (els.speakerBtn) els.speakerBtn.hidden = false;
  if (EDITORIAL) {
    initEditorialUser(user);
    bindEditorialUi();
    await loadPersonaCatalog();
  }
  loadSpeakerPref();
  connectWs();
  await refreshList();
  state.preferredPersona = readPreferredPersona();
  const q = new URLSearchParams(window.location.search).get("chat_id");
  if (q) {
    try {
      await openChat(q);
    } catch {
      newChat();
    }
  } else if (state.preferredPersona) {
    try {
      const chat = await api("/api/chats", {
        method: "POST",
        body: JSON.stringify({ persona: state.preferredPersona, title: "New chat" }),
      });
      state.chatId = chat.id;
      if (chat.persona && VALID_PERSONAS.has(chat.persona)) state.chatPersona = chat.persona;
      syncPersonaUi();
      syncChatHeader(chat.title);
      await refreshList();
      updateEmptyHint();
      updateVoiceLink();
    } catch (e) {
      notifyUser(e.message || "Could not start chat", { title: "New chat" });
      newChat();
    }
  } else {
    newChat();
  }
  updateVoiceLink();
}

async function boot() {
  try {
    const cfg = await fetch("/api/config").then((r) => r.json());
    state.loginAppUrl = cfg.loginAppUrl || "";
  } catch {
    state.loginAppUrl = "";
  }
  try {
    const me = await api("/api/auth/me");
    await showApp(me.user);
  } catch {
    redirectToLogin();
  }
}

els.logoutBtn.addEventListener("click", async () => {
  await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" }).catch(() => {});
  window.location.href = loginAppHref("/login");
});

els.newChatBtn.addEventListener("click", newChat);
els.attachBtn.addEventListener("click", () => els.fileInput.click());
els.fileInput.addEventListener("change", () => uploadDoc(els.fileInput.files[0]));

els.composer.addEventListener("submit", (e) => {
  e.preventDefault();
  const text = els.box.value.trim();
  if (!text || state.streaming) return;
  els.box.value = "";
  sendMessage(text);
});

els.box.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    els.composer.requestSubmit();
  }
});

els.stopBtn.addEventListener("click", () => {
  clearSpeechQueue();
  if (state.ws && state.ws.readyState === WebSocket.OPEN) state.ws.send(JSON.stringify({ type: "stop" }));
});

if (els.sidebarOpenBtn) {
  els.sidebarOpenBtn.addEventListener("click", () => setMobileSidebarOpen(true));
}
if (els.sidebarCloseBtn) {
  els.sidebarCloseBtn.addEventListener("click", () => setMobileSidebarOpen(false));
}
if (els.sidebarBackdrop) {
  els.sidebarBackdrop.addEventListener("click", () => setMobileSidebarOpen(false));
}
window.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    if (userToastBackdrop) {
      dismissUserToast();
      return;
    }
    const siteDrawer = document.getElementById("siteNavDrawer");
    if (siteDrawer && !siteDrawer.hidden) return;
    setMobileSidebarOpen(false);
  }
});
window.addEventListener("resize", () => {
  syncAgentChromeHeight();
  if (window.matchMedia("(min-width: 1024px)").matches) setMobileSidebarOpen(false);
});
if (typeof ResizeObserver !== "undefined") {
  const chromeEl = document.querySelector(".agent-chrome");
  if (chromeEl) {
    new ResizeObserver(() => syncAgentChromeHeight()).observe(chromeEl);
  }
}

if (els.speakerBtn) {
  els.speakerBtn.addEventListener("click", () => {
    state.speakerOn = !state.speakerOn;
    try {
      sessionStorage.setItem(SPEAKER_KEY, state.speakerOn ? "1" : "0");
    } catch { /* ignore */ }
    syncSpeakerUi();
    if (!state.speakerOn) clearSpeechQueue();
  });
}

boot();