"""One command to run the whole Vocari stack on this laptop.

Usage (from this folder):  py dev.py

Starts the login app (port 3000) and the chatbot (port 8000), then a Caddy
proxy (port 8080) joining them: chatbot at /, login under /auth. Use the
proxy address (http://localhost:8080) in the browser, not the apps' ports.
First run also creates the chatbot venv, installs the login deps, and
checks env files. Needs caddy on PATH (winget install CaddyServer.Caddy).
Ctrl+C stops everything.

Stdlib only, Windows-oriented (uses taskkill to stop process trees).
Everything runs on localhost so the login cookie is shared across ports.
"""
import os
import shutil
import socket
import subprocess
import sys
import threading
import time

ROOT = os.path.dirname(os.path.abspath(__file__))
LOGIN_DIR = os.path.join(ROOT, "login")
CHAT_DIR = os.path.join(ROOT, "chatbot", "backend")
LOGIN_PORT = 3000
CHAT_PORT = 8000
PROXY_PORT = 8080


def fail(message):
    print(f"\nERROR: {message}", flush=True)
    sys.exit(1)


def port_busy(port):
    with socket.socket() as s:
        s.settimeout(1)
        return s.connect_ex(("127.0.0.1", port)) == 0


def wait_for_port(name, port, timeout_s):
    print(f"Waiting for {name} on port {port} ...", flush=True)
    deadline = time.time() + timeout_s
    while time.time() < deadline:
        if port_busy(port):
            print(f"{name} is up.", flush=True)
            return
        time.sleep(1)
    fail(f"{name} did not answer on port {port} within {timeout_s}s. See its log above.")


def run_checked(cmd, cwd, label):
    print(f"--- {label}: {' '.join(cmd)}", flush=True)
    proc = subprocess.run(cmd, cwd=cwd, shell=True)
    if proc.returncode != 0:
        fail(f"{label} failed with exit code {proc.returncode}.")
    print(f"--- {label} done.", flush=True)


def read_env_file(path):
    values = {}
    try:
        with open(path, encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                key, _, value = line.partition("=")
                values[key.strip()] = value.strip().strip("\"'")
    except OSError:
        pass
    return values


def preflight():
    if not os.path.isdir(LOGIN_DIR):
        fail(f"login/ folder not found under {ROOT}. Run py dev.py from the LiveKit folder.")
    if not os.path.isdir(CHAT_DIR):
        fail(f"chatbot/backend folder not found under {ROOT}.")
    if shutil.which("npm") is None:
        fail("npm not found. Install Node 20+ (https://nodejs.org) and reopen the terminal.")
    if shutil.which("caddy") is None:
        fail("caddy not found. Install it (winget install CaddyServer.Caddy) and reopen the terminal.")
    if not os.path.isfile(os.path.join(ROOT, "Caddyfile")):
        fail("Caddyfile not found next to dev.py. It should have been created with the proxy setup.")
    if port_busy(LOGIN_PORT):
        fail(f"Port {LOGIN_PORT} is busy. Stop the other login app first.")
    if port_busy(CHAT_PORT):
        fail(f"Port {CHAT_PORT} is busy. Stop the other chatbot first.")
    if port_busy(PROXY_PORT):
        fail(f"Port {PROXY_PORT} is busy. Stop the other proxy first.")

    login_env = os.path.join(LOGIN_DIR, ".env.local")
    if not os.path.isfile(login_env):
        fail(
            "login/.env.local is missing. Create it first:\n"
            "  cd login\n"
            "  copy .env.example .env.local   (then set DATABASE_URL, SMTP_*, Google keys)"
        )

    if not os.path.isdir(os.path.join(LOGIN_DIR, "node_modules")):
        run_checked(["npm", "install"], LOGIN_DIR, "login deps")

    venv_python = os.path.join(CHAT_DIR, ".venv", "Scripts", "python.exe")
    if not os.path.isfile(venv_python):
        run_checked([sys.executable, "-m", "venv", ".venv"], CHAT_DIR, "chatbot venv")
        run_checked(
            [venv_python, "-m", "pip", "install", "-r", "requirements.txt"],
            CHAT_DIR,
            "chatbot deps",
        )

    chat_env = read_env_file(os.path.join(CHAT_DIR, ".env"))
    if not chat_env.get("VOCARI_GROQ_API_KEY") or not chat_env.get("VOCARI_GEMINI_API_KEY"):
        print(
            "WARNING: chatbot .env is missing API keys "
            "(VOCARI_GROQ_API_KEY / VOCARI_GEMINI_API_KEY). "
            "The app will boot, but replies will fail until you set them.",
            flush=True,
        )
    login_db_url = chat_env.get("VOCARI_LOGIN_DATABASE_URL", "")
    if not login_db_url or login_db_url.startswith("sqlite"):
        print(
            "WARNING: VOCARI_LOGIN_DATABASE_URL is not set to the login Postgres "
            "(chatbot .env). Sign-in checks will fail: copy DATABASE_URL verbatim "
            "from login/.env.local (any postgres:// scheme works).",
            flush=True,
        )
    return venv_python


def pump(name, pipe):
    for line in iter(pipe.readline, ""):
        print(f"[{name}] {line}", end="", flush=True)


def start(name, cmd, cwd, use_shell):
    proc = subprocess.Popen(
        cmd,
        cwd=cwd,
        shell=use_shell,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        bufsize=1,
        creationflags=subprocess.CREATE_NEW_PROCESS_GROUP,
    )
    threading.Thread(target=pump, args=(name, proc.stdout), daemon=True).start()
    return proc


def stop_tree(proc):
    if proc is None or proc.poll() is not None:
        return
    # taskkill /T ends the whole tree (npm -> node); plain terminate() would
    # orphan grandchildren on Windows.
    subprocess.run(
        ["taskkill", "/F", "/T", "/PID", str(proc.pid)],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    try:
        proc.wait(timeout=10)
    except subprocess.TimeoutExpired:
        pass


def main():
    venv_python = preflight()
    login_proc, chat_proc, proxy_proc = None, None, None
    try:
        login_proc = start("login", "npm run dev", LOGIN_DIR, use_shell=True)
        wait_for_port("login", LOGIN_PORT, timeout_s=240)
        chat_proc = start(
            "chatbot",
            [venv_python, "-m", "uvicorn", "app.main:app",
             "--host", "127.0.0.1", "--port", str(CHAT_PORT)],
            CHAT_DIR,
            use_shell=False,
        )
        wait_for_port("chatbot", CHAT_PORT, timeout_s=60)
        proxy_proc = start(
            "proxy",
            ["caddy", "run", "--config", "Caddyfile", "--adapter", "caddyfile"],
            ROOT,
            use_shell=False,
        )
        wait_for_port("proxy", PROXY_PORT, timeout_s=30)
        print("", flush=True)
        print(f"  App:     http://localhost:{PROXY_PORT}  (use this address)", flush=True)
        print(f"  Login:   http://localhost:{PROXY_PORT}/auth/login", flush=True)
        print(f"  Chatbot: http://localhost:{CHAT_PORT}  (sign in, then chat)", flush=True)
        print("  Use localhost (not 127.0.0.1) so the login cookie is shared.", flush=True)
        print("  Ctrl+C stops everything.", flush=True)
        while True:
            if login_proc.poll() is not None:
                fail(f"login app exited (code {login_proc.returncode}). See [login] log above.")
            if chat_proc.poll() is not None:
                fail(f"chatbot exited (code {chat_proc.returncode}). See [chatbot] log above.")
            if proxy_proc.poll() is not None:
                fail(f"proxy exited (code {proxy_proc.returncode}). See [proxy] log above.")
            time.sleep(1)
    except KeyboardInterrupt:
        print("\nStopping everything ...", flush=True)
    finally:
        stop_tree(proxy_proc)
        stop_tree(chat_proc)
        stop_tree(login_proc)


if __name__ == "__main__":
    main()
