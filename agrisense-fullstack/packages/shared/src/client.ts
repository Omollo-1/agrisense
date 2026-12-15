import type {
  AlertMessage,
  ApiErrorBody,
  AuthResponse,
  DashboardSummary,
  HistoryPoint,
  User,
  VerificationNotice,
  ZoneRisk,
} from "./types";
import type { EmailVerificationInput, LoginInput, RegisterInput, ResendVerificationInput } from "./schemas";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fields: Record<string, string>;

  constructor(status: number, code: string, message: string, fields: Record<string, string> = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

export interface ApiClientOptions {
  /** e.g. "http://localhost:4000". No trailing slash needed. */
  baseUrl: string;
  /** Called before every request; return the current token or null. */
  getToken: () => string | null | Promise<string | null>;
  /** Called when the server answers 401 to an authenticated request (token expired or revoked). */
  onUnauthorized?: () => void;
  /** Injectable for tests. Defaults to the global fetch. */
  fetchImpl?: typeof fetch;
  /** Abort a request after this many milliseconds. Default 15000. */
  timeoutMs?: number;
}

export function createApiClient(opts: ApiClientOptions) {
  const base = opts.baseUrl.replace(/\/+$/, "");
  const doFetch = opts.fetchImpl ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const timeoutMs = opts.timeoutMs ?? 15000;

  async function request<T>(method: string, path: string, body?: unknown, auth = true): Promise<T> {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    let sentToken = false;
    if (auth) {
      const token = await opts.getToken();
      if (token) {
        headers.Authorization = `Bearer ${token}`;
        sentToken = true;
      }
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res: Response;
    try {
      res = await doFetch(`${base}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (err) {
      const aborted = err instanceof Error && err.name === "AbortError";
      throw new ApiError(0, aborted ? "timeout" : "network", aborted ? "The request timed out. Check your connection and try again." : "Cannot reach the server. Check your connection and try again.");
    } finally {
      clearTimeout(timer);
    }

    if (res.status === 204) return undefined as T;

    let payload: unknown = null;
    try {
      payload = await res.json();
    } catch {
      /* non-JSON body */
    }

    if (!res.ok) {
      const e = (payload as ApiErrorBody | null)?.error;
      if (res.status === 401 && sentToken) opts.onUnauthorized?.();
      throw new ApiError(res.status, e?.code ?? "error", e?.message ?? `Request failed (${res.status})`, e?.fields ?? {});
    }
    return payload as T;
  }

  return {
    register: (input: RegisterInput) => request<VerificationNotice>("POST", "/api/auth/register", input, false),
    verifyEmail: (input: EmailVerificationInput) => request<{ verified: true }>("POST", "/api/auth/verify-email", input, false),
    resendVerification: (input: ResendVerificationInput) => request<{ sent: true }>("POST", "/api/auth/resend-verification", input, false),
    login: (input: LoginInput) => request<AuthResponse>("POST", "/api/auth/login", input, false),
    logout: () => request<void>("POST", "/api/auth/logout"),
    me: () => request<{ user: User }>("GET", "/api/auth/me"),
    summary: () => request<DashboardSummary>("GET", "/api/dashboard/summary"),
    zones: () => request<ZoneRisk[]>("GET", "/api/dashboard/zones"),
    zoneHistory: (zoneId: string, limit = 60) =>
      request<HistoryPoint[]>("GET", `/api/dashboard/zones/${encodeURIComponent(zoneId)}/history?limit=${limit}`),
    alerts: () => request<AlertMessage[]>("GET", "/api/dashboard/alerts"),
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
