"use client";

import Link from "next/link";
import { useState } from "react";
import { apiUrl } from "@/lib/paths";
import { EditorialLoginLayout } from "@/components/EditorialLoginLayout";
import styles from "@/components/EditorialLogin.module.css";

export default function ForgotPage() {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(apiUrl("/api/auth/forgot"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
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
      <EditorialLoginLayout>
        <div className={`${styles.formInner} ${styles.formInnerCompact}`}>
          <header className={styles.formHeader}>
            <h2 className={styles.formTitle}>Check your email</h2>
            <p className={styles.formSubtitle}>If an account exists, we sent a reset link.</p>
          </header>
          <p className={styles.success} role="status">
            If an account exists for that email, a reset link is on its way. It expires in 30 minutes.
          </p>
          <Link className={styles.backLink} href="/login">
            <span className={styles.materialIcon} aria-hidden="true">
              arrow_back
            </span>
            Back to login
          </Link>
        </div>
      </EditorialLoginLayout>
    );
  }

  return (
    <EditorialLoginLayout>
      <div className={`${styles.formInner} ${styles.formInnerCompact}`}>
        <header className={styles.formHeader}>
          <h2 className={styles.formTitle}>Reset your password</h2>
          <p className={styles.formSubtitle}>Enter your email to receive a reset link</p>
        </header>

        <form onSubmit={onSubmit} style={{ display: "flex", flexDirection: "column", gap: "clamp(8px, 1.2vh, 14px)" }}>
          <div className={styles.field}>
            <label className={styles.label} htmlFor="email">
              Email
            </label>
            <input
              className={styles.input}
              id="email"
              name="email"
              type="email"
              autoComplete="email"
              required
              placeholder="name@company.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>

          {error && (
            <p className={styles.error} role="alert">
              {error}
            </p>
          )}

          <button type="submit" className={styles.primaryBtn} disabled={busy}>
            {busy ? "Sending…" : "Send reset link"}
          </button>
        </form>

        <Link className={styles.backLink} href="/login">
          <span className={styles.materialIcon} aria-hidden="true">
            arrow_back
          </span>
          Back to login
        </Link>
      </div>
    </EditorialLoginLayout>
  );
}