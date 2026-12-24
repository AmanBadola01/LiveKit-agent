// Home: greets the signed-in user with logout, or points visitors to login/signup.
import Link from "next/link";
import { getSessionUser } from "@/lib/session";
import { LogoutButton } from "@/components/LogoutButton";
import { postLoginUrl } from "@/lib/landing";

// HomePage renders the session-aware landing page.
export default async function HomePage() {
  const user = await getSessionUser();
  if (!user) {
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
  return (
    <main className="card">
      <h1>Welcome{user.name ? `, ${user.name}` : ""}</h1>
      <p>Signed in as {user.email}.</p>
      <p>
        <a className="btn" href={postLoginUrl()}>
          Open Vocari Chat →
        </a>
      </p>
      <LogoutButton />
    </main>
  );
}
