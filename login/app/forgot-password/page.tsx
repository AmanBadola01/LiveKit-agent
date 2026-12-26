"use client";
// Forgot page: requests a reset mail and always shows the same confirmation.
import Link from "next/link";
import { useState } from "react";
import { apiUrl } from "@/lib/paths";
import { AuthScreen } from "@/components/AuthScreen";
import card from "@/components/AuthCard.module.css";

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
      <AuthScreen>
      <div className={card.center}>
      <main className={card.card}>
        <h1 className={card.title}>Check your email</h1>
        <p className={card.success}>If an account exists for that email, a reset link is on its way. It expires in 30 minutes.</p>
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
      <h1 className={card.title}>Forgot password</h1>
      <p className={card.subtitle}>Enter your email to receive a reset link</p>
      <form onSubmit={onSubmit}>
        <label className={card.label} htmlFor="email">Email</label>
        <input className={card.input} id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        {error && (
          <p className={card.error} role="alert">
            {error}
          </p>
        )}
        <button type="submit" className={card.primary} disabled={busy}>
          {busy ? "Sending…" : "Send reset link"}
        </button>
      </form>
      <p className={card.plain}>
        <Link className={card.goldLink} href="/login">Back to login</Link>
      </p>
    </main>
    </div>
    </AuthScreen>
  );
}
