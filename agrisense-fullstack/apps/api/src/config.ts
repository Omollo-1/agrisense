import { z } from "zod";

const bool = (def: boolean) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === "" ? def : ["1", "true", "yes", "on"].includes(v.toLowerCase())));

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),

  DB_HOST: z.string().default("127.0.0.1"),
  DB_PORT: z.coerce.number().int().default(3306),
  DB_USER: z.string().default("agrisense"),
  DB_PASSWORD: z.string().default(""),
  DB_NAME: z.string().default("agrisense"),
  DB_SSL: bool(false),
  DB_POOL_SIZE: z.coerce.number().int().min(1).max(50).default(10),

  JWT_SECRET: z.string().default(""),
  SESSION_HOURS: z.coerce.number().min(0.1).max(24 * 30).default(8),
  BCRYPT_COST: z.coerce.number().int().min(4).max(15).default(12),
  SMTP_HOST: z.string().default(""),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
  SMTP_SECURE: bool(false),
  SMTP_USER: z.string().default(""),
  SMTP_PASSWORD: z.string().default(""),
  SMTP_FROM: z.string().default(""),

  CORS_ORIGINS: z.string().default("http://localhost:5173"),
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  RATE_LIMIT_ENABLED: bool(true),

  ML_OUTPUT_DIR: z.string().default("../../services/ml/outputs"),
  SEED_DEMO_USER: bool(false),
});

export type Config = z.infer<typeof schema> & { corsOrigins: string[] };

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid configuration: ${msg}`);
  }
  const c = parsed.data;

  if (c.NODE_ENV === "production") {
    if (c.JWT_SECRET.length < 32 || /replace-me/i.test(c.JWT_SECRET)) {
      throw new Error("JWT_SECRET must be a random string of at least 32 characters in production");
    }
    if (c.SEED_DEMO_USER) throw new Error("SEED_DEMO_USER must not be enabled in production");
    if (!c.DB_PASSWORD) throw new Error("DB_PASSWORD is required in production");
    if (!c.SMTP_HOST || !c.SMTP_FROM) throw new Error("SMTP_HOST and SMTP_FROM are required in production");
    if (Boolean(c.SMTP_USER) !== Boolean(c.SMTP_PASSWORD)) throw new Error("SMTP_USER and SMTP_PASSWORD must be set together");
  } else if (c.JWT_SECRET.length < 32) {
    // Dev/test convenience only: a fixed key is acceptable outside production.
    c.JWT_SECRET = "dev-only-insecure-secret-do-not-use-in-production-0123456789";
  }

  return { ...c, corsOrigins: c.CORS_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean) };
}
