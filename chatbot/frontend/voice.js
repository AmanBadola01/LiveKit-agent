/* Vocari voice client: token -> LiveKit room -> dispatch agent -> talk.
   Same-origin cookie auth, same api() shape as app.js. */
"use strict";

const els = {
  userLine: document.getElementById("userLine"),
  logoutBtn: document.getElementById("logoutBtn"),
  voiceLoginLink: document.getElementById("voiceLoginLink"),
  voicePanel: document.getElementById("voicePanel"),
  voiceLogin: document.getElementById("voiceLogin"),
  voiceStatus: document.getElementById("voiceStatus"),
  wave: document.getElementById("wave"),
  startBtn: document.getElementById("startBtn"),
  endBtn: document.getElementById("endBtn"),
  callTimer: document.getElementById("callTimer"),
  voiceLog: document.getElementById("voiceLog"),
  voiceMsg: document.getElementById("voiceMsg"),
};

const state = {
  room: null,
  levels: new Array(48).fill(0),
  levelTimer: null,
  clockTimer: null,
  startedAt: 0,
  loginAppUrl: "",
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

function setStatus(text) {
  els.voiceStatus.textContent = text;
}

function addLog(role, text) {
  const li = document.createElement("li");
  li.className = role;
  li.textContent = text;
  els.voiceLog.appendChild(li);
  li.scrollIntoView({ block: "end" });
}

function drawWave() {
  const ctx = els.wave.getContext("2d");
  const W = els.wave.width;
  const H = els.wave.height;
  ctx.clearRect(0, 0, W, H);
  const n = state.levels.length;
  const bw = W / n;
  for (let i = 0; i < n; i++) {
    const h = Math.max(2, state.levels[i] * H);
    ctx.fillRect(i * bw + 1, (H - h) / 2, bw - 2, h);
  }
}

function startMeters() {
  stopMeters();
  state.levelTimer = setInterval(() => {
    let level = 0;
    try {
      level = (state.room && state.room.localParticipant.audioLevel) || 0;
    } catch { level = 0; }
    state.levels.push(Math.min(1, level));
    state.levels.shift();
    drawWave();
  }, 100);
  state.startedAt = Date.now();
  state.clockTimer = setInterval(() => {
    const s = Math.floor((Date.now() - state.startedAt) / 1000);
    els.callTimer.textContent = `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
  }, 1000);
}

function stopMeters() {
  if (state.levelTimer) clearInterval(state.levelTimer);
  if (state.clockTimer) clearInterval(state.clockTimer);
  state.levelTimer = null;
  state.clockTimer = null;
}

async function startCall() {
  if (typeof LivekitClient === "undefined") {
    els.voiceMsg.textContent = "Voice library failed to load. Check your connection and reload.";
    return;
  }
  els.voiceMsg.textContent = "";
  els.startBtn.disabled = true;
  try {
    setStatus("Getting a room...");
    const { url, token, room } = await api("/api/voice/token", { method: "POST" });
    const livekit = new LivekitClient.Room({adaptiveStream: true, dynamicas: true });
    state.room = livekit;

    livekit.on(LivekitClient.RoomEvent.TrackSubscribed, (track) => {
      if (track.kind === LivekitClient.Track.Kind.Audio) {
        const el = track.attach();
        el.style.display = "none";
        document.body.appendChild(el);
      }
    });
    livekit.on(LivekitClient.RoomEvent.TrackUnsubscribed, (track) => track.detach());
    livekit.on(LivekitClient.RoomEvent.DataReceived, (payload) => {
      try {
        const msg = JSON.parse(new TextDecoder().decode(payload));
        if (msg.type === "heard") addLog("user", `Heard: ${msg.text}`);
        else if (msg.type === "reply") addLog("assistant", msg.text);
      } catch { /* ignore malformed data */ }
    });
    livekit.on(LivekitClient.RoomEvent.Disconnected, () => endCall("Call ended."));

    setStatus("Connecting...");
    await livekit.connect(url, token);
    await livekit.localParticipant.setMicrophoneEnabled(true);
    setStatus("Vocari is joining...");
    await api("/api/voice/dispatch", { method: "POST", body: JSON.stringify({ room }) });
    setStatus("Live -- speak now.");
    els.endBtn.hidden = false;
    startMeters();
  } catch (e) {
    els.voiceMsg.textContent = e.message;
    setStatus("Press Start call and speak.");
    els.startBtn.disabled = false;
    if (state.room) { state.room.disconnect(); state.room = null; }
  }
}

function endCall(status) {
  stopMeters();
  if (state.room) { state.room.disconnect(); state.room = null; }
  els.endBtn.hidden = true;
  els.startBtn.disabled = false;
  els.callTimer.textContent = "";
  setStatus(status || "Call ended.");
}

async function boot() {
  drawWave();
  try {
    const cfg = await fetch("/api/config").then((r) => r.json());
    state.loginAppUrl = cfg.loginAppUrl || "";
  } catch {
    state.loginAppUrl = "";
  }
  if (els.voiceLoginLink) els.voiceLoginLink.href = loginAppHref("/login");

  try {
    const me = await api("/api/auth/me");
    els.userLine.textContent = me.user.email || "";
    els.logoutBtn.hidden = false;
    els.voiceLogin.hidden = true;
    els.voicePanel.hidden = false;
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
boot();
