// Request validation: every auth route parses input here before touching the DB.
import { z } from "zod";

// emailField accepts a trimmed, lowercased email of sane length.
const emailField = z.string().trim().toLowerCase().email().max(254);

// passwordField enforces the NIST baseline: 8+ chars, roomy 128-char cap.
const passwordField = z.string().min(8, "Password must be at least 8 characters").max(128);

// signupSchema validates new accounts plus Terms/Privacy consent.
export const signupSchema = z.object({
  email: emailField,
  password: passwordField,
  name: z.string().trim().max(100).optional(),
  consent: z.literal(true),
});

// loginSchema validates sign-in attempts (no consent needed again).
export const loginSchema = z.object({
  email: emailField,
  password: z.string().min(1).max(128),
});

// forgotSchema validates password-reset requests by email only.
export const forgotSchema = z.object({ email: emailField });

// resetSchema validates a reset token plus the new password.
export const resetSchema = z.object({
  token: z.string().min(20).max(200),
  password: passwordField,
});

// verifySchema validates an email-verification token.
export const verifySchema = z.object({ token: z.string().min(20).max(200) });

// SignupInput is the typed shape of a valid signup body.
export type SignupInput = z.infer<typeof signupSchema>;

// LoginInput is the typed shape of a valid login body.
export type LoginInput = z.infer<typeof loginSchema>;
