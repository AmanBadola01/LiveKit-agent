// Vocari chat client: login screen first, then REST + WebSocket streaming.
// Auth is cookie-based (same origin); login is proxied to the login app.
// Sentence events are ignored for now -- the TTS phase will consume them.
const $ = (id) => document.getElementById(id);
const state = { ws: null, chatId: null, streaming: null, loginAppUrl: "" };

function setStatus(text, cls) {
  const el = $("status");
  el.textContent = text;
  el.className = "status " + cls;
}

function bubble(role, text) {
  const div = document.createElement("div");
  div.className = "msg " + role;
  div.textContent = text;
  $("messages").appendChild(div);
  scrollDown();
  return div;
}

function renderMarkdown(el, text) {
  el.innerHTML = DOMPurify.sanitize(marked.parse(text, { breaks: true }));
  scrollDown();
}

function scrollDown() {
  const m = $("messages");
  m.scrollTop = m.scrollHeight;
}

function showTyping(on) {
  $("typing").classList.toggle("hidden", !on);
  if (on) scrollDown();
}

function showLogin() {
  if (state.ws) { state.ws.close(); state.ws = null; }
  $("appView").classList.add("hidden");
  $("loginView").classList.remove("hidden");
}

function showApp(user) {
  $("loginView").classList.add("hidden");
  $("appView").classList.remove("hidden");
  $("userEmail").textContent = user.email || "";
  connect();
  refreshChats().catch((e) => bubble("error", e.message));
}

async function api(path, opts = {}) {
  const res = await fetch(path, {
    ...opts,
    headers: { "Content-Type": "application/json", ...(opts.headers || {}) },
  });
  if (res.status === 401) {
    showLogin();
    throw new Error("Session expired -- please sign in again.");
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || "Request failed: " + res.status);
  }
  return res.status === 204 ? null : res.json();
}

async function refreshChats() {
  const chats = await api("/api/chats");
  const ul = $("chatList");
  ul.innerHTML = "";
  for (const c of chats) {
    const li = document.createElement("li");
    li.textContent = c.title || "New chat";
    if (c.id === state.chatId) li.className = "active";
    li.onclick = () => openChat(c.id);
    ul.appendChild(li);
  }
}

async function openChat(id) {
  state.chatId = id;
  const detail = await api("/api/chats/" + id);
  $("messages").innerHTML = "";
  for (const m of detail.messages) {
    const el = bubble(m.role, "");
    renderMarkdown(el, m.content);
  }
  refreshChats();
}

function connect() {
  if (state.ws) state.ws.close();
  const proto = location.protocol === "https:" ? "wss" : "ws";
  const ws = new WebSocket(`${proto}://${location.host}/ws/chat`);
  state.ws = ws;

  ws.onopen = () => setStatus("connected", "online");
  ws.onclose = (ev) => {
    setStatus(ev.code === 4401 ? "signed out (4401)" : "disconnected", "offline");
    if (ev.code === 4401) showLogin();
    showTyping(false);
    $("stopBtn").disabled = true;
  };
  ws.onerror = () => setStatus("connection error", "offline");
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.type === "token") {
      showTyping(false);
      if (!state.streaming) state.streaming = bubble("assistant", "");
      state.streaming.textContent += msg.text;
      scrollDown();
    } else if (msg.type === "typing") {
      showTyping(true);
      $("stopBtn").disabled = false;
    } else if (msg.type === "sentence") {
      // Reserved for the TTS phase.
    } else if (msg.type === "done") {
      showTyping(false);
      $("stopBtn").disabled = true;
      if (state.streaming) renderMarkdown(state.streaming, state.streaming.textContent);
      state.streaming = null;
      const isNew = state.chatId !== msg.chat_id;
      state.chatId = msg.chat_id;
      if (isNew) refreshChats();
    } else if (msg.type === "stopped") {
      showTyping(false);
      $("stopBtn").disabled = true;
      if (state.streaming) {
        state.streaming.textContent += " [stopped]";
        state.streaming = null;
      }
    } else if (msg.type === "error") {
      showTyping(false);
      $("stopBtn").disabled = true;
      state.streaming = null;
      bubble("error", msg.message || "Something went wrong");
    }
  };
}

$("loginForm").onsubmit = async (e) => {
  e.preventDefault();
  $("loginError").textContent = "";
  $("loginBtn").disabled = true;
  try {
    const res = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: $("email").value.trim(), password: $("password").value }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || "Sign in failed.");
    const me = await api("/api/auth/me");
    $("password").value = "";
    showApp(me.user);
  } catch (err) {
    $("loginError").textContent = err.message;
  } finally {
    $("loginBtn").disabled = false;
  }
};

$("logoutBtn").onclick = async () => {
  try {
    await fetch("/api/auth/logout", { method: "POST" });
  } finally {
    state.chatId = null;
    $("messages").innerHTML = "";
    showLogin();
  }
};

$("newChatBtn").onclick = () => {
  state.chatId = null;
  $("messages").innerHTML = "";
  refreshChats();
};
$("stopBtn").onclick = () => {
  if (state.ws && state.ws.readyState === WebSocket.OPEN) state.ws.send(JSON.stringify({ type: "stop" }));
};
$("composer").onsubmit = (e) => {
  e.preventDefault();
  const text = $("input").value.trim();
  if (!text) return;
  if (!state.ws || state.ws.readyState !== WebSocket.OPEN) {
    alert("Not connected.");
    return;
  }
  bubble("user", text);
  state.ws.send(JSON.stringify({ type: "message", chat_id: state.chatId, text }));
  $("input").value = "";
};
$("input").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    $("composer").requestSubmit();
  }
});

(async function boot() {
  try {
    const config = await fetch("/api/config").then((r) => r.json());
    state.loginAppUrl = config.loginAppUrl || "";
    $("signupLink").href = state.loginAppUrl + "/signup";
    $("forgotLink").href = state.loginAppUrl + "/forgot-password";
    $("googleLink").href = state.loginAppUrl + "/api/auth/google";
  } catch {
    // Config is best-effort; auth links just stay dead.
  }
  try {
    const me = await api("/api/auth/me");
    showApp(me.user);
  } catch {
    showLogin();
  }
})();
