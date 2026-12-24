// Root layout: shared HTML shell, global styles, and metadata for every page.
import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Vocari Login",
  description: "Secure sign in and sign up.",
};

// RootLayout renders the <html> shell every page inherits.
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
