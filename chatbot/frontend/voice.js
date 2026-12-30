/* Editorial voice UI — LiveKit token/dispatch, transcripts, chat handoff. */
"use strict";

const els = {
  voiceShell: document.getElementById("voiceShell"),
  voiceLogin: document.getElementById("voiceLogin"),
  voiceLoginLink: document.getElementById("voiceLoginLink"),
  backToChatLink: document.getElementById("backToChatLink"),
  voiceChatTitle: document.getElementById("voiceChatTitle"),
  voiceDocBadge: document.getElementById("voiceDocBadge"),
  voiceDocBadgeText: document.getElementById("voiceDocBadgeText"),
  voicePersonaName: document.getElementById("voicePersonaName"),
  callTimer: document.getElementById("callTimer"),
  callStatus: document.getElementById("callStatus"),
  liveCaption: document.getElementById("liveCaption"),
  muteBtn: document.getElementById("muteBtn"),
  muteIcon: document.getElementById("muteIcon"),
  muteLabel: document.getElementById("muteLabel"),
  endCallBtn: document.getElementById("endCallBtn"),
  backToTextBtn: document.getElementById("backToTextBtn"),
  transcriptScroll: document.getElementById("transcriptScroll"),
  jumpLatestBtn: document.getElementById("jumpLatestBtn"),
  voiceMsg: document.getElementById("voiceMsg"),
  voiceStatus: document.getElementById("voiceStatus"),
};

const state = {
  room: null,
  clockTimer: null,
  startedAt: 0,
  loginAppUrl: "",
  chatId: "",
  micMuted: false,
  speakerOn: true,
  inCall: false,
  remoteAudio: [],
  personaName: "General Assistant",
  liveEntry: null,
  agentSpeakTimer: null,
  starting: false,
  syncTranscription: false,
  persistKeys: new Set(),
  assistantUiKeys: new Set(),
};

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

function chatPageHref() {
  return state.chatId ? `/agent.html?chat_id=${encodeURIComponent(state.chatId)}` : "/agent.html";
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

function setCallUiState(mode) {
  if (els.voiceShell) els.voiceShell.dataset.callState = mode;
}

function setStatus(text) {
  if (els.voiceStatus) els.voiceStatus.textContent = text;
}

function setCallStatus(label) {
  if (els.callStatus) els.callStatus.textContent = label;
}

function elapsedStamp() {
  if (!state.startedAt) return "00:00";
  const s = Math.floor((Date.now() - state.startedAt) / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

function formatHistoryTime(iso) {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "—";
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  } catch {
    return "—";
  }
}

function scrollTranscriptToEnd() {
  const box = els.transcriptScroll;
  if (!box) return;
  box.scrollTop = box.scrollHeight;
}

function whoLabel(role) {
  return role === "user" ? "You" : state.personaName;
}

function whoTone(role, isLive) {
  if (isLive) return "text-copper";
  if (role === "assistant") return "text-teal";
  return "text-muted";
}

function finalizeLiveEntry() {
  if (!state.liveEntry) return;
  const entry = state.liveEntry;
  const head = entry.querySelector("[data-tx-head]");
  const cursor = entry.querySelector(".live-cursor");
  if (cursor) cursor.remove();
  entry.classList.remove("is-live");
  entry.classList.add("is-history");
  if (head && head.textContent.includes("· Live")) {
    head.textContent = head.textContent.replace(/\s*·\s*Live\s*$/, "");
  }
  state.liveEntry = null;
}

function setLiveCaption(text) {
  if (!els.liveCaption) return;
  const t = (text || "").trim();
  els.liveCaption.textContent = t ? `"${t}"` : "";
}

function persistKey(role, text) {
  const body = (text || "").trim().toLowerCase();
  return `${role}:${body}`;
}

function markPersisted(role, text) {
  state.persistKeys.add(persistKey(role, text));
}

function alreadyPersisted(role, text) {
  return state.persistKeys.has(persistKey(role, text));
}

function participantIdentity(participantInfo) {
  if (!participantInfo) return "";
  if (typeof participantInfo === "string") return participantInfo;
  return participantInfo.identity || "";
}

function transcriptionRole(room, participantInfo) {
  const id = participantIdentity(participantInfo);
  if (id && id === room.localParticipant.identity) return "user";
  return "assistant";
}

function ensureLiveEntry(role) {
  const normalized = role === "user" ? "user" : "assistant";
  if (state.liveEntry && state.liveEntry.dataset.role === normalized) return;
  finalizeLiveEntry();

  const article = document.createElement("article");
  article.className = "voice-tx-entry is-live flex flex-col gap-xs";
  article.dataset.role = normalized;
  const head = document.createElement("span");
  head.className = `font-mono text-mono-label uppercase ${whoTone(normalized, true)}`;
  head.setAttribute("data-tx-head", "1");
  head.textContent = `${whoLabel(normalized)} · ${elapsedStamp()} · Live`;
  const body = document.createElement("p");
  body.className = "font-sans text-transcript text-ivory";
  const cursor = document.createElement("span");
  cursor.className = "inline-block w-2 h-4 bg-copper align-middle ml-xs live-cursor";
  cursor.setAttribute("aria-hidden", "true");
  body.appendChild(cursor);
  article.append(head, body);
  els.transcriptScroll.appendChild(article);
  state.liveEntry = article;
}

function setLiveEntryText(text, { showCursor = true } = {}) {
  if (!state.liveEntry) return;
  const body = state.liveEntry.querySelector("p");
  if (!body) return;
  const cursor = body.querySelector(".live-cursor");
  body.textContent = text;
  if (showCursor) {
    const c =
      cursor ||
      (() => {
        const el = document.createElement("span");
        el.className = "inline-block w-2 h-4 bg-copper align-middle ml-xs live-cursor";
        el.setAttribute("aria-hidden", "true");
        return el;
      })();
    body.appendChild(c);
  } else if (cursor) {
    cursor.remove();
  }
}

function onSyncedTranscript(role, text, { isFinal = false } = {}) {
  const normalized = role === "user" ? "user" : "assistant";
  const content = (text || "").trim();
  if (!content) return;

  ensureLiveEntry(normalized);
  setLiveEntryText(content, { showCursor: !isFinal });
  setLiveCaption(content);
  scrollTranscriptToEnd();

  if (normalized === "assistant") {
    setCallStatus("Speaking");
    setCallUiState("speaking");
    if (state.agentSpeakTimer) clearTimeout(state.agentSpeakTimer);
  } else {
    setCallStatus(state.micMuted ? "Muted" : "Listening");
    setCallUiState("listening");
  }

  if (isFinal) {
    state.assistantUiKeys.add(persistKey(normalized, content));
    finalizeLiveEntry();
    if (!alreadyPersisted(normalized, content)) {
      markPersisted(normalized, content);
      void persistTurn(normalized, content);
    }
    if (normalized === "assistant") bumpAgentSpeaking();
  }
}

function attachSyncedTranscription(room) {
  if (!room || typeof room.registerTextStreamHandler !== "function") {
    state.syncTranscription = false;
    return;
  }
  state.syncTranscription = true;
  room.registerTextStreamHandler("lk.transcription", async (reader, participantInfo) => {
    let message = "";
    try {
      message = await reader.readAll();
    } catch {
      return;
    }
    const attrs = reader?.info?.attributes || {};
    const isFinal = attrs["lk.transcription_final"] === "true";
    const role = transcriptionRole(room, participantInfo);
    onSyncedTranscript(role, message, { isFinal });
  });
}

function upsertLiveTranscript(role, text, { isHistory = false, timeLabel = null } = {}) {
  const normalized = role === "assistant" || role === "agent" ? "assistant" : "user";
  let content = (text || "").trim();
  if (normalized === "user" && /^Heard:\s*/i.test(content)) {
    content = content.replace(/^Heard:\s*/i, "");
  }
  if (!content) return;

  const stamp = timeLabel || (isHistory ? "—" : elapsedStamp());

  if (isHistory) {
    const article = document.createElement("article");
    article.className = "voice-tx-entry is-history flex flex-col gap-xs pb-lg border-b border-rule";
    const head = document.createElement("span");
    head.className = `font-mono text-mono-label uppercase ${whoTone(normalized, false)}`;
    head.textContent = `${whoLabel(normalized)} · ${stamp}`;
    const body = document.createElement("p");
    body.className = "font-sans text-transcript text-ivory/80";
    body.textContent = content;
    article.append(head, body);
    els.transcriptScroll.appendChild(article);
    return;
  }

  finalizeLiveEntry();

  const article = document.createElement("article");
  article.className = "voice-tx-entry is-live flex flex-col gap-xs";
  article.dataset.role = normalized;
  const head = document.createElement("span");
  head.className = `font-mono text-mono-label uppercase ${whoTone(normalized, true)}`;
  head.setAttribute("data-tx-head", "1");
  head.textContent = `${whoLabel(normalized)} · ${stamp} · Live`;
  const body = document.createElement("p");
  body.className = "font-sans text-transcript text-ivory";
  body.textContent = content;
  const cursor = document.createElement("span");
  cursor.className = "inline-block w-2 h-4 bg-copper align-middle ml-xs live-cursor";
  cursor.setAttribute("aria-hidden", "true");
  body.appendChild(cursor);
  article.append(head, body);
  els.transcriptScroll.appendChild(article);
  state.liveEntry = article;
  setLiveCaption(content);
  scrollTranscriptToEnd();

  if (normalized === "user") {
    setCallStatus(state.micMuted ? "Muted" : "Listening");
    setCallUiState("listening");
  } else {
    bumpAgentSpeaking();
  }
}

function bumpAgentSpeaking(ms) {
  if (state.agentSpeakTimer) clearTimeout(state.agentSpeakTimer);
  setCallStatus("Speaking");
  setCallUiState("speaking");
  const hold = Number.isFinite(ms) ? ms : Math.min(8000, 1200 + (els.liveCaption?.textContent?.length || 0) * 8);
  state.agentSpeakTimer = setTimeout(() => {
    if (state.inCall) {
      setCallStatus(state.micMuted ? "Muted" : "Listening");
      setCallUiState("listening");
    }
    state.agentSpeakTimer = null;
  }, hold);
}

async function persistTurn(role, text) {
  if (!state.chatId) return;
  let content = (text || "").trim();
  if (!content) return;
  const normalized = role === "assistant" || role === "agent" ? "assistant" : "user";
  if (normalized === "user" && /^Heard:\s*/i.test(content)) {
    content = content.replace(/^Heard:\s*/i, "");
  }
  if (alreadyPersisted(normalized, content)) return;
  markPersisted(normalized, content);
  try {
    await api(`/api/chats/${state.chatId}/voice-message`, {
      method: "POST",
      body: JSON.stringify({ role: normalized, content }),
    });
  } catch (e) {
    console.warn("voice-message:", e);
  }
}

function onTranscript(role, text, opts) {
  upsertLiveTranscript(role, text, opts);
  if (!opts?.isHistory) void persistTurn(role, text);
}

function onDataChannelLine(type, text) {
  let content = (text || "").trim();
  if (!content) return;
  if (type === "heard") {
    if (state.syncTranscription) {
      if (!alreadyPersisted("user", content)) void persistTurn("user", content);
      return;
    }
    onTranscript("user", content);
    return;
  }
  if (type === "reply" || type === "reply_live") {
    const key = persistKey("assistant", content);
    if (state.syncTranscription) {
      if (!alreadyPersisted("assistant", content)) void persistTurn("assistant", content);
      if (state.assistantUiKeys.has(key) || (state.liveEntry && state.liveEntry.textContent?.includes(content))) {
        return;
      }
      if (type === "reply_live") {
        onSyncedTranscript("assistant", content, { isFinal: false });
        return;
      }
      return;
    }
    onTranscript("assistant", content);
  }
}

function startClock() {
  stopClock();
  state.clockTimer = setInterval(() => {
    if (els.callTimer) els.callTimer.textContent = elapsedStamp();
  }, 1000);
}

function stopClock() {
  if (state.clockTimer) clearInterval(state.clockTimer);
  state.clockTimer = null;
}

function setInCallUi(active) {
  state.inCall = active;
  if (els.muteBtn) els.muteBtn.disabled = !active;
  if (!active && els.callTimer) els.callTimer.textContent = "00:00";
}

function voiceTokenBody() {
  return state.chatId ? JSON.stringify({ chat_id: state.chatId }) : undefined;
}

function dispatchBody(room) {
  const payload = { room };
  if (state.chatId) payload.chat_id = state.chatId;
  return JSON.stringify(payload);
}

async function loadPersonasMap() {
  try {
    const list = await api("/api/personas");
    return Object.fromEntries(list.map((p) => [p.id, p.name]));
  } catch {
    return {};
  }
}

async function loadHeaderAndHistory() {
  const personaMap = await loadPersonasMap();
  if (!state.chatId) {
    if (els.voiceChatTitle) els.voiceChatTitle.textContent = "Voice call";
    return;
  }
  try {
    const detail = await api(`/api/chats/${state.chatId}`);
    const title = detail.title || "Conversation";
    if (els.voiceChatTitle) els.voiceChatTitle.textContent = title;
    const pid = detail.persona || "general";
    state.personaName = personaMap[pid] || "General Assistant";
    if (els.voicePersonaName) els.voicePersonaName.textContent = state.personaName;

    const docs = await api(`/api/chats/${state.chatId}/documents`).catch(() => []);
    const ready = Array.isArray(docs) ? docs.find((d) => d.status === "ready") : null;
    if (ready && els.voiceDocBadge && els.voiceDocBadgeText) {
      const pages = ready.page_count ? `${ready.page_count} pages` : "ready";
      els.voiceDocBadgeText.textContent = `Document-backed · ${pages}`;
      els.voiceDocBadge.hidden = false;
    } else if (els.voiceDocBadge) {
      els.voiceDocBadge.hidden = true;
    }

    for (const m of detail.messages || []) {
      const t = m.created_at ? formatHistoryTime(m.created_at) : "—";
      onTranscript(m.role, m.content, { isHistory: true, timeLabel: t });
    }
    scrollTranscriptToEnd();
  } catch (e) {
    console.warn("chat load failed:", e);
  }
}

async function startCall() {
  if (state.starting || state.inCall) return;
  if (typeof LivekitClient === "undefined") {
    els.voiceMsg.textContent = "Voice library failed to load. Reload the page.";
    return;
  }
  state.starting = true;
  els.voiceMsg.textContent = "";
  setCallStatus("Connecting");
  setCallUiState("connecting");
  setStatus("Getting a room...");
  if (els.muteBtn) els.muteBtn.disabled = true;

  try {
    const tokenOpts = { method: "POST" };
    const body = voiceTokenBody();
    if (body) tokenOpts.body = body;
    const { url, token, room } = await api("/api/voice/token", tokenOpts);

    const livekit = new LivekitClient.Room({ adaptiveStream: true, dynacast: true });
    state.room = livekit;
    state.remoteAudio = [];
    state.persistKeys = new Set();
    state.assistantUiKeys = new Set();
    attachSyncedTranscription(livekit);

    livekit.on(LivekitClient.RoomEvent.TrackSubscribed, (track) => {
      if (track.kind === LivekitClient.Track.Kind.Audio) {
        const el = track.attach();
        el.style.display = "none";
        el.volume = state.speakerOn ? 1 : 0;
        document.body.appendChild(el);
        state.remoteAudio.push(el);
      }
    });
    livekit.on(LivekitClient.RoomEvent.TrackUnsubscribed, (track) => track.detach());
    livekit.on(LivekitClient.RoomEvent.DataReceived, (payload) => {
      try {
        const msg = JSON.parse(new TextDecoder().decode(payload));
        if (msg.type === "heard") onDataChannelLine("heard", msg.text || "");
        else if (msg.type === "reply" || msg.type === "reply_live") {
          onDataChannelLine(msg.type, msg.text || "");
        }
      } catch {
        /* ignore */
      }
    });
    livekit.on(LivekitClient.RoomEvent.Disconnected, () => endCall({ navigate: false, status: "Call ended." }));

    setStatus("Connecting...");
    await livekit.connect(url, token);
    await livekit.localParticipant.setMicrophoneEnabled(!state.micMuted);
    setStatus("Joining Vocari...");
    setCallStatus("Joining");
    await api("/api/voice/dispatch", { method: "POST", body: dispatchBody(room) });

    state.startedAt = Date.now();
    setInCallUi(true);
    if (els.muteBtn) els.muteBtn.disabled = false;
    setCallStatus(state.micMuted ? "Muted" : "Listening");
    setCallUiState("listening");
    setStatus("Live — speak now.");
    startClock();
  } catch (e) {
    els.voiceMsg.textContent = e.message;
    setCallStatus("Unavailable");
    setCallUiState("idle");
    setStatus("Could not start call.");
    setInCallUi(false);
    if (state.room) {
      state.room.disconnect();
      state.room = null;
    }
  } finally {
    state.starting = false;
  }
}

function endCall({ navigate = false, status } = {}) {
  stopClock();
  if (state.agentSpeakTimer) clearTimeout(state.agentSpeakTimer);
  state.agentSpeakTimer = null;
  finalizeLiveEntry();
  if (state.room) {
    state.room.disconnect();
    state.room = null;
  }
  state.remoteAudio = [];
  setInCallUi(false);
  setCallUiState("idle");
  setCallStatus("Ended");
  setLiveCaption("");
  setStatus(status || "Call ended.");
  if (navigate) window.location.href = chatPageHref();
}

async function boot() {
  try {
    const cfg = await fetch("/api/config").then((r) => r.json());
    state.loginAppUrl = cfg.loginAppUrl || "";
  } catch {
    state.loginAppUrl = "";
  }
  if (els.voiceLoginLink) els.voiceLoginLink.href = loginAppHref("/login");

  try {
    state.chatId = new URLSearchParams(window.location.search).get("chat_id") || "";
  } catch {
    state.chatId = "";
  }
  const back = chatPageHref();
  if (els.backToChatLink) els.backToChatLink.href = back;

  try {
    await api("/api/auth/me");
    els.voiceLogin.hidden = true;
    els.voiceShell.hidden = false;
    await loadHeaderAndHistory();
    await startCall();
  } catch {
    els.voiceShell.hidden = true;
    els.voiceLogin.hidden = false;
  }
}

function leaveToChat() {
  endCall({ navigate: true });
}

els.muteBtn?.addEventListener("click", async () => {
  if (!state.room) return;
  state.micMuted = !state.micMuted;
  await state.room.localParticipant.setMicrophoneEnabled(!state.micMuted);
  els.muteBtn.setAttribute("aria-pressed", String(state.micMuted));
  if (els.muteIcon) els.muteIcon.textContent = state.micMuted ? "mic_off" : "mic";
  if (els.muteLabel) els.muteLabel.textContent = state.micMuted ? "Unmute" : "Mute";
  if (state.inCall) {
    setCallStatus(state.micMuted ? "Muted" : "Listening");
    setCallUiState(state.micMuted ? "idle" : "listening");
  }
});

els.endCallBtn?.addEventListener("click", () => endCall({ navigate: true }));
els.backToTextBtn?.addEventListener("click", leaveToChat);
els.backToChatLink?.addEventListener("click", (e) => {
  if (!state.inCall) return;
  e.preventDefault();
  leaveToChat();
});

els.jumpLatestBtn?.addEventListener("click", () => {
  const target = state.liveEntry || els.transcriptScroll?.lastElementChild;
  target?.scrollIntoView({ behavior: "smooth", block: "end" });
});

boot();