import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { emailVerificationSchema, loginSchema, registerSchema, resendVerificationSchema } from "@agrisense/shared";
import type { AuthService } from "../auth";
import { requireAuth } from "../auth";
import type { Config } from "../config";
import { parse } from "../errors";

export function authRoutes(auth: AuthService, cfg: Config): Router {
  const r = Router();

  const limiter = cfg.RATE_LIMIT_ENABLED
    ? rateLimit({
        windowMs: 15 * 60_000,
        limit: 30,
        standardHeaders: "draft-8",
        legacyHeaders: false,
        handler: (_req, res) => {
          res.status(429).json({ error: { code: "rate_limited", message: "Too many attempts. Please wait a few minutes and try again." } });
        },
      })
    : (_req: unknown, _res: unknown, next: () => void) => next();

  r.post("/register", limiter, async (req, res) => {
    const input = parse(registerSchema, req.body);
    res.status(202).json(await auth.register(input));
  });

  r.post("/verify-email", limiter, async (req, res) => {
    const input = parse(emailVerificationSchema, req.body);
    await auth.verifyEmail(input);
    res.json({ verified: true });
  });

  r.post("/resend-verification", limiter, async (req, res) => {
    const input = parse(resendVerificationSchema, req.body);
    await auth.resendVerification(input.email);
    res.status(202).json({ sent: true });
  });

  r.post("/login", limiter, async (req, res) => {
    const { email, password } = parse(loginSchema, req.body);
    res.json(await auth.login(email, password, req.get("user-agent")));
  });

  r.post("/logout", requireAuth(auth), async (req, res) => {
    await auth.revoke(req.auth!.sid);
    res.status(204).end();
  });

  r.get("/me", requireAuth(auth), (req, res) => {
    res.json({ user: req.auth!.user });
  });

  return r;
}
