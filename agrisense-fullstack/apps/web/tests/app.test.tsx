import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it } from "vitest";
import type { DashboardSummary, User, ZoneRisk } from "@agrisense/shared";
import { App } from "../src/App";
import { createServices, type TokenStore } from "../src/api";

const user: User = { id: 1, email: "jerry@example.com", fullName: "Jerry Otana", organisation: "DeKUT", role: "viewer", createdAt: "2026-12-01T00:00:00Z", lastLoginAt: null };

const zone = (id: string, cls: ZoneRisk["riskClass"], score: number): ZoneRisk => ({
  zoneId: id, lat: -0.2 + Number(id.slice(1)) * 0.01, lon: 34.9, croplandFrac: 0.7, riskClass: cls, riskLevel: 1, hazard: cls === "Normal" ? "none" : "drought",
  riskScore: score, droughtScore: score, floodScore: 0, ndviQ10: 0.3, ndviQ50: 0.4, ndviQ90: 0.5, fcZ: -1.2, rainRatio30: 0.6, obsDate: "2026-11-21", targetDate: "2026-12-21",
});
const zones = [zone("Z001", "Severe", 0.9), zone("Z002", "Normal", 0.1)];
const summary: DashboardSummary = {
  run: {
    id: 1, dataSource: "SYNTHETIC (pipeline test only)", isSynthetic: true, pilotArea: "Kericho County",
    runAt: "2026-12-01T00:00:00Z", latestDekad: "2026-11-21", forecastTarget: "2026-12-21", nZones: 2,
    modelAlgorithm: "xgboost", trainingRows: 1200, testRows: 300, testRmse: 0.05, cvPinballLoss: 0.04,
    skillVsClimatology: 0.2, intervalCoverage80: 0.9, eventF1: 0.4,
  },
  riskCounts: { Normal: 1, Watch: 0, Alert: 0, Severe: 1 }, alertCount: 1, zoneCount: 2, topZones: zones,
};

/** A tiny in-memory stand-in for the API. */
function makeBackend(opts: { validTokens?: Set<string>; down?: boolean; failLogout?: boolean } = {}) {
  const valid = opts.validTokens ?? new Set<string>();
  const calls: string[] = [];
  const json = (status: number, body: unknown) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    const path = new URL(url).pathname;
    const method = init?.method ?? "GET";
    calls.push(`${method} ${path}`);
    if (opts.down) throw new TypeError("fetch failed");
    const auth = (init?.headers as Record<string, string> | undefined)?.Authorization?.replace("Bearer ", "");
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (path === "/api/auth/login") {
      if (body.password !== "right-password-1") return json(401, { error: { code: "invalid_credentials", message: "Invalid email or password." } });
      valid.add("tok-1");
      return json(200, { user, token: "tok-1", expiresAt: "2099-01-01T00:00:00Z" });
    }
    if (path === "/api/auth/register") {
      if (body.email === "taken@example.com") return json(409, { error: { code: "email_taken", message: "An account with this email already exists.", fields: { email: "This email is already registered" } } });
      return json(202, { verificationRequired: true, email: body.email.toLowerCase() });
    }
    if (path === "/api/auth/verify-email") return body.code === "123456"
      ? json(200, { verified: true })
      : json(400, { error: { code: "invalid_verification_code", message: "That code is invalid or expired." } });
    if (path === "/api/auth/resend-verification") return json(202, { sent: true });
    if (!auth || !valid.has(auth)) return json(401, { error: { code: "unauthorized", message: "Your session has expired." } });
    if (path === "/api/auth/me") return json(200, { user });
    if (path === "/api/auth/logout") {
      if (opts.failLogout) throw new TypeError("offline");
      valid.delete(auth);
      return json(204, null);
    }
    if (path === "/api/dashboard/summary") return json(200, summary);
    if (path === "/api/dashboard/zones") return json(200, zones);
    if (path === "/api/dashboard/alerts") return json(200, [{ zoneId: "Z001", riskClass: "Severe", hazard: "drought", riskScore: 0.9, smsEn: "AgriSense Z001: Severe", smsSw: "AgriSense Z001: Hatari kubwa" }]);
    if (path.endsWith("/history")) return json(200, [
      { obsDate: "2026-10-21", riskScore: 0.3, riskClass: "Watch", ndviQ50: 0.5 },
      { obsDate: "2026-11-01", riskScore: 0.9, riskClass: "Severe", ndviQ50: 0.4 },
    ]);
    return json(404, { error: { code: "not_found", message: "Not found" } });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls, valid };
}

function memoryTokens(initial: string | null = null): TokenStore & { value: string | null } {
  const s = { value: initial, get: () => s.value, set: (t: string) => void (s.value = t), clear: () => void (s.value = null) };
  return s;
}

function mount(path: string, backend = makeBackend(), tokens = memoryTokens()) {
  const services = createServices({ baseUrl: "http://api.test", tokens, fetchImpl: backend.fetchImpl });
  render(
    <MemoryRouter initialEntries={[path]}>
      <App services={services} />
    </MemoryRouter>,
  );
  return { backend, tokens };
}

beforeEach(() => localStorage.clear());

describe("protected dashboard", () => {
  it("redirects an anonymous visitor from /dashboard to Sign In, without calling the dashboard API", async () => {
    const { backend } = mount("/dashboard");
    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();
    expect(backend.calls.some((c) => c.includes("/dashboard/"))).toBe(false);
  });

  it("treats a stale stored token as signed out", async () => {
    const { tokens } = mount("/dashboard", makeBackend(), memoryTokens("expired-token"));
    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();
    expect(tokens.value).toBeNull();
  });

  it("shows a retry screen (not a false sign-out) when the server is unreachable", async () => {
    const { tokens } = mount("/dashboard", makeBackend({ down: true }), memoryTokens("tok-1"));
    expect(await screen.findByText(/could not reach the server/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /try again/i })).toBeInTheDocument();
    expect(tokens.value).toBe("tok-1"); // the session is kept
  });
});

describe("sign in", () => {
  it("validates before calling the server and focuses the first problem", async () => {
    const { backend } = mount("/signin");
    await userEvent.click(await screen.findByRole("button", { name: "Sign in" }));
    expect(await screen.findByText("Enter your email address")).toBeInTheDocument();
    expect(screen.getByLabelText("Email")).toHaveFocus();
    expect(screen.getByText("Enter your password")).toBeInTheDocument();
    expect(backend.calls).toHaveLength(0);
  });

  it("shows the server's message for a wrong password and stays on the page", async () => {
    mount("/signin");
    await userEvent.type(await screen.findByLabelText("Email"), "jerry@example.com");
    await userEvent.type(screen.getByLabelText("Password"), "wrong-password-1");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Invalid email or password.");
    expect(screen.getByRole("heading", { name: "Sign in" })).toBeInTheDocument();
  });

  it("signs in, stores the token and shows the user's info and dashboard content", async () => {
    const { tokens } = mount("/signin");
    await userEvent.type(await screen.findByLabelText("Email"), "jerry@example.com");
    await userEvent.type(screen.getByLabelText("Password"), "right-password-1");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByRole("heading", { name: "Dashboard" })).toBeInTheDocument();
    expect(tokens.value).toBe("tok-1");
    expect(screen.getByText("Jerry Otana")).toBeInTheDocument();
    expect(screen.getByText("jerry@example.com")).toBeInTheDocument();
    expect(screen.getByText("DeKUT")).toBeInTheDocument();
    expect(await screen.findByText(/demo data/i)).toBeInTheDocument(); // synthetic data is never presented as real
    expect(screen.getByRole("button", { name: /zone Z001: Severe/i })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Model evaluation" })).toBeInTheDocument();
    expect(screen.getByText("xgboost")).toBeInTheDocument();
    expect(screen.getByText("1,200")).toBeInTheDocument();
    expect(await screen.findByRole("img", { name: /median 30-day-ahead NDVI forecast/i })).toBeInTheDocument();
  });

  it("returns to the page the user originally wanted", async () => {
    mount("/dashboard");
    await userEvent.type(await screen.findByLabelText("Email"), "jerry@example.com");
    await userEvent.type(screen.getByLabelText("Password"), "right-password-1");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("heading", { name: "Dashboard" })).toBeInTheDocument();
  });
});

describe("register", () => {
  it("rejects a weak password client-side with a helpful message", async () => {
    mount("/register");
    await userEvent.type(await screen.findByLabelText("Full name"), "Jerry Otana");
    await userEvent.type(screen.getByLabelText("Email"), "jerry@example.com");
    await userEvent.type(screen.getByLabelText("Password"), "short");
    await userEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect(await screen.findByText(/at least 10 characters/i, { selector: ".as-error" })).toBeInTheDocument();
  });

  it("shows a server-side field error for a duplicate email", async () => {
    mount("/register");
    await userEvent.type(await screen.findByLabelText("Full name"), "Jerry Otana");
    await userEvent.type(screen.getByLabelText("Email"), "taken@example.com");
    await userEvent.type(screen.getByLabelText("Password"), "a-long-password-1");
    await userEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect(await screen.findByText("This email is already registered")).toBeInTheDocument();
    expect(screen.getByLabelText("Email")).toHaveAttribute("aria-invalid", "true");
  });

  it("verifies the email then returns to sign in without creating a session", async () => {
    const { tokens, backend } = mount("/register");
    await userEvent.type(await screen.findByLabelText("Full name"), "New Person");
    await userEvent.type(screen.getByLabelText("Email"), "new@example.com");
    await userEvent.type(screen.getByLabelText("Password"), "a-long-password-1");
    await userEvent.click(screen.getByRole("button", { name: "Create account" }));

    expect(await screen.findByRole("heading", { name: "Check your email" })).toBeInTheDocument();
    expect(tokens.value).toBeNull();
    await userEvent.type(screen.getByLabelText("Email verification code"), "123456");
    await userEvent.click(screen.getByRole("button", { name: "Verify email" }));

    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();
    expect(screen.getByLabelText("Email")).toHaveValue("new@example.com");
    expect(screen.getByText("Email verified. You can now sign in.")).toBeInTheDocument();
    expect(tokens.value).toBeNull();
    expect(backend.calls).toContain("POST /api/auth/verify-email");
  });

  it("keeps the user on the code step when the email code is incorrect", async () => {
    mount("/register");
    await userEvent.type(await screen.findByLabelText("Full name"), "New Person");
    await userEvent.type(screen.getByLabelText("Email"), "new@example.com");
    await userEvent.type(screen.getByLabelText("Password"), "a-long-password-1");
    await userEvent.click(screen.getByRole("button", { name: "Create account" }));
    await userEvent.type(await screen.findByLabelText("Email verification code"), "000000");
    await userEvent.click(screen.getByRole("button", { name: "Verify email" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("That code is invalid or expired.");
    expect(screen.getByRole("heading", { name: "Check your email" })).toBeInTheDocument();
  });
});

describe("sign out", () => {
  it("revokes the session on the server, clears the token and locks the dashboard again", async () => {
    const backend = makeBackend({ validTokens: new Set(["tok-1"]) });
    const { tokens } = mount("/dashboard", backend, memoryTokens("tok-1"));
    expect(await screen.findByRole("heading", { name: "Dashboard" })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();
    expect(tokens.value).toBeNull();
    expect(backend.calls).toContain("POST /api/auth/logout");
    expect(backend.valid.has("tok-1")).toBe(false);
  });

  it("still signs the user out locally when the logout request fails (network drops)", async () => {
    const backend = makeBackend({ validTokens: new Set(["tok-1"]), failLogout: true });
    const { tokens } = mount("/dashboard", backend, memoryTokens("tok-1"));
    await screen.findByRole("heading", { name: "Dashboard" });

    await userEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();
    expect(tokens.value).toBeNull();
    await waitFor(() => expect(backend.calls).toContain("POST /api/auth/logout")); // it did try
  });

  it("signs the user out of the UI when any request returns 401 (session revoked elsewhere)", async () => {
    const backend = makeBackend({ validTokens: new Set(["tok-1"]) });
    const { tokens } = mount("/dashboard", backend, memoryTokens("tok-1"));
    const pick = await screen.findByRole("button", { name: /select zone Z002/i }); // wait until the data has loaded
    backend.valid.delete("tok-1"); // revoked on another device
    await userEvent.click(pick); // triggers a history request -> 401
    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();
    expect(tokens.value).toBeNull();
  });
});
