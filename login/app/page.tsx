// Home: unsigned visitors go to login; signed-in users are sent to the chatbot.
import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/session";
import { postLoginUrl } from "@/lib/landing";

function absolutePostLogin(h: Headers): string {
  const target = postLoginUrl();
  if (target.startsWith("http://") || target.startsWith("https://")) return target;
  const host = h.get("x-forwarded-host") ?? h.get("host");
  const proto = h.get("x-forwarded-proto") ?? "http";
  if (host) return `${proto}://${host}${target.startsWith("/") ? target : `/${target}`}`;
  return `http://localhost:8080${target}`;
}

export default async function HomePage() {
  const user = await getSessionUser();
  if (user) {
    redirect(absolutePostLogin(await headers()));
  }
  return (
    <main className="card">
      <h1>Vocari</h1>
      <p>Sign in to continue to your voice agent.</p>
      <p>
        <Link href="/login">Log in</Link> · <Link href="/signup">Sign up</Link>
      </p>
    </main>
  );
}
