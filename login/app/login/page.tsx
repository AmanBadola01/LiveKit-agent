"use client";
// Login page: email + password form plus Google button and recovery links.
import Link from "next/link";
import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { postLoginUrl } from "@/lib/landing";
import { apiUrl } from "@/lib/paths";

// LoginForm posts credentials to the login API and surfaces generic errors.
function LoginForm() {
  const params = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(
    params.get("error") === "google_unverified"
      ? "Your Google email isn't verified. Verify it with Google first."
      : params.get("error")
        ? "Google sign-in failed. Try again or use email."
        : null
  );

  // onSubmit posts the form and follows the post-auth landing on success.
  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(apiUrl("/api/auth/login"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) setError(data.error || "Something went wrong.");
      else window.location.href = postLoginUrl();
    } catch {
      setError("Network error. Check your connection and retry.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="card">
      <h1>Log in</h1>
      <form onSubmit={onSubmit}>
        <label htmlFor="email">Email</label>
        <input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        <label htmlFor="password">Password</label>
        <input
          id="password"
          type={show ? "text" : "password"}
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <div className="row">
          <input id="show" type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} />
          <label htmlFor="show">Show password</label>
        </div>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" disabled={busy}>
          {busy ? "Logging in…" : "Log in"}
        </button>
      </form>
      <a className="btn" href={apiUrl("/api/auth/google")}>
        Continue with Google
      </a>
      <p className="muted">
        <Link href="/forgot-password">Forgot password?</Link> · <Link href="/signup">Create account</Link>
      </p>
    </main>
  );
}

// LoginPage renders the form inside Suspense (required for search params).
export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
