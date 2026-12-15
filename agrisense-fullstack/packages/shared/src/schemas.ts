import { z } from "zod";

/** bcrypt only uses the first 72 BYTES, so we cap by bytes, not characters. */
// Hand-rolled instead of TextEncoder so it behaves identically in Node, browsers and React Native (Hermes).
const byteLength = (s: string): number => {
  let n = 0;
  for (const ch of s) {
    const cp = ch.codePointAt(0)!;
    n += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
  }
  return n;
};

export const PASSWORD_MIN = 10;

export const passwordSchema = z
  .string()
  .min(PASSWORD_MIN, `Use at least ${PASSWORD_MIN} characters`)
  .refine((s) => byteLength(s) <= 72, "Password is too long (72 bytes maximum)")
  .refine((s) => /[A-Za-z]/.test(s) && /[0-9]/.test(s), "Include at least one letter and one number");

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3, "Enter your email address")
  .max(255)
  .email("Enter a valid email address");

export const registerSchema = z.object({
  fullName: z.string().trim().min(2, "Enter your full name").max(120),
  email: emailSchema,
  organisation: z
    .string()
    .trim()
    .max(160)
    .optional()
    .transform((v) => (v ? v : undefined)),
  password: passwordSchema,
});

export const loginSchema = z.object({
  email: emailSchema,
  // Do not enforce the password policy at sign-in: it would leak the policy and lock out older accounts.
  password: z.string().min(1, "Enter your password").max(200),
});

export const emailVerificationSchema = z.object({
  email: emailSchema,
  code: z.string().regex(/^\d{6}$/, "Enter the 6-digit code"),
});

export const resendVerificationSchema = z.object({ email: emailSchema });

export type RegisterInput = z.input<typeof registerSchema>;
export type LoginInput = z.input<typeof loginSchema>;
export type EmailVerificationInput = z.input<typeof emailVerificationSchema>;
export type ResendVerificationInput = z.input<typeof resendVerificationSchema>;

/** Turn a zod error into { fieldName: "message" } for forms. */
export function fieldErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? "form");
    if (!out[key]) out[key] = issue.message;
  }
  return out;
}
