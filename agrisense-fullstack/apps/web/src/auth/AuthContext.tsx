import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { ApiError, type EmailVerificationInput, type LoginInput, type RegisterInput, type ResendVerificationInput, type User, type VerificationNotice } from "@agrisense/shared";
import type { Services } from "../api";

/** unreachable = we hold a token but the server could not be reached to confirm it. */
export type AuthStatus = "loading" | "authenticated" | "anonymous" | "unreachable";

interface AuthValue {
  status: AuthStatus;
  user: User | null;
  services: Services;
  signIn(input: LoginInput): Promise<void>;
  register(input: RegisterInput): Promise<VerificationNotice>;
  verifyEmail(input: EmailVerificationInput): Promise<void>;
  resendVerification(input: ResendVerificationInput): Promise<void>;
  signOut(): Promise<void>;
  retry(): void;
}

const Ctx = createContext<AuthValue | null>(null);

export function AuthProvider({ services, children }: { services: Services; children: ReactNode }) {
  const { api, tokens } = services;
  const [user, setUser] = useState<User | null>(null);
  const [status, setStatus] = useState<AuthStatus>(() => (tokens.get() ? "loading" : "anonymous"));
  const [attempt, setAttempt] = useState(0);

  const clearSession = useCallback(() => {
    tokens.clear();
    setUser(null);
    setStatus("anonymous");
  }, [tokens]);

  // A 401 from any request means the session ended (expired or revoked): drop it.
  useEffect(() => {
    services.setUnauthorizedHandler(clearSession);
  }, [services, clearSession]);

  // Validate a stored token on first load, so a stale token never shows protected content.
  useEffect(() => {
    if (!tokens.get()) {
      setStatus("anonymous");
      return;
    }
    let cancelled = false;
    setStatus("loading");
    api
      .me()
      .then(({ user }) => {
        if (cancelled) return;
        setUser(user);
        setStatus("authenticated");
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 401) clearSession();
        else setStatus("unreachable");
      });
    return () => {
      cancelled = true;
    };
  }, [api, tokens, clearSession, attempt]);

  const value = useMemo<AuthValue>(
    () => ({
      status,
      user,
      services,
      async signIn(input) {
        const res = await api.login(input);
        tokens.set(res.token);
        setUser(res.user);
        setStatus("authenticated");
      },
      register: (input) => api.register(input),
      async verifyEmail(input) {
        await api.verifyEmail(input);
      },
      async resendVerification(input) {
        await api.resendVerification(input);
      },
      async signOut() {
        try {
          await api.logout(); // revokes the token on the server
        } catch {
          /* even if the server is unreachable, the user must be signed out locally */
        }
        clearSession();
      },
      retry: () => setAttempt((n) => n + 1),
    }),
    [status, user, services, api, tokens, clearSession],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthValue {
  const v = useContext(Ctx);
  if (!v) throw new Error("useAuth must be used inside <AuthProvider>");
  return v;
}
