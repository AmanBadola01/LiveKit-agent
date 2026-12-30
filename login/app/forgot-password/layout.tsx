import type { Metadata } from "next";
import "../login/login-route.css";

export const metadata: Metadata = {
  title: "Vocari — Reset your password",
  description: "Enter your email to receive a password reset link.",
};

export default function ForgotPasswordRouteLayout({ children }: { children: React.ReactNode }) {
  return children;
}