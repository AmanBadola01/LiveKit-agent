"use client";

import Link from "next/link";
import { useState } from "react";
import { apiUrl } from "@/lib/paths";
import { EditorialLoginLayout } from "@/components/EditorialLoginLayout";
import styles from "@/components/EditorialLogin.module.css";

export default function SignupPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [consent, setConsent] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(apiUrl("/api/auth/signup"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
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
      <EditorialLoginLayout>
        <div className={`${styles.formInner} ${styles.formInnerCompact}`}>
          <header className={styles.formHeader}>
            <h2 className={styles.formTitle}>Check your email</h2>
            <p className={styles.formSubtitle}>We sent a verification link if this address can receive mail.</p>
          </header>
          <p className={styles.success} role="status">
            The link expires in 60 minutes. Open it from the same browser when you can.
          </p>
          <p className={styles.footerText}>
            <Link className={styles.signupLink} href="/login">
              Back to log in
            </Link>
          </p>
        </div>
      </EditorialLoginLayout>
    );
  }

  return (
    <EditorialLoginLayout>
      <div className={`${styles.formInner} ${styles.formInnerCompact}`}>
        <header className={styles.formHeader}>
          <h2 className={styles.formTitle}>Create your account</h2>
          <p className={styles.formSubtitle}>Start a continuous text and voice thread.</p>
        </header>

        <form onSubmit={onSubmit} style={{ display: "flex", flexDirection: "column", gap: "clamp(8px, 1.2vh, 14px)" }}>
          <div className={styles.field}>
            <label className={styles.label} htmlFor="name">
              Name (optional)
            </label>
            <input
              className={styles.input}
              id="name"
              name="name"
              type="text"
              autoComplete="name"
              placeholder="Elena Rostova"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>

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

          <div className={styles.field}>
            <div className={styles.fieldLabelRow}>
              <label className={styles.label} htmlFor="password">
                Password
              </label>
              <span className={styles.hint}>8+ characters</span>
            </div>
            <div className={styles.passwordWrap}>
              <input
                className={styles.input}
                id="password"
                name="password"
                type={showPassword ? "text" : "password"}
                autoComplete="new-password"
                required
                minLength={8}
                placeholder="Create a password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <button
                type="button"
                className={styles.togglePwd}
                aria-label={showPassword ? "Hide password" : "Show password"}
                aria-pressed={showPassword}
                onClick={() => setShowPassword((v) => !v)}
              >
                <span className={styles.materialIcon} aria-hidden="true">
                  {showPassword ? "visibility_off" : "visibility"}
                </span>
              </button>
            </div>
          </div>

          <label className={styles.checkRow}>
            <input
              type="checkbox"
              name="consent"
              required
              checked={consent}
              onChange={(e) => setConsent(e.target.checked)}
            />
            <span className={styles.checkText}>
              I agree to the <span className={styles.checkEmphasis}>Terms</span> and{" "}
              <span className={styles.checkEmphasis}>Privacy Policy</span>
            </span>
          </label>

          {error && (
            <p className={styles.error} role="alert">
              {error}
            </p>
          )}

          <button type="submit" className={styles.primaryBtn} disabled={busy}>
            {busy ? "Creating…" : "Create account"}
          </button>
        </form>

        <p className={styles.footerText}>
          Already have an account?
          <Link className={styles.signupLink} href="/login">
            Log in
          </Link>
        </p>
      </div>
    </EditorialLoginLayout>
  );
}