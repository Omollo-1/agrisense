import { describe, expect, it, vi } from "vitest";
import { ApiError, createApiClient, emailVerificationSchema, fieldErrors, formatDate, loginSchema, registerSchema } from "../src";

describe("registerSchema", () => {
  const ok = { fullName: "Jerry Otana", email: "  Jerry@Example.COM ", password: "longenough123" };

  it("normalises the email and accepts a valid payload", () => {
    const r = registerSchema.parse(ok);
    expect(r.email).toBe("jerry@example.com");
    expect(r.organisation).toBeUndefined();
  });

  it("rejects short, digit-less and over-long passwords", () => {
    expect(registerSchema.safeParse({ ...ok, password: "short1" }).success).toBe(false);
    expect(registerSchema.safeParse({ ...ok, password: "onlylettersnodigits" }).success).toBe(false);
    expect(registerSchema.safeParse({ ...ok, password: "a1".repeat(40) }).success).toBe(false);
    // 30 emoji = 120 bytes: under 72 characters but over 72 bytes, bcrypt would truncate it silently
    expect(registerSchema.safeParse({ ...ok, password: "1a" + "😀".repeat(30) }).success).toBe(false);
  });

  it("returns per-field messages for forms", () => {
    const r = registerSchema.safeParse({ fullName: "J", email: "nope", password: "x" });
    expect(r.success).toBe(false);
    if (!r.success) {
      const f = fieldErrors(r.error);
      expect(Object.keys(f).sort()).toEqual(["email", "fullName", "password"]);
    }
  });
});

describe("loginSchema", () => {
  it("does not enforce the password policy", () => {
    expect(loginSchema.safeParse({ email: "a@b.co", password: "x" }).success).toBe(true);
  });
});

describe("emailVerificationSchema", () => {
  it("accepts only six-digit codes and normalises the email", () => {
    expect(emailVerificationSchema.parse({ email: "  User@Example.com ", code: "123456" })).toEqual({
      email: "user@example.com",
      code: "123456",
    });
    expect(emailVerificationSchema.safeParse({ email: "user@example.com", code: "12345" }).success).toBe(false);
    expect(emailVerificationSchema.safeParse({ email: "user@example.com", code: "12a456" }).success).toBe(false);
  });
});

describe("api client", () => {
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

  it("sends the bearer token and parses JSON", async () => {
    const fetchImpl = vi.fn(async () => json(200, { user: { id: 1 } }));
    const c = createApiClient({ baseUrl: "http://x/", getToken: () => "tok", fetchImpl: fetchImpl as unknown as typeof fetch });
    await c.me();
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://x/api/auth/me");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer tok");
  });

  it("does not send the token to register/login", async () => {
    const fetchImpl = vi.fn(async () => json(200, {}));
    const c = createApiClient({ baseUrl: "http://x", getToken: () => "tok", fetchImpl: fetchImpl as unknown as typeof fetch });
    await c.login({ email: "a@b.co", password: "p" });
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined();
  });

  it("sends registration and verification without an authorization token", async () => {
    const fetchImpl = vi.fn(async () => json(202, {}));
    const c = createApiClient({ baseUrl: "http://x", getToken: () => "tok", fetchImpl: fetchImpl as unknown as typeof fetch });
    await c.register({ fullName: "Test User", email: "a@b.co", password: "password1234" });
    await c.verifyEmail({ email: "a@b.co", code: "123456" });
    await c.resendVerification({ email: "a@b.co" });

    expect(fetchImpl.mock.calls.map((call) => (call as unknown as [string])[0])).toEqual([
      "http://x/api/auth/register",
      "http://x/api/auth/verify-email",
      "http://x/api/auth/resend-verification",
    ]);
    for (const [, init] of fetchImpl.mock.calls as unknown as Array<[string, RequestInit]>) {
      expect((init.headers as Record<string, string>).Authorization).toBeUndefined();
    }
  });

  it("raises ApiError with field messages and fires onUnauthorized only for authenticated 401s", async () => {
    const onUnauthorized = vi.fn();
    const fetchImpl = vi.fn(async () => json(401, { error: { code: "unauthorized", message: "Session expired" } }));
    const c = createApiClient({ baseUrl: "http://x", getToken: () => "tok", onUnauthorized, fetchImpl: fetchImpl as unknown as typeof fetch });
    await expect(c.me()).rejects.toMatchObject({ status: 401, code: "unauthorized" });
    expect(onUnauthorized).toHaveBeenCalledTimes(1);

    // wrong password at sign-in must NOT look like an expired session
    await expect(c.login({ email: "a@b.co", password: "p" })).rejects.toBeInstanceOf(ApiError);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it("maps network failures to a friendly ApiError", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    const c = createApiClient({ baseUrl: "http://x", getToken: () => null, fetchImpl: fetchImpl as unknown as typeof fetch });
    await expect(c.summary()).rejects.toMatchObject({ code: "network", status: 0 });
  });

  it("encodes zone ids in paths", async () => {
    const fetchImpl = vi.fn(async () => json(200, []));
    const c = createApiClient({ baseUrl: "http://x", getToken: () => null, fetchImpl: fetchImpl as unknown as typeof fetch });
    await c.zoneHistory("Z/../1", 10);
    expect((fetchImpl.mock.calls[0] as unknown as [string])[0]).toBe("http://x/api/dashboard/zones/Z%2F..%2F1/history?limit=10");
  });
});

describe("format", () => {
  it("formats date-only values without timezone drift", () => {
    expect(formatDate("2026-12-01")).toBe("1 Dec 2026");
    expect(formatDate(null)).toBe("n/a");
    expect(formatDate("garbage")).toBe("n/a");
  });
});
