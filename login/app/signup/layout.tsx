import type { Metadata } from "next";
import "../login/login-route.css";

export const metadata: Metadata = {
  title: "Vocari — Create your account",
  description: "Start a continuous text and voice thread with Vocari.",
};

export default function SignupRouteLayout({ children }: { children: React.ReactNode }) {
  return children;
}