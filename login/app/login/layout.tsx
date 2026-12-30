import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Vocari — Welcome back",
  description: "Sign in to continue your Vocari journal thread.",
};

export default function LoginRouteLayout({ children }: { children: React.ReactNode }) {
  return children;
}