"use client";
// Signup page: creates an unverified account and points the user to their inbox.
import Link from "next/link";
import { useState } from "react";
import { apiUrl } from "@/lib/paths";
import { AuthScreen } from "@/components/AuthScreen";
import card from "@/components/AuthCard.module.css";

// SignupPage renders the registration form and its check-email success state.
export default function SignupPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  // onSubmit creates the account and flips to the success state.
  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(apiUrl("/api/auth/signup"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password, name: name || undefined, consent }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) setError(data.error || "Something went wrong.");
      else setDone(true);
    } catch {
      setError("Network error. Check your connection and retry.");
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <AuthScreen>
      <div className={card.center}>
      <main className={card.card}>
        <h1 className={card.title}>Check your email</h1>
        <p className={card.success}>If this email can receive mail, a verification link is on its way. It expires in 60 minutes.</p>
        <p className={card.plain}>
          <Link className={card.goldLink} href="/login">Back to login</Link>
        </p>
      </main>
      </div>
      </AuthScreen>
    );
  }

  return (
    <AuthScreen>
    <div className={card.center}>
    <main className={card.card}>
      <h1 className={card.title}>Sign up</h1>
      <form onSubmit={onSubmit}>
        <label className={card.label} htmlFor="name">Name (optional)</label>
        <input className={card.input} id="name" type="text" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
        <label className={card.label} htmlFor="email">Email</label>
        <input className={card.input} id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        <label className={card.label} htmlFor="password">Password (8+ characters)</label>
        <input
          className={card.input}
          id="password"
          type="password"
          autoComplete="new-password"
          required
          minLength={8}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <div className={card.checkRow}>
          <input id="consent" type="checkbox" required checked={consent} onChange={(e) => setConsent(e.target.checked)} />
          <label htmlFor="consent">I agree to the <span className={card.gold}>Terms and Privacy Policy</span></label>
        </div>
        {error && (
          <p className={card.error} role="alert">
            {error}
          </p>
        )}
        <button type="submit" className={card.primary} disabled={busy}>
          {busy ? "Creating…" : "Create account"}
        </button>
      </form>
      <p className={card.muted}>
        Already have an account? <Link className={card.goldLink} href="/login">Log in</Link>
      </p>
    </main>
    </div>
    </AuthScreen>
  );
}
