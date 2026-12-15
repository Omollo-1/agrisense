import { createHmac, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import type { RequestHandler } from "express";
import type { RowDataPacket } from "mysql2";
import type { EmailVerificationInput, RegisterInput, User } from "@agrisense/shared";
import type { Config } from "./config";
import type { Db } from "./db";
import { SmtpEmailSender, type VerificationEmailSender } from "./email";
import { HttpError } from "./errors";

interface UserRow extends RowDataPacket {
  id: number;
  email: string;
  full_name: string;
  organisation: string | null;
  password_hash: string;
  role: User["role"];
  created_at: Date;
  last_login_at: Date | null;
}

interface PendingRegistrationRow extends RowDataPacket {
  email: string;
  full_name: string;
  organisation: string | null;
  password_hash: string;
  otp_hash: string;
  expires_at: Date;
  attempts: number;
}

const OTP_LIFETIME_MS = 10 * 60_000;
const OTP_MAX_ATTEMPTS = 5;

function hashOtp(secret: string, email: string, code: string): string {
  return createHmac("sha256", secret).update(`${email}\0${code}`).digest("hex");
}

export function toUser(r: UserRow): User {
  return {
    id: r.id,
    email: r.email,
    fullName: r.full_name,
    organisation: r.organisation,
    role: r.role,
    createdAt: r.created_at.toISOString(),
    lastLoginAt: r.last_login_at ? r.last_login_at.toISOString() : null,
  };
}

export class AuthService {
  private dummyHash: Promise<string> | null = null;

  constructor(
    private readonly db: Db,
    private readonly cfg: Config,
    private readonly emailSender: VerificationEmailSender = new SmtpEmailSender(cfg),
  ) {}

  hash(password: string): Promise<string> {
    return bcrypt.hash(password, this.cfg.BCRYPT_COST);
  }

  async register(input: RegisterInput) {
    const [existing] = await this.db.query<Array<RowDataPacket & { id: number }>>("SELECT id FROM users WHERE email = ? LIMIT 1", [input.email]);
    if (existing.length) {
      throw new HttpError(409, "email_taken", "An account with this email already exists. Try signing in instead.", {
        email: "This email is already registered",
      });
    }

    const hash = await this.hash(input.password);
    await this.createVerification(input.email, input.fullName, input.organisation ?? null, hash);
    return { verificationRequired: true as const, email: input.email };
  }

  async verifyEmail(input: EmailVerificationInput): Promise<void> {
    const connection = await this.db.getConnection();
    let result: "verified" | "invalid" = "invalid";
    try {
      await connection.beginTransaction();
      const [rows] = await connection.query<PendingRegistrationRow[]>(
        "SELECT * FROM pending_registrations WHERE email = ? FOR UPDATE",
        [input.email],
      );
      const pending = rows[0];
      if (!pending) {
        await connection.commit();
      } else if (pending.expires_at.getTime() <= Date.now() || pending.attempts >= OTP_MAX_ATTEMPTS) {
        if (pending.expires_at.getTime() <= Date.now()) {
          await connection.query("DELETE FROM pending_registrations WHERE email = ?", [input.email]);
        }
        await connection.commit();
      } else {
        const expected = Buffer.from(pending.otp_hash, "hex");
        const supplied = Buffer.from(hashOtp(this.cfg.JWT_SECRET, input.email, input.code), "hex");
        if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) {
          await connection.query("UPDATE pending_registrations SET attempts = attempts + 1 WHERE email = ?", [input.email]);
          await connection.commit();
        } else {
          await connection.query(
            "INSERT INTO users (email, full_name, organisation, password_hash) VALUES (?, ?, ?, ?)",
            [pending.email, pending.full_name, pending.organisation, pending.password_hash],
          );
          await connection.query("DELETE FROM pending_registrations WHERE email = ?", [input.email]);
          await connection.commit();
          result = "verified";
        }
      }
    } catch (err) {
      await connection.rollback();
      if ((err as { code?: string }).code === "ER_DUP_ENTRY") {
        throw new HttpError(409, "email_taken", "An account with this email already exists. Try signing in instead.");
      }
      throw err;
    } finally {
      connection.release();
    }
    if (result !== "verified") {
      throw new HttpError(400, "invalid_verification_code", "That code is invalid or expired. Request a new code and try again.");
    }
  }

  async resendVerification(email: string): Promise<void> {
    const [rows] = await this.db.query<Array<RowDataPacket & { email: string }>>(
      "SELECT email FROM pending_registrations WHERE email = ? LIMIT 1",
      [email],
    );
    if (!rows.length) return;

    await this.sendVerificationCode(email);
  }

  async login(email: string, password: string, userAgent?: string) {
    const [rows] = await this.db.query<UserRow[]>("SELECT * FROM users WHERE email = ? LIMIT 1", [email]);
    const row = rows[0];
    // Always run one bcrypt comparison, even for unknown emails, so response time does not reveal which emails exist.
    const ok = await bcrypt.compare(password, row ? row.password_hash : await this.getDummyHash());
    if (!row || !ok) throw new HttpError(401, "invalid_credentials", "Invalid email or password.");
    await this.db.query("UPDATE users SET last_login_at = ? WHERE id = ?", [new Date(), row.id]);
    return this.startSession(row.id, userAgent);
  }

  private getDummyHash(): Promise<string> {
    this.dummyHash ??= bcrypt.hash(randomUUID(), this.cfg.BCRYPT_COST);
    return this.dummyHash;
  }

  private async createVerification(email: string, fullName: string, organisation: string | null, passwordHash: string): Promise<void> {
    await this.db.query("DELETE FROM pending_registrations WHERE expires_at <= ?", [new Date()]);
    const code = String(randomInt(100_000, 1_000_000));
    const expiresAt = new Date(Date.now() + OTP_LIFETIME_MS);
    await this.db.query(
      `INSERT INTO pending_registrations (email, full_name, organisation, password_hash, otp_hash, expires_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE otp_hash = VALUES(otp_hash), expires_at = VALUES(expires_at), attempts = 0`,
      [email, fullName, organisation, passwordHash, hashOtp(this.cfg.JWT_SECRET, email, code), expiresAt],
    );
    await this.emailSender.sendVerificationCode(email, code);
  }

  private async sendVerificationCode(email: string): Promise<void> {
    const code = String(randomInt(100_000, 1_000_000));
    const expiresAt = new Date(Date.now() + OTP_LIFETIME_MS);
    await this.db.query(
      "UPDATE pending_registrations SET otp_hash = ?, expires_at = ?, attempts = 0 WHERE email = ?",
      [hashOtp(this.cfg.JWT_SECRET, email, code), expiresAt, email],
    );
    await this.emailSender.sendVerificationCode(email, code);
  }

  private async startSession(userId: number, userAgent?: string) {
    const sid = randomUUID();
    const expiresAt = new Date(Date.now() + this.cfg.SESSION_HOURS * 3600_000);
    await this.db.query("INSERT INTO sessions (id, user_id, expires_at, user_agent) VALUES (?, ?, ?, ?)", [
      sid,
      userId,
      expiresAt,
      userAgent ? userAgent.slice(0, 255) : null,
    ]);
    const token = jwt.sign({ sid }, this.cfg.JWT_SECRET, {
      algorithm: "HS256",
      subject: String(userId),
      expiresIn: Math.floor(this.cfg.SESSION_HOURS * 3600),
    });
    const [rows] = await this.db.query<UserRow[]>("SELECT * FROM users WHERE id = ?", [userId]);
    return { user: toUser(rows[0]!), token, expiresAt: expiresAt.toISOString() };
  }

  /** Verify signature, expiry AND that the session has not been revoked (signed out). */
  async authenticate(token: string): Promise<{ user: User; sid: string } | null> {
    let payload: jwt.JwtPayload;
    try {
      const p = jwt.verify(token, this.cfg.JWT_SECRET, { algorithms: ["HS256"] });
      if (typeof p === "string") return null;
      payload = p;
    } catch {
      return null;
    }
    const sid = payload.sid as unknown;
    if (typeof sid !== "string" || !payload.sub) return null;
    const [rows] = await this.db.query<UserRow[]>(
      `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.id = ? AND s.user_id = ? AND s.revoked_at IS NULL AND s.expires_at > ? LIMIT 1`,
      [sid, payload.sub, new Date()],
    );
    const row = rows[0];
    return row ? { user: toUser(row), sid } : null;
  }

  async revoke(sid: string): Promise<void> {
    await this.db.query("UPDATE sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL", [new Date(), sid]);
  }
}

declare module "express-serve-static-core" {
  interface Request {
    auth?: { user: User; sid: string };
  }
}

export function requireAuth(auth: AuthService): RequestHandler {
  return async (req, _res, next) => {
    const header = req.headers.authorization ?? "";
    const m = /^Bearer\s+(\S+)$/i.exec(header);
    if (!m) throw new HttpError(401, "unauthorized", "Please sign in to continue.");
    const result = await auth.authenticate(m[1]!);
    if (!result) throw new HttpError(401, "unauthorized", "Your session has expired. Please sign in again.");
    req.auth = result;
    next();
  };
}
