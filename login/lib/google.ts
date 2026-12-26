// Google OAuth: authorization URL builder plus code exchange and profile fetch via plain fetch.
import { createHash } from "node:crypto";
import { absoluteAppUrl } from "@/lib/paths";

const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo";

// GoogleProfile is the verified identity Google returns for an access token.
export type GoogleProfile = { sub: string; email: string; name?: string; email_verified?: boolean };

// googleConfig reads OAuth client settings from env, throwing when incomplete.
function googleConfig(): { clientId: string; clientSecret: string; redirectUri: string } {
  const clientId = process.env.GOOGLE_CLIENT_ID || "";
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET || "";
  const redirectUri = absoluteAppUrl("/api/auth/google/callback");
  if (!clientId || !clientSecret) throw new Error("Google OAuth is not configured");
  return { clientId, clientSecret, redirectUri };
}

// googleAuthUrl builds the login redirect with PKCE (S256) and anti-forgery state.
export function googleAuthUrl(state: string, challenge: string): string {
  const { clientId, redirectUri } = googleConfig();
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "openid email profile",
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
  });
  return `${GOOGLE_AUTH_URL}?${params.toString()}`;
}

// exchangeCode swaps the callback code for tokens using the stored PKCE verifier.
export async function exchangeCode(code: string, verifier: string): Promise<{ accessToken: string }> {
  const { clientId, clientSecret, redirectUri } = googleConfig();
  const res = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
      code,
      code_verifier: verifier,
    }),
  });
  if (!res.ok) throw new Error("Google token exchange failed");
  const data = (await res.json()) as { access_token?: string };
  if (!data.access_token) throw new Error("Google returned no access token");
  return { accessToken: data.access_token };
}

// googleProfile fetches the verified user identity for an access token.
export async function googleProfile(accessToken: string): Promise<GoogleProfile> {
  const res = await fetch(GOOGLE_USERINFO_URL, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!res.ok) throw new Error("Google profile fetch failed");
  const data = (await res.json()) as GoogleProfile;
  if (!data.sub || !data.email) throw new Error("Google profile is incomplete");
  return data;
}

// codeChallenge derives the S256 PKCE challenge from a verifier.
export function codeChallenge(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}
