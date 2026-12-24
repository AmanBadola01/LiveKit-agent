"use client";
// Reset page: sets a new password from a valid reset link.
import Link from "next/link";
import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { apiUrl } from "@/lib/paths";

// ResetForm posts the new password with the link token.
function ResetForm() {
  const token = useSearchParams().get("token") || "";
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(token ? null : "This reset link is missing its token.");
  const [done, setDone] = useState(false);

  // onSubmit sets the new password and flips to the login prompt.
  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(apiUrl("/api/auth/reset"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, password }),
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
      <>
        <p className="success">Password changed. All other sessions were logged out.</p>
        <p>
          <Link href="/login">Go to login</Link>
        </p>
      </>
    );
  }

  return (
    <form onSubmit={onSubmit}>
      <label htmlFor="password">New password (8+ characters)</label>
      <input
        id="password"
        type="password"
        autoComplete="new-password"
        required
        minLength={8}
        value={password}
        onChange={(e) => setPassword(e.target.value)}
      />
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <button type="submit" disabled={busy || !token}>
        {busy ? "Saving…" : "Set new password"}
      </button>
    </form>
  );
}

// ResetPage renders the form inside Suspense (required for search params).
export default function ResetPage() {
  return (
    <main className="card">
      <h1>Set a new password</h1>
      <Suspense>
        <ResetForm />
      </Suspense>
    </main>
  );
}
