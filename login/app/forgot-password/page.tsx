"use client";
// Forgot page: requests a reset mail and always shows the same confirmation.
import Link from "next/link";
import { useState } from "react";
import { apiUrl } from "@/lib/paths";

// ForgotPage renders the reset-request form and its generic confirmation.
export default function ForgotPage() {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  // onSubmit requests the mail and flips to the generic confirmation.
  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(apiUrl("/api/auth/forgot"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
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
        <p className="success">If an account exists for that email, a reset link is on its way. It expires in 30 minutes.</p>
        <p>
          <Link href="/login">Back to login</Link>
        </p>
      </main>
    );
  }

  return (
    <main className="card">
      <h1>Forgot password</h1>
      <form onSubmit={onSubmit}>
        <label htmlFor="email">Email</label>
        <input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" disabled={busy}>
          {busy ? "Sending…" : "Send reset link"}
        </button>
      </form>
      <p className="muted">
        <Link href="/login">Back to login</Link>
      </p>
    </main>
  );
}
