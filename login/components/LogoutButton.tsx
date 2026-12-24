"use client";
// LogoutButton signs the user out of this device via the logout API.
import { useState } from "react";
import { apiUrl } from "@/lib/paths";

// LogoutButton posts to logout and returns to the signed-out home page.
export function LogoutButton() {
  const [busy, setBusy] = useState(false);

  // onClick posts the logout request then reloads home.
  async function onClick() {
    setBusy(true);
    try {
      await fetch(apiUrl("/api/auth/logout"), { method: "POST" });
    } finally {
      window.location.href = apiUrl("/");
    }
  }

  return (
    <button type="button" onClick={onClick} disabled={busy}>
      {busy ? "Logging out…" : "Log out"}
    </button>
  );
}
