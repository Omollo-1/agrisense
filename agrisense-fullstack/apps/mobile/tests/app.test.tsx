/// <reference lib="dom" />
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import type { DashboardSummary, User, ZoneRisk } from "@agrisense/shared";
import App from "../App";
import { createServices, type TokenStore } from "../src/api";

const user: User = { id: 1, email: "jerry@example.com", fullName: "Jerry Otana", organisation: "DeKUT", role: "viewer", createdAt: "2026-12-01T00:00:00Z", lastLoginAt: null };
const zone = (id: string, cls: ZoneRisk["riskClass"], score: number): ZoneRisk => ({
  zoneId: id, lat: -0.2, lon: 34.9, croplandFrac: 0.7, riskClass: cls, riskLevel: 1, hazard: cls === "Normal" ? "none" : "drought", riskScore: score, droughtScore: score, floodScore: 0,
  ndviQ10: 0.3, ndviQ50: 0.4, ndviQ90: 0.5, fcZ: -1.2, rainRatio30: 0.6, obsDate: "2026-11-21", targetDate: "2026-12-21",
});
const zones = [zone("Z001", "Severe", 0.9), zone("Z002", "Normal", 0.1)];
const summary: DashboardSummary = {
  run: {
    id: 1, dataSource: "SYNTHETIC", isSynthetic: true, pilotArea: "Synthetic demo area",
    runAt: "2026-12-01T00:00:00Z", latestDekad: "2026-11-21", forecastTarget: "2026-12-21", nZones: 2,
    modelAlgorithm: "unknown", trainingRows: null, testRows: null, testRmse: null, cvPinballLoss: null,
    skillVsClimatology: 0.2, intervalCoverage80: 0.9, eventF1: 0.4,
  },
  riskCounts: { Normal: 1, Watch: 0, Alert: 0, Severe: 1 }, alertCount: 1, zoneCount: 2, topZones: zones,
};

function backend(validTokens = new Set<string>(), opts: { down?: boolean } = {}) {
  const calls: string[] = [];
  let accountUser = user;
  const json = (status: number, body: unknown) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    const path = new URL(url).pathname;
    calls.push(`${init?.method ?? "GET"} ${path}`);
    if (opts.down) throw new TypeError("fetch failed");
    const auth = (init?.headers as Record<string, string> | undefined)?.Authorization?.replace("Bearer ", "");
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (path === "/api/auth/login") {
      if (body.password !== "right-password-1") return json(401, { error: { code: "invalid_credentials", message: "Invalid email or password." } });
      validTokens.add("tok-1");
      return json(200, { user: accountUser, token: "tok-1", expiresAt: "2099-01-01T00:00:00Z" });
    }
    if (path === "/api/auth/register") {
      if (body.email === "taken@example.com") return json(409, { error: { code: "email_taken", message: "An account with this email already exists.", fields: { email: "This email is already registered" } } });
      accountUser = { ...user, fullName: body.fullName, email: body.email.toLowerCase() };
      return json(202, { verificationRequired: true, email: body.email.toLowerCase() });
    }
    if (path === "/api/auth/verify-email") return body.code === "123456"
      ? json(200, { verified: true })
      : json(400, { error: { code: "invalid_verification_code", message: "That code is invalid or expired." } });
    if (path === "/api/auth/resend-verification") return json(202, { sent: true });
    if (!auth || !validTokens.has(auth)) return json(401, { error: { code: "unauthorized", message: "Session expired" } });
    if (path === "/api/auth/me") return json(200, { user: accountUser });
    if (path === "/api/auth/logout") {
      validTokens.delete(auth);
      return json(204, null);
    }
    if (path === "/api/dashboard/summary") return json(200, summary);
    if (path === "/api/dashboard/zones") return json(200, zones);
    if (path === "/api/dashboard/alerts") return json(200, [{ zoneId: "Z001", riskClass: "Severe", hazard: "drought", riskScore: 0.9, smsEn: "AgriSense Z001: Severe", smsSw: "AgriSense Z001: Hatari kubwa" }]);
    if (path.endsWith("/history")) return json(200, [{ obsDate: "2026-10-21", riskScore: 0.3, riskClass: "Watch", ndviQ50: 0.5 }, { obsDate: "2026-11-01", riskScore: 0.9, riskClass: "Severe", ndviQ50: 0.4 }]);
    return json(404, { error: { code: "not_found", message: "Not found" } });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls, validTokens };
}

function memoryTokens(initial: string | null = null): TokenStore & { value: string | null } {
  const s = { value: initial, get: async () => s.value, set: async (t: string) => void (s.value = t), clear: async () => void (s.value = null) };
  return s;
}

function mount(b = backend(), tokens = memoryTokens()) {
  const services = createServices({ baseUrl: "http://api.test", tokens, fetchImpl: b.fetchImpl });
  render(<App services={services} />);
  return { b, tokens };
}

const field = (label: string) => screen.getByLabelText(label, { selector: "input" });

beforeEach(() => {
  document.body.innerHTML = "";
});

describe("mobile auth flow (react-native-web)", () => {
  it("shows Sign In when there is no stored token, and never calls the dashboard API", async () => {
    const { b } = mount();
    expect(await screen.findByTestId("signin-submit")).toBeInTheDocument();
    expect(b.calls.some((c) => c.includes("/dashboard/"))).toBe(false);
  });

  it("validates before calling the server", async () => {
    const { b } = mount();
    await userEvent.click(await screen.findByTestId("signin-submit"));
    expect(await screen.findByText("Enter your email address")).toBeInTheDocument();
    expect(b.calls).toHaveLength(0);
  });

  it("shows the server's message for a wrong password", async () => {
    mount();
    await screen.findByTestId("signin-submit");
    await userEvent.type(field("Email"), "jerry@example.com");
    await userEvent.type(field("Password"), "wrong-password-1");
    await userEvent.click(screen.getByTestId("signin-submit"));
    expect((await screen.findAllByText("Invalid email or password.")).length).toBeGreaterThan(0);
  });

  it("signs in, stores the token, and shows user info and dashboard content (protected screen)", async () => {
    const { tokens } = mount();
    await screen.findByTestId("signin-submit");
    await userEvent.type(field("Email"), "jerry@example.com");
    await userEvent.type(field("Password"), "right-password-1");
    await userEvent.click(screen.getByTestId("signin-submit"));
    expect(await screen.findByText("Jerry Otana")).toBeInTheDocument();
    expect(screen.getByText("jerry@example.com")).toBeInTheDocument();
    expect(tokens.value).toBe("tok-1");
    expect(await screen.findByText(/Demo data\./)).toBeInTheDocument();
    expect(screen.getByLabelText(/Zone Z001, Severe/)).toBeInTheDocument();
  });

  it("restores a valid stored session on launch", async () => {
    mount(backend(new Set(["tok-1"])), memoryTokens("tok-1"));
    expect(await screen.findByText("Jerry Otana")).toBeInTheDocument();
  });

  it("drops a stale stored token and shows Sign In", async () => {
    const { tokens } = mount(backend(), memoryTokens("stale"));
    expect(await screen.findByTestId("signin-submit")).toBeInTheDocument();
    await waitFor(() => expect(tokens.value).toBeNull());
  });

  it("offers a retry (and keeps the session) when the server is unreachable at launch", async () => {
    const { tokens } = mount(backend(new Set(), { down: true }), memoryTokens("tok-1"));
    expect(await screen.findByText(/could not reach the server/i)).toBeInTheDocument();
    expect(tokens.value).toBe("tok-1");
  });

  it("registration shows a server-side field error for a duplicate email", async () => {
    mount();
    await userEvent.click(await screen.findByLabelText("Create an account"));
    await userEvent.type(await screen.findByLabelText("Full name", { selector: "input" }), "Jerry Otana");
    await userEvent.type(field("Email"), "taken@example.com");
    await userEvent.type(field("Password"), "a-long-password-1");
    await userEvent.click(screen.getByTestId("register-submit"));
    expect(await screen.findByText("This email is already registered")).toBeInTheDocument();
  });

  it("verifies a new account and returns to sign in before creating a session", async () => {
    const { tokens } = mount();
    await userEvent.click(await screen.findByLabelText("Create an account"));
    await userEvent.type(await screen.findByLabelText("Full name", { selector: "input" }), "New Person");
    await userEvent.type(field("Email"), "new@example.com");
    await userEvent.type(field("Password"), "a-long-password-1");
    await userEvent.click(screen.getByTestId("register-submit"));

    expect(await screen.findByTestId("verify-email-submit")).toBeInTheDocument();
    await userEvent.type(field("Email verification code"), "123456");
    await userEvent.click(screen.getByTestId("verify-email-submit"));
    expect(await screen.findByTestId("signin-submit")).toBeInTheDocument();
    expect(field("Email")).toHaveValue("new@example.com");
    expect(tokens.value).toBeNull();

    await userEvent.type(field("Password"), "right-password-1");
    await userEvent.click(screen.getByTestId("signin-submit"));
    expect(await screen.findByText("New Person")).toBeInTheDocument();
    expect(tokens.value).toBe("tok-1");
  });

  it("sign out revokes the session on the server, clears the token and removes the protected screen", async () => {
    const b = backend(new Set(["tok-1"]));
    const { tokens } = mount(b, memoryTokens("tok-1"));
    await screen.findByText("Jerry Otana");
    await userEvent.click(screen.getByTestId("signout"));
    expect(await screen.findByTestId("signin-submit")).toBeInTheDocument();
    expect(tokens.value).toBeNull();
    expect(b.calls).toContain("POST /api/auth/logout");
    expect(b.validTokens.has("tok-1")).toBe(false);
    expect(screen.queryByText("Jerry Otana")).not.toBeInTheDocument();
  });
});
