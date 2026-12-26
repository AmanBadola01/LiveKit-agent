"use client";
// Login page: email + password form plus Google button and recovery links.
import Link from "next/link";
import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { postLoginUrl } from "@/lib/landing";
import { apiUrl } from "@/lib/paths";
import { AuthScreen } from "@/components/AuthScreen";
import card from "@/components/AuthCard.module.css";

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
    <AuthScreen>
      <div className={card.center}>
      <main className={card.card}>
        <h1 className={card.title}>Log in</h1>
        <form onSubmit={onSubmit}>
          <label className={card.label} htmlFor="email">Email</label>
          <input className={card.input} id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          <label className={card.label} htmlFor="password">Password</label>
          <input
            className={card.input}
            id="password"
            type={show ? "text" : "password"}
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <div className={card.checkRow}>
            <input id="show" type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} />
            <label htmlFor="show">Show password</label>
          </div>
          {error && (
            <p className={card.error} role="alert">
              {error}
            </p>
          )}
          <button type="submit" className={card.primary} disabled={busy}>
            {busy ? "Logging in…" : "Log in"}
          </button>
        </form>
        <div className={card.divider} aria-hidden="true">
          <span>or</span>
        </div>
        <a className={card.google} href={apiUrl("/api/auth/google")}>
          <svg className={card.glogo} viewBox="0 0 24 24" aria-hidden="true">
            <path
              fill="#4285F4"
              d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
            />
            <path
              fill="#34A853"
              d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
            />
            <path
              fill="#FBBC05"
              d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
            />
            <path
              fill="#EA4335"
              d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
            />
          </svg>
          <span>Continue with Google</span>
        </a>
        <div className={card.links}>
          <Link className={card.goldLink} href="/forgot-password">Forgot password?</Link>
          <Link className={card.goldLink} href="/signup">Create account</Link>
        </div>
      </main>
      </div>
    </AuthScreen>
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
