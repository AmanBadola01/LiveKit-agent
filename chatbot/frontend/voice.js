/* Vocari voice: token -> LiveKit -> dispatch; transcripts via data channel + optional chat_id handoff. */
"use strict";

const ICON_AGENT_WAVE =
  '<svg class="tx-wave" viewBox="0 0 24 12" fill="none" aria-hidden="true"><path d="M2 6 Q4 2 6 6 T10 6 T14 6 T18 6 T22 6" stroke="#f2c14e" stroke-width="1.5"/></svg>';

const els = {
  userLine: document.getElementById("userLine"),
  logoutBtn: document.getElementById("logoutBtn"),
  voiceLoginLink: document.getElementById("voiceLoginLink"),
  chatModeLink: document.getElementById("chatModeLink"),
  voicePanel: document.getElementById("voicePanel"),
  voiceLogin: document.getElementById("voiceLogin"),
  voiceChatLine: document.getElementById("voiceChatLine"),
  voiceStatus: document.getElementById("voiceStatus"),
  connBadge: document.getElementById("connBadge"),
  connLabel: document.getElementById("connLabel"),
  wave: document.getElementById("wave"),
  startBtn: document.getElementById("startBtn"),
  endBtn: document.getElementById("endBtn"),
  muteBtn: document.getElementById("muteBtn"),
  speakerBtn: document.getElementById("speakerBtn"),
  transcriptToggle: document.getElementById("transcriptToggle"),
  transcriptWrap: document.getElementById("transcriptWrap"),
  listenHint: document.getElementById("listenHint"),
  speakHint: document.getElementById("speakHint"),
  speakingOrb: document.getElementById("speakingOrb"),
  callTimer: document.getElementById("callTimer"),
  voiceLog: document.getElementById("voiceLog"),
  voiceMsg: document.getElementById("voiceMsg"),
};

const state = {
  room: null,
  levels: new Array(24).fill(0),
  levelTimer: null,
  clockTimer: null,
  startedAt: 0,
  loginAppUrl: "",
  chatId: "",
  micMuted: false,
  speakerOn: true,
  inCall: false,
  remoteAudio: [],
  orbMode: "listening",
  agentSpeakTimer: null,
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

function setConnState(mode, label) {
  if (els.connBadge) els.connBadge.dataset.state = mode;
  if (els.connLabel && label) els.connLabel.textContent = label;
}

function setStatus(text) {
  if (els.voiceStatus) els.voiceStatus.textContent = text;
}

function elapsedStamp() {
  if (!state.startedAt) return "00:00";
  const s = Math.floor((Date.now() - state.startedAt) / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

function formatHistoryTime(iso) {
  try {
    const d = new Date(iso);
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  } catch {
    return "—";
  }
}

function setOrbState(mode) {
  const allowed = ["listening", "thinking", "searching", "speaking", "done"];
  const next = allowed.includes(mode) ? mode : "listening";
  state.orbMode = next;
  if (els.speakingOrb) els.speakingOrb.setAttribute("state", next);
}

function setOrbLevel(n) {
  if (!els.speakingOrb) return;
  const level = Math.max(0.08, Math.min(1, Number(n) || 0.35));
  els.speakingOrb.setAttribute("level", level.toFixed(3));
}

function hideOrbCaptions() {
  const el = els.speakingOrb;
  if (!el?.shadowRoot) return;
  const cap = el.shadowRoot.querySelector(".cap");
  if (cap) cap.style.display = "none";
}

function bumpAgentSpeaking(ms) {
  if (state.agentSpeakTimer) clearTimeout(state.agentSpeakTimer);
  setOrbState("speaking");
  const hold = Number.isFinite(ms) ? ms : 2800;
  state.agentSpeakTimer = setTimeout(() => {
    if (state.inCall && state.orbMode === "speaking") setOrbState("listening");
    state.agentSpeakTimer = null;
  }, hold);
}

function setVizHints(who) {
  const listen = who === "user";
  const speak = who === "agent";
  els.listenHint.classList.toggle("active", listen);
  els.listenHint.classList.toggle("muted", !listen && state.inCall);
  els.speakHint.classList.toggle("active", speak);
  els.speakHint.classList.toggle("muted", !speak && state.inCall);
  if (!state.inCall) {
    els.listenHint.classList.remove("active", "muted");
    els.speakHint.classList.remove("active", "muted");
    setOrbState("listening");
    setOrbLevel(0.35);
  } else if (speak) {
    bumpAgentSpeaking();
  } else if (listen) {
    if (state.agentSpeakTimer) clearTimeout(state.agentSpeakTimer);
    setOrbState("listening");
  }
}

function addTranscript(role, text, timeLabel, isHistory) {
  const normalized = role === "assistant" || role === "agent" ? "assistant" : "user";
  const stamp = timeLabel || (isHistory ? "—" : elapsedStamp());
  const card = document.createElement("article");
  card.className = `tx-card ${normalized}`;

  const head = document.createElement("div");
  head.className = "tx-head";
  const who = document.createElement("span");
  who.className = `tx-who ${normalized === "user" ? "user" : "agent"}`;
  who.textContent =
    normalized === "user" ? `User • ${stamp}` : `Vocari Agent • ${stamp}`;
  head.appendChild(who);
  if (normalized === "assistant") head.insertAdjacentHTML("beforeend", ICON_AGENT_WAVE);

  const body = document.createElement("p");
  body.className = "tx-body";
  body.textContent = text;

  card.append(head, body);
  els.voiceLog.appendChild(card);
  card.scrollIntoView({ block: "end", behavior: "smooth" });
  if (!isHistory) setVizHints(normalized === "user" ? "user" : "agent");
}

function addLog(role, text) {
  let content = text;
  if (role === "user" && /^Heard:\s*/i.test(text)) content = text.replace(/^Heard:\s*/i, "");
  addTranscript(role, content, null, false);
}

function drawWave() {
  if (!els.wave) return;
  const ctx = els.wave.getContext("2d");
  const W = els.wave.width;
  const H = els.wave.height;
  ctx.clearRect(0, 0, W, H);
  const n = state.levels.length;
  const bw = W / n;
  for (let i = 0; i < n; i++) {
    const h = Math.max(2, state.levels[i] * H);
    const grad = ctx.createLinearGradient(0, H - h, 0, H);
    grad.addColorStop(0, "#ffd35c");
    grad.addColorStop(1, "#5b8cff");
    ctx.fillStyle = grad;
    ctx.fillRect(i * bw + 1, H - h, bw - 2, h);
  }
}

function startMeters() {
  stopMeters();
  state.levelTimer = setInterval(() => {
    let level = 0;
    try {
      level = (state.room && state.room.localParticipant.audioLevel) || 0;
    } catch {
      level = 0;
    }
    const mic = Math.min(1, level);
    state.levels.push(mic);
    state.levels.shift();
    drawWave();
    if (state.inCall && state.orbMode === "listening") {
      setOrbLevel(0.15 + mic * 0.85);
    }
  }, 100);
  state.clockTimer = setInterval(() => {
    if (els.callTimer) els.callTimer.textContent = elapsedStamp();
  }, 1000);
}

function stopMeters() {
  if (state.levelTimer) clearInterval(state.levelTimer);
  if (state.clockTimer) clearInterval(state.clockTimer);
  state.levelTimer = null;
  state.clockTimer = null;
}

function setInCallUi(active) {
  state.inCall = active;
  els.startBtn.hidden = active;
  els.endBtn.hidden = !active;
  els.muteBtn.disabled = !active;
  els.speakerBtn.disabled = !active;
  if (!active) {
    els.callTimer.textContent = "00:00";
    setConnState("idle", "Ready");
    setVizHints(null);
  }
}

function voiceTokenBody() {
  return state.chatId ? JSON.stringify({ chat_id: state.chatId }) : undefined;
}

function dispatchBody(room) {
  const payload = { room };
  if (state.chatId) payload.chat_id = state.chatId;
  return JSON.stringify(payload);
}

async function loadChatHistory() {
  if (!state.chatId) return;
  try {
    const detail = await api(`/api/chats/${state.chatId}`);
    for (const m of detail.messages) {
      const t = m.created_at ? formatHistoryTime(m.created_at) : "—";
      addTranscript(m.role, m.content, t, true);
    }
  } catch (e) {
    console.warn("Chat history load failed:", e);
  }
}

async function startCall() {
  if (typeof LivekitClient === "undefined") {
    els.voiceMsg.textContent = "Voice library failed to load. Check your connection and reload.";
    return;
  }
  els.voiceMsg.textContent = "";
  els.startBtn.disabled = true;
  setConnState("connecting", "Connecting");
  setOrbState("searching");
  setStatus("Getting a room...");
  try {
    const tokenOpts = { method: "POST" };
    const body = voiceTokenBody();
    if (body) tokenOpts.body = body;
    const { url, token, room } = await api("/api/voice/token", tokenOpts);

    const livekit = new LivekitClient.Room({ adaptiveStream: true, dynacast: true });
    state.room = livekit;
    state.remoteAudio = [];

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
        if (msg.type === "heard") addLog("user", msg.text || "");
        else if (msg.type === "reply") addLog("assistant", msg.text || "");
      } catch {
        /* ignore malformed data */
      }
    });
    livekit.on(LivekitClient.RoomEvent.Disconnected, () => endCall("Call ended."));

    setStatus("Connecting...");
    await livekit.connect(url, token);
    await livekit.localParticipant.setMicrophoneEnabled(!state.micMuted);
    setStatus("Vocari is joining...");
    setOrbState("thinking");
    await api("/api/voice/dispatch", { method: "POST", body: dispatchBody(room) });

    state.startedAt = Date.now();
    setConnState("live", "Connected");
    setOrbState("listening");
    setStatus("Live — speak now.");
    setInCallUi(true);
    els.startBtn.disabled = false;
    startMeters();
  } catch (e) {
    els.voiceMsg.textContent = e.message;
    setOrbState("listening");
    setOrbLevel(0.35);
    setStatus("Press Start call and speak.");
    setConnState("idle", "Ready");
    els.startBtn.disabled = false;
    setInCallUi(false);
    if (state.room) {
      state.room.disconnect();
      state.room = null;
    }
  }
}

function endCall(status) {
  stopMeters();
  if (state.agentSpeakTimer) clearTimeout(state.agentSpeakTimer);
  state.agentSpeakTimer = null;
  setOrbState("listening");
  setOrbLevel(0.35);
  if (state.room) {
    state.room.disconnect();
    state.room = null;
  }
  state.remoteAudio = [];
  setInCallUi(false);
  setStatus(status || "Call ended.");
}

async function boot() {
  drawWave();
  if (customElements?.whenDefined) {
  if (customElements.get("speaking-orb")) hideOrbCaptions();
  else customElements.whenDefined("speaking-orb").then(hideOrbCaptions);
  }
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
  if (els.chatModeLink) els.chatModeLink.href = chatPageHref();
  if (els.voiceChatLine) {
    els.voiceChatLine.textContent = state.chatId
      ? "Continuing this chat — voice turns will save to it."
      : "Open a chat in text mode first to link voice turns to that thread.";
  }

  try {
    const me = await api("/api/auth/me");
    els.userLine.textContent = me.user.email || "";
    els.logoutBtn.hidden = false;
    els.voiceLogin.hidden = true;
    els.voicePanel.hidden = false;
    await loadChatHistory();
  } catch {
    els.voicePanel.hidden = true;
    els.voiceLogin.hidden = false;
  }
}

els.logoutBtn.addEventListener("click", async () => {
  await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" }).catch(() => {});
  window.location.href = loginAppHref("/login");
});

els.startBtn.addEventListener("click", startCall);
els.endBtn.addEventListener("click", () => endCall());

els.muteBtn.addEventListener("click", async () => {
  if (!state.room) return;
  state.micMuted = !state.micMuted;
  await state.room.localParticipant.setMicrophoneEnabled(!state.micMuted);
  els.muteBtn.classList.toggle("muted-active", state.micMuted);
});

els.speakerBtn.addEventListener("click", () => {
  state.speakerOn = !state.speakerOn;
  for (const el of state.remoteAudio) el.volume = state.speakerOn ? 1 : 0;
  els.speakerBtn.classList.toggle("muted-active", !state.speakerOn);
});

els.transcriptToggle.addEventListener("click", () => {
  const on = els.transcriptToggle.getAttribute("aria-pressed") !== "true";
  els.transcriptToggle.setAttribute("aria-pressed", on ? "true" : "false");
  els.transcriptWrap.classList.toggle("collapsed", !on);
});

boot();