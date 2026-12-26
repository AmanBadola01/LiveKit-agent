/* Vocari chat client: login -> REST chats/history -> WebSocket streaming. */
"use strict";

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
};

const state = {
  ws: null,
  chatId: null,
  streaming: false,
  streamEl: null,
  loginAppUrl: "",
  doc: null,
  pollTimer: null,
};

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

/* Minimal Markdown: code blocks, inline code, bold, italic, links, lists. */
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

function addBubble(role, text, model) {
  const li = document.createElement("li");
  li.className = role;
  li.innerHTML = renderMarkdown(text);
  if (model) {
    const tag = document.createElement("small");
    tag.className = "model";
    tag.textContent = ` · ${model}`;
    li.appendChild(tag);
  }
  els.messages.appendChild(li);
  li.scrollIntoView({ block: "end" });
  updateEmptyHint();
  return li;
}

function setBusy(streaming) {
  state.streaming = streaming;
  els.typingRow.hidden = !streaming;
  els.stopBtn.hidden = !streaming;
  els.sendBtn.disabled = streaming;
  updateEmptyHint();
}

/* ---------- document attach / progress / chip ---------- */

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
    const pages = doc.page_count ? ` · ${doc.page_count} pages` : "";
    const chunks = doc.chunk_count ? ` · ${doc.chunk_count} chunks` : "";
    chip.innerHTML = `<span>PDF: ${escapeHtml(doc.filename)}${pages}${chunks}</span>`;
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "Remove";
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
    retry.textContent = "Attach another";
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
      const chat = await api("/api/chats", { method: "POST", body: JSON.stringify({}) });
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

/* ---------- chats ---------- */

async function refreshList() {
  const chats = await api("/api/chats");
  els.chatList.innerHTML = "";
  for (const c of chats) {
    const li = document.createElement("li");
    li.dataset.id = c.id;
    if (c.id === state.chatId) li.classList.add("active");
    const open = document.createElement("button");
    open.type = "button";
    open.className = "open";
    open.textContent = c.title || "New chat";
    open.onclick = () => openChat(c.id);
    const del = document.createElement("button");
    del.type = "button";
    del.className = "del";
    del.textContent = "Delete";
    del.onclick = async () => {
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
}

/* ---------- websocket ---------- */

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
      state.streamEl = addBubble("assistant", "");
      state.streamEl._md = "";
      setBusy(true);
    } else if (msg.type === "token") {
      if (!state.streamEl) return;
      state.streamEl._md += msg.text;
      state.streamEl.innerHTML = renderMarkdown(state.streamEl._md);
    } else if (msg.type === "done") {
      if (state.streamEl) {
        if (msg.citations && msg.citations.length) {
          const labels = [...new Set(msg.citations.map((c) => pageLabel(c.pages)).filter(Boolean))];
          if (labels.length) state.streamEl._md += `\n\n*Sources: ${labels.join(", ")}*`;
          state.streamEl.innerHTML = renderMarkdown(state.streamEl._md);
        }
        if (msg.model) {
          const tag = document.createElement("small");
          tag.className = "model";
          tag.textContent = ` · ${msg.model}${msg.route === "rag" ? " · from document" : ""}`;
          state.streamEl.appendChild(tag);
        }
        if (msg.chat_id) {
          state.chatId = msg.chat_id;
          refreshList();
        }
        state.streamEl.scrollIntoView({ block: "end" });
        state.streamEl = null;
      }
      setBusy(false);
    } else if (msg.type === "stopped") {
      if (state.streamEl && !state.streamEl._md) state.streamEl.remove();
      state.streamEl = null;
      setBusy(false);
    } else if (msg.type === "error") {
      if (state.streamEl && !state.streamEl._md) {
        state.streamEl.remove();
        state.streamEl = null;
      }
      setBusy(false);
      els.chatMsg.textContent = msg.message || "Something went wrong";
    }
  };
  ws.onclose = () => {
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

/* ---------- auth (Next.js login app owns sign-in UI) ---------- */

function loginAppPage(path) {
  const suffix = path.startsWith("/") ? path : `/${path}`;
  const base = (state.loginAppUrl || "http://localhost:8080/auth").replace(/\/$/, "");
  if (base.endsWith("/auth")) return `${base}${suffix}`;
  return `${base}/auth${suffix}`;
}

function redirectToLogin() {
  if (state.ws) {
    state.ws.close();
    state.ws = null;
  }
  stopPolling();
  window.location.href = loginAppPage("/login");
}

async function showApp(user) {
  els.layout.hidden = false;
  els.userLine.textContent = user.name ? `${user.name} (${user.email})` : user.email;
  els.logoutBtn.hidden = false;
  connectWs();
  await refreshList();
  newChat();
}

async function boot() {
  try {
    const cfg = await fetch("/api/config").then((r) => r.json());
    state.loginAppUrl = (cfg.loginAppUrl || "").replace(/\/$/, "");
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
  window.location.href = loginAppPage("/login");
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
  if (state.ws && state.ws.readyState === WebSocket.OPEN) state.ws.send(JSON.stringify({ type: "stop" }));
});

boot();
