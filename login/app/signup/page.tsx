"use client";
// Signup page: creates an unverified account and points the user to their inbox.
import Link from "next/link";
import { useState } from "react";
import { apiUrl } from "@/lib/paths";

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
      <main className="card">
        <h1>Check your email</h1>
        <p className="success">If this email can receive mail, a verification link is on its way. It expires in 60 minutes.</p>
        <p>
          <Link href="/login">Back to login</Link>
        </p>
      </main>
    );
  }

  return (
    <main className="card">
      <h1>Sign up</h1>
      <form onSubmit={onSubmit}>
        <label htmlFor="name">Name (optional)</label>
        <input id="name" type="text" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
        <label htmlFor="email">Email</label>
        <input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        <label htmlFor="password">Password (8+ characters)</label>
        <input
          id="password"
          type="password"
          autoComplete="new-password"
          required
          minLength={8}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <div className="row">
          <input id="consent" type="checkbox" required checked={consent} onChange={(e) => setConsent(e.target.checked)} />
          <label htmlFor="consent">I agree to the Terms and Privacy Policy</label>
        </div>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" disabled={busy}>
          {busy ? "Creating…" : "Create account"}
        </button>
      </form>
      <p className="muted">
        <Link href="/login">Already have an account? Log in</Link>
      </p>
    </main>
  );
}
