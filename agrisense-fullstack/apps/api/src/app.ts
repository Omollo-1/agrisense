import cors from "cors";
import express, { type Express } from "express";
import helmet from "helmet";
import { AuthService } from "./auth";
import type { Config } from "./config";
import { pingDb, type Db } from "./db";
import { errorHandler, notFound } from "./errors";
import { SmtpEmailSender, type VerificationEmailSender } from "./email";
import { authRoutes } from "./routes/auth";
import { dashboardRoutes } from "./routes/dashboard";

export function createApp(cfg: Config, db: Db, emailSender: VerificationEmailSender = new SmtpEmailSender(cfg)): Express {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", cfg.TRUST_PROXY);

  app.use(helmet());
  app.use(
    cors({
      origin(origin, cb) {
        // No Origin header = native app, curl or server-to-server. Browsers always send one.
        if (!origin || cfg.corsOrigins.includes(origin)) return cb(null, true);
        cb(null, false);
      },
      methods: ["GET", "POST", "OPTIONS"],
      allowedHeaders: ["Content-Type", "Authorization"],
      maxAge: 600,
    }),
  );
  app.use(express.json({ limit: "50kb" }));

  const auth = new AuthService(db, cfg, emailSender);

  app.get("/api/health", async (_req, res) => {
    const dbOk = await pingDb(db);
    res.status(dbOk ? 200 : 503).json({ status: dbOk ? "ok" : "degraded", db: dbOk ? "up" : "down" });
  });
  app.use("/api/auth", authRoutes(auth, cfg));
  app.use("/api/dashboard", dashboardRoutes(db, auth));

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
