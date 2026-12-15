import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { ApiError, type EmailVerificationInput, type LoginInput, type RegisterInput, type ResendVerificationInput, type User, type VerificationNotice } from "@agrisense/shared";
import type { Services } from "../api";

/** loading = reading the stored token / validating it; unreachable = token held but server not reachable. */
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
  const [status, setStatus] = useState<AuthStatus>("loading");
  const [attempt, setAttempt] = useState(0);

  const clearSession = useCallback(async () => {
    await tokens.clear();
    setUser(null);
    setStatus("anonymous");
  }, [tokens]);

  useEffect(() => {
    services.setUnauthorizedHandler(() => void clearSession());
  }, [services, clearSession]);

  // On launch: read the keychain token and confirm it with the server before showing anything private.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      setStatus("loading");
      const token = await tokens.get();
      if (cancelled) return;
      if (!token) {
        setStatus("anonymous");
        return;
      }
      try {
        const { user } = await api.me();
        if (cancelled) return;
        setUser(user);
        setStatus("authenticated");
      } catch (err) {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 401) await clearSession();
        else setStatus("unreachable");
      }
    })();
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
        await tokens.set(res.token);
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
          await api.logout(); // revoke on the server
        } catch {
          /* offline: still sign out locally */
        }
        await clearSession();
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
