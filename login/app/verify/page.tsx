"use client";
// Verify page: redeems the email link and reports success, expiry, or reuse.
import Link from "next/link";
import { Suspense, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { apiUrl } from "@/lib/paths";

// VerifyStatus calls the verify API once and renders the outcome.
function VerifyStatus() {
  const token = useSearchParams().get("token");
  const [state, setState] = useState<"loading" | "ok" | "bad">("loading");
  const done = useRef(false);

  // redeem burns the token exactly once, even under dev double-effects.
  useEffect(() => {
    if (done.current) return;
    done.current = true;
    if (!token) {
      setState("bad");
      return;
    }
    fetch(apiUrl(`/api/auth/verify?token=${encodeURIComponent(token)}`))
      .then((r) => setState(r.ok ? "ok" : "bad"))
      .catch(() => setState("bad"));
  }, [token]);

  if (state === "loading") return <p className="muted">Verifying…</p>;
  if (state === "ok")
    return (
      <>
        <p className="success">Email verified. You can log in now.</p>
        <p>
          <Link href="/login">Go to login</Link>
        </p>
      </>
    );
  return (
    <>
      <p className="error" role="alert">
        This link is invalid or expired. Sign up again to get a fresh one.
      </p>
      <p>
        <Link href="/signup">Back to signup</Link>
      </p>
    </>
  );
}

// VerifyPage renders the status inside Suspense (required for search params).
export default function VerifyPage() {
  return (
    <main className="card">
      <h1>Verify email</h1>
      <Suspense>
        <VerifyStatus />
      </Suspense>
    </main>
  );
}
