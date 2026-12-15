import { createApiClient, type ApiClient } from "@agrisense/shared";

/**
 * Where the session token lives. localStorage keeps people signed in across tabs and restarts.
 * Trade-off: any XSS could read it. Mitigations: strict CSP (see public/staticwebapp.config.json), no
 * dangerouslySetInnerHTML anywhere, 8-hour tokens, and sign-out revokes the token on the server.
 */
export interface TokenStore {
  get(): string | null;
  set(token: string): void;
  clear(): void;
}

const KEY = "agrisense.token";

export const localTokenStore: TokenStore = {
  get() {
    try {
      return localStorage.getItem(KEY);
    } catch {
      return null; // storage blocked (private mode): the user simply has to sign in each visit
    }
  },
  set(token) {
    try {
      localStorage.setItem(KEY, token);
    } catch {
      /* ignore */
    }
  },
  clear() {
    try {
      localStorage.removeItem(KEY);
    } catch {
      /* ignore */
    }
  },
};

export interface Services {
  api: ApiClient;
  tokens: TokenStore;
  /** The auth provider registers itself here so a 401 anywhere signs the user out of the UI. */
  setUnauthorizedHandler(fn: () => void): void;
}

export function createServices(opts: { baseUrl: string; tokens?: TokenStore; fetchImpl?: typeof fetch }): Services {
  const tokens = opts.tokens ?? localTokenStore;
  let onUnauthorized: () => void = () => {};
  const api = createApiClient({
    baseUrl: opts.baseUrl,
    getToken: () => tokens.get(),
    onUnauthorized: () => onUnauthorized(),
    ...(opts.fetchImpl ? { fetchImpl: opts.fetchImpl } : {}),
  });
  return { api, tokens, setUnauthorizedHandler: (fn) => (onUnauthorized = fn) };
}

export const API_URL: string = import.meta.env.VITE_API_URL ?? "http://localhost:4000";
