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
};

const state = {
  ws: null,
  chatId: null,
  streaming: false,
  streamEl: null,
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
};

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
  els.speakerBtn.textContent = state.speakerOn ? "Speaker on" : "Speaker off";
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
        els.chatMsg.textContent = !state.chatId
          ? "Open or create a chat first, then continue in voice."
          : "Wait for the reply to finish before switching to voice.";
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


async function api(path, opts = {}) {
  const resp = await fetch(path, {
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    ...opts,
  });
  if (resp.status === 401) {
    redirectToLogin();
    throw new Error("Signed out");
  }
  if (resp.status === 503) {
    const body = await resp.json().catch(() => ({}));
    throw new Error(body.detail || "Service unavailable");
  }
  if (!resp.ok) {
    const body = await resp.json().catch(() => ({}));
    throw new Error(body.detail || `Request failed (${resp.status})`);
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

function addBubble(role, text, model) {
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
  li._scroll.scrollIntoView({ block: "end", behavior: "smooth" });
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
  if (!doc) return;
  if (doc.status === "ready") {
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
    els.chatMsg.textContent = "Only PDF files are accepted.";
    return;
  }
  els.chatMsg.textContent = "";
  try {
    if (!state.chatId) {
      const body = {};
      if (state.preferredPersona) body.persona = state.preferredPersona;
      const chat = await api("/api/chats", { method: "POST", body: JSON.stringify(body) });
      state.chatId = chat.id;
      await refreshList();
    }
    const form = new FormData();
    form.append("file", file, file.name);
    const resp = await fetch(`/api/chats/${state.chatId}/documents`, {
      method: "POST",
      credentials: "same-origin",
      body: form,
    });
    if (!resp.ok) {
      const body = await resp.json().catch(() => ({}));
      throw new Error(body.detail || `Upload failed (${resp.status})`);
    }
    state.doc = await resp.json();
    renderDoc();
    if (state.doc.status === "processing") pollDoc(state.chatId, state.doc.id);
  } catch (e) {
    els.chatMsg.textContent = e.message;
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
    els.chatMsg.textContent = e.message;
    return;
  }
  state.doc = null;
  renderDoc();
}

async function refreshList() {
  const chats = await api("/api/chats");
  els.chatList.innerHTML = "";
  for (const c of chats) {
    const li = document.createElement("li");
    if (c.id === state.chatId) li.classList.add("active");
    const open = document.createElement("button");
    open.type = "button";
    open.className = "chat-item-btn";
    open.innerHTML = `${ICON_CHAT}<span class="chat-item-title">${escapeHtml(c.title || "New chat")}</span>`;
    open.onclick = () => openChat(c.id);
    const del = document.createElement("button");
    del.type = "button";
    del.className = "chat-del";
    del.setAttribute("aria-label", "Delete chat");
    del.innerHTML = ICON_TRASH;
    del.onclick = async (ev) => {
      ev.stopPropagation();
      await api(`/api/chats/${c.id}`, { method: "DELETE" });
      if (state.chatId === c.id) newChat();
      else refreshList();
    };
    li.append(open, del);
    els.chatList.appendChild(li);
  }
}

async function openChat(id) {
  stopPolling();
  state.chatId = id;
  const detail = await api(`/api/chats/${id}`);
  els.messages.innerHTML = "";
  for (const m of detail.messages) addBubble(m.role, m.content, m.model);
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
  stopPolling();
  state.chatId = null;
  state.doc = null;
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
    const msg = JSON.parse(ev.data);
    if (msg.type === "typing") {
      if (msg.chat_id) {
        state.chatId = msg.chat_id;
        refreshList();
      }
      clearSpeechQueue();
      state.ttsOrder = 0;
      state.streamEl = addBubble("assistant", "");
      state.streamEl._md = "";
      setBusy(true);
    } else if (msg.type === "token") {
      if (!state.streamEl || !state.streamEl._body) return;
      state.streamEl._md += msg.text;
      state.streamEl._body.innerHTML = renderMarkdown(state.streamEl._md);
    } else if (msg.type === "sentence") {
      enqueueSentence(msg);
    } else if (msg.type === "done") {
      if (state.streamEl) {
        if (msg.citations && msg.citations.length) {
          const labels = [...new Set(msg.citations.map((c) => pageLabel(c.pages)).filter(Boolean))];
          if (labels.length) state.streamEl._md += `\n\n*Sources: ${labels.join(", ")}*`;
          state.streamEl._body.innerHTML = renderMarkdown(state.streamEl._md);
        }
        if (msg.model) {
          setMessageMeta(state.streamEl, msg.model, msg.route === "rag" ? " · from document" : "");
        }
        if (msg.chat_id) {
          state.chatId = msg.chat_id;
          refreshList();
        }
        state.streamEl._scroll?.scrollIntoView({ block: "end" });
        state.streamEl = null;
      }
      setBusy(false);
    } else if (msg.type === "stopped") {
      clearSpeechQueue();
      if (state.streamEl && !state.streamEl._md) state.streamEl.remove();
      state.streamEl = null;
      setBusy(false);
    } else if (msg.type === "error") {
      clearSpeechQueue();
      if (state.streamEl && !state.streamEl._md) {
        state.streamEl.remove();
        state.streamEl = null;
      }
      setBusy(false);
      els.chatMsg.textContent = msg.message || "Something went wrong";
    }
  };
  ws.onclose = () => {
    clearSpeechQueue();
    if (state.streamEl && !state.streamEl._md) {
      state.streamEl.remove();
      state.streamEl = null;
    }
    setBusy(false);
  };
}

function sendMessage(text) {
  if (!state.ws || state.ws.readyState !== WebSocket.OPEN) connectWs();
  addBubble("user", text);
  els.chatMsg.textContent = "";
  setBusy(true);
  const payload = { type: "message", text };
  if (state.chatId) payload.chat_id = state.chatId;
  const ws = state.ws;
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  } else {
    ws.addEventListener("open", () => ws.send(JSON.stringify(payload)), { once: true });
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
  els.userLine.textContent = user.email || "";
  els.logoutBtn.hidden = false;
  if (els.speakerBtn) els.speakerBtn.hidden = false;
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
      await refreshList();
      updateEmptyHint();
      updateVoiceLink();
    } catch (e) {
      els.chatMsg.textContent = e.message || "Could not start chat";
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