// Outgoing mail: verify and reset links via SMTP (dev sender + Mailinator inbox).
import nodemailer from "nodemailer";
import type { Transporter } from "nodemailer";

let mailer: Transporter | null = null;

// getMailer builds (once) the SMTP transporter from env.
function getMailer(): Transporter {
  if (!mailer) {
    mailer = nodemailer.createTransport({
      host: process.env.SMTP_HOST || "localhost",
      port: Number(process.env.SMTP_PORT || 1025),
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS || "" } : undefined,
    });
  }
  return mailer;
}

// appUrl returns the public base URL used inside email links.
function appUrl(): string {
  return process.env.APP_URL || "http://localhost:3000";
}

// sendMail delivers one message from the app's sender address.
async function sendMail(to: string, subject: string, text: string): Promise<void> {
  await getMailer().sendMail({ from: process.env.EMAIL_FROM || "no-reply@example.com", to, subject, text });
}

// sendVerifyMail sends the signup email-verification link (single-use, expires fast).
export async function sendVerifyMail(to: string, token: string): Promise<void> {
  await sendMail(
    to,
    "Verify your email",
    `Welcome! Confirm your email within 60 minutes:\n\n${appUrl()}/verify?token=${token}\n\nIf you didn't sign up, ignore this mail.`
  );
}

// sendResetMail sends the password-reset link (single-use, expires fast).
export async function sendResetMail(to: string, token: string): Promise<void> {
  await sendMail(
    to,
    "Reset your password",
    `Reset your password within 30 minutes:\n\n${appUrl()}/reset-password?token=${token}\n\nIf you didn't ask for this, ignore this mail.`
  );
}
