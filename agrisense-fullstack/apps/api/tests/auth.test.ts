import jwt from "jsonwebtoken";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Express } from "express";
import type { Db } from "../src/db";
import type { Config } from "../src/config";
import { goodUser, setup } from "./helpers";

let app: Express;
let db: Db;
let cfg: Config;
let sentCodes: Array<{ email: string; code: string }> = [];

beforeAll(async () => {
  ({ app, db, cfg, sentCodes } = await setup());
});
afterAll(async () => {
  await db.end();
});
beforeEach(async () => {
  await db.query("DELETE FROM pending_registrations");
  await db.query("DELETE FROM sessions");
  await db.query("DELETE FROM users");
});

const register = (body: object = goodUser) => request(app).post("/api/auth/register").send(body);
const verify = (email: string, code: string) => request(app).post("/api/auth/verify-email").send({ email, code });
const login = (email = goodUser.email, password = goodUser.password) => request(app).post("/api/auth/login").send({ email, password });

async function verifyLatest(email: string) {
  const sent = sentCodes.filter((item) => item.email === email).slice(-1)[0]!;
  return verify(email, sent.code);
}

async function createUser(body: typeof goodUser = goodUser) {
  const started = await register(body);
  expect(started.status).toBe(202);
  return verifyLatest(body.email.toLowerCase());
}

describe("register", () => {
  it("sends a code and stores only pending registration data until verification", async () => {
    const res = await register();
    expect(res.status).toBe(202);
    expect(res.body).toEqual({ verificationRequired: true, email: goodUser.email });
    expect(sentCodes[sentCodes.length - 1]).toMatchObject({ email: goodUser.email, code: expect.stringMatching(/^\d{6}$/) });

    const [users] = await db.query("SELECT id FROM users");
    expect(users).toHaveLength(0);
    const [rows] = await db.query("SELECT password_hash, otp_hash, attempts FROM pending_registrations");
    const stored = (rows as { password_hash: string; otp_hash: string; attempts: number }[])[0]!;
    expect(stored.password_hash).toMatch(/^\$2[aby]\$/); // bcrypt, never plaintext
    expect(stored.password_hash).not.toContain(goodUser.password);
    expect(stored.otp_hash).toMatch(/^[a-f0-9]{64}$/);
    expect(stored.otp_hash).not.toBe(sentCodes[sentCodes.length - 1]!.code);
    expect(stored.attempts).toBe(0);

    const pendingLogin = await login();
    expect(pendingLogin.status).toBe(401);
  });

  it("normalises email case and rejects duplicates with 409", async () => {
    await createUser();
    const dup = await register({ ...goodUser, email: "  JERRY@example.com " });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe("email_taken");
  });

  it("rejects invalid input with per-field 422 messages", async () => {
    const res = await register({ fullName: "J", email: "not-an-email", password: "short" });
    expect(res.status).toBe(422);
    expect(Object.keys(res.body.error.fields).sort()).toEqual(["email", "fullName", "password"]);
  });

  it("does not let a client choose its own role", async () => {
    const start = await register({ ...goodUser, role: "admin" });
    expect(start.status).toBe(202);
    expect((await verifyLatest(goodUser.email)).status).toBe(200);
    const [rows] = await db.query("SELECT role FROM users");
    expect((rows as { role: string }[])[0]!.role).toBe("viewer");
  });

  it("rejects malformed JSON with 400, not a stack trace", async () => {
    const res = await request(app).post("/api/auth/register").set("Content-Type", "application/json").send("{bad json");
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).not.toMatch(/at .*\.ts|node_modules/);
  });
});

describe("login", () => {
  beforeEach(async () => {
    await createUser();
  });

  it("signs in with correct credentials", async () => {
    const res = await login("JERRY@example.com");
    expect(res.status).toBe(200);
    expect(res.body.token).toEqual(expect.any(String));
    const [rows] = await db.query("SELECT last_login_at FROM users");
    expect((rows as { last_login_at: Date | null }[])[0]!.last_login_at).not.toBeNull();
  });

  it("gives the SAME error for wrong password and unknown email (no user enumeration)", async () => {
    const wrong = await request(app).post("/api/auth/login").send({ email: goodUser.email, password: "wrong-password-1" });
    const unknown = await request(app).post("/api/auth/login").send({ email: "nobody@example.com", password: "wrong-password-1" });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body).toEqual(unknown.body);
  });

  it("is not fooled by SQL injection in the email field", async () => {
    for (const email of [`' OR '1'='1`, `jerry@example.com' --`, `"; DROP TABLE users; --`]) {
      const res = await request(app).post("/api/auth/login").send({ email, password: "x" });
      expect([401, 422]).toContain(res.status);
    }
    const [rows] = await db.query("SELECT COUNT(*) AS n FROM users");
    expect((rows as { n: number }[])[0]!.n).toBe(1); // table intact
  });

  it("does not accept a non-string password (type confusion)", async () => {
    const res = await request(app).post("/api/auth/login").send({ email: goodUser.email, password: { $ne: "" } });
    expect(res.status).toBe(422);
  });
});

describe("email verification", () => {
  it("verifies the email, creates the user without a session and allows a later login", async () => {
    await register();
    const res = await verifyLatest(goodUser.email);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ verified: true });
    expect(JSON.stringify(res.body)).not.toMatch(/token|password|hash/i);
    const [users] = await db.query("SELECT email, full_name, role FROM users");
    expect(users).toHaveLength(1);
    expect((users as Array<{ email: string; full_name: string; role: string }>)[0]).toMatchObject({
      email: goodUser.email,
      full_name: goodUser.fullName,
      role: "viewer",
    });
    expect((await login()).status).toBe(200);
    const [pending] = await db.query("SELECT email FROM pending_registrations");
    expect(pending).toHaveLength(0);
  });

  it("rejects incorrect codes and counts attempts without creating an account", async () => {
    await register();
    const res = await verify(goodUser.email, "000000");
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("invalid_verification_code");
    const [users] = await db.query("SELECT id FROM users");
    expect(users).toHaveLength(0);
    const [pending] = await db.query("SELECT attempts FROM pending_registrations");
    expect((pending as { attempts: number }[])[0]!.attempts).toBe(1);
  });

  it("locks a code after five incorrect attempts until it is resent", async () => {
    await register();
    for (let attempt = 0; attempt < 5; attempt++) {
      expect((await verify(goodUser.email, "000000")).status).toBe(400);
    }

    const lockedCode = sentCodes.filter((item) => item.email === goodUser.email).slice(-1)[0]!.code;
    expect((await verify(goodUser.email, lockedCode)).status).toBe(400);

    await request(app).post("/api/auth/resend-verification").send({ email: goodUser.email });
    expect((await verifyLatest(goodUser.email)).status).toBe(200);
  });

  it("resends a fresh code without revealing whether an address has a pending signup", async () => {
    await register();
    const res = await request(app).post("/api/auth/resend-verification").send({ email: goodUser.email });
    expect(res.status).toBe(202);
    expect(res.body).toEqual({ sent: true });
    expect(await verifyLatest(goodUser.email).then((verified) => verified.status)).toBe(200);

    const absent = await request(app).post("/api/auth/resend-verification").send({ email: "nobody@example.com" });
    expect(absent.status).toBe(202);
    expect(absent.body).toEqual({ sent: true });
  });

  it("expires verification codes", async () => {
    await register();
    await db.query("UPDATE pending_registrations SET expires_at = ? WHERE email = ?", [new Date(Date.now() - 1000), goodUser.email]);
    const res = await verifyLatest(goodUser.email);
    expect(res.status).toBe(400);
    const [pending] = await db.query("SELECT email FROM pending_registrations");
    expect(pending).toHaveLength(0);
  });
});

describe("sessions and sign out", () => {
  it("/me needs a valid token", async () => {
    expect((await request(app).get("/api/auth/me")).status).toBe(401);
    expect((await request(app).get("/api/auth/me").set("Authorization", "Bearer garbage")).status).toBe(401);
    expect((await request(app).get("/api/auth/me").set("Authorization", "Basic abc")).status).toBe(401);
  });

  it("returns the user for a valid token", async () => {
    await createUser();
    const { body } = await login();
    const me = await request(app).get("/api/auth/me").set("Authorization", `Bearer ${body.token}`);
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe(goodUser.email);
  });

  it("sign out revokes the token server-side: the SAME token stops working", async () => {
    await createUser();
    const { body } = await login();
    const auth = { Authorization: `Bearer ${body.token}` };
    expect((await request(app).get("/api/auth/me").set(auth)).status).toBe(200);
    expect((await request(app).post("/api/auth/logout").set(auth)).status).toBe(204);
    expect((await request(app).get("/api/auth/me").set(auth)).status).toBe(401);
    expect((await request(app).get("/api/dashboard/summary").set(auth)).status).toBe(401);
  });

  it("signing out one device does not sign out another", async () => {
    await createUser();
    const a = (await login()).body.token;
    const b = (await login()).body.token;
    await request(app).post("/api/auth/logout").set("Authorization", `Bearer ${a}`);
    expect((await request(app).get("/api/auth/me").set("Authorization", `Bearer ${b}`)).status).toBe(200);
  });

  it("rejects tokens signed with another secret, 'none' algorithm, or an expired DB session", async () => {
    await createUser();
    const { body } = await login();
    const decoded = jwt.decode(body.token) as { sid: string; sub: string };

    const forged = jwt.sign({ sid: decoded.sid }, "some-other-secret-some-other-secret-0000", { subject: decoded.sub });
    expect((await request(app).get("/api/auth/me").set("Authorization", `Bearer ${forged}`)).status).toBe(401);

    const none = `${Buffer.from('{"alg":"none","typ":"JWT"}').toString("base64url")}.${Buffer.from(JSON.stringify({ sid: decoded.sid, sub: decoded.sub })).toString("base64url")}.`;
    expect((await request(app).get("/api/auth/me").set("Authorization", `Bearer ${none}`)).status).toBe(401);

    await db.query("UPDATE sessions SET expires_at = ? WHERE id = ?", [new Date(Date.now() - 1000), decoded.sid]);
    expect((await request(app).get("/api/auth/me").set("Authorization", `Bearer ${body.token}`)).status).toBe(401);
  });

  it("deleting a user invalidates their sessions", async () => {
    await createUser();
    const { body } = await login();
    await db.query("DELETE FROM users");
    expect((await request(app).get("/api/auth/me").set("Authorization", `Bearer ${body.token}`)).status).toBe(401);
  });
});

describe("http hardening", () => {
  it("sets security headers and hides the framework", async () => {
    const res = await request(app).get("/api/health");
    expect(res.status).toBe(200);
    expect(res.headers["x-powered-by"]).toBeUndefined();
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
  });

  it("only allows configured CORS origins", async () => {
    const ok = await request(app).get("/api/health").set("Origin", "http://localhost:5173");
    expect(ok.headers["access-control-allow-origin"]).toBe("http://localhost:5173");
    const bad = await request(app).get("/api/health").set("Origin", "https://evil.example");
    expect(bad.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("returns JSON 404 for unknown routes", async () => {
    const res = await request(app).get("/api/nope");
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("not_found");
  });

  it("rate-limits repeated auth attempts when enabled", async () => {
    const s = await setup({ RATE_LIMIT_ENABLED: "true" });
    try {
      let last = 0;
      for (let i = 0; i < 35; i++) {
        last = (await request(s.app).post("/api/auth/login").send({ email: "a@b.co", password: "x" })).status;
      }
      expect(last).toBe(429);
    } finally {
      await s.db.end();
      // the shared test DB was recreated by setup(); re-create for any later test in this file
      ({ app, db, cfg, sentCodes } = await setup());
    }
  });
});

describe("config safety", () => {
  it("refuses to start in production with a weak secret or demo user", async () => {
    const { loadConfig } = await import("../src/config");
    const base = { NODE_ENV: "production", DB_PASSWORD: "x" };
    const withMail = { SMTP_HOST: "smtp.example.com", SMTP_FROM: "AgriSense <no-reply@example.com>" };
    expect(() => loadConfig({ ...base, JWT_SECRET: "short" })).toThrow(/JWT_SECRET/);
    expect(() => loadConfig({ ...base, JWT_SECRET: "replace-me-with-a-long-random-secret-at-least-32-chars" })).toThrow(/JWT_SECRET/);
    expect(() => loadConfig({ ...base, JWT_SECRET: "x".repeat(40), SEED_DEMO_USER: "true" })).toThrow(/SEED_DEMO_USER/);
    expect(() => loadConfig({ ...base, ...withMail, JWT_SECRET: "x".repeat(40) })).not.toThrow();
    expect(() => loadConfig({ ...base, JWT_SECRET: "x".repeat(40) })).toThrow(/SMTP_HOST/);
    expect(() => loadConfig({ ...base, ...withMail, JWT_SECRET: "x".repeat(40), SMTP_USER: "mail-user" })).toThrow(/SMTP_USER/);
    expect(cfg.NODE_ENV).toBe("test");
  });
});
