import { Platform } from "react-native";
import * as SecureStore from "expo-secure-store";
import { createApiClient, type ApiClient } from "@agrisense/shared";

/** Token storage is async on mobile. It lives in the OS keychain (iOS) / Keystore-backed storage (Android). */
export interface TokenStore {
  get(): Promise<string | null>;
  set(token: string): Promise<void>;
  clear(): Promise<void>;
}

const KEY = "agrisense.token";

export const secureTokenStore: TokenStore = {
  async get() {
    try {
      return await SecureStore.getItemAsync(KEY);
    } catch {
      return null;
    }
  },
  async set(token) {
    await SecureStore.setItemAsync(KEY, token);
  },
  async clear() {
    try {
      await SecureStore.deleteItemAsync(KEY);
    } catch {
      /* nothing stored */
    }
  },
};

export interface Services {
  api: ApiClient;
  tokens: TokenStore;
  setUnauthorizedHandler(fn: () => void): void;
}

export function createServices(opts: { baseUrl: string; tokens?: TokenStore; fetchImpl?: typeof fetch }): Services {
  const tokens = opts.tokens ?? secureTokenStore;
  let onUnauthorized: () => void = () => {};
  const api = createApiClient({
    baseUrl: opts.baseUrl,
    getToken: () => tokens.get(),
    onUnauthorized: () => onUnauthorized(),
    ...(opts.fetchImpl ? { fetchImpl: opts.fetchImpl } : {}),
  });
  return { api, tokens, setUnauthorizedHandler: (fn) => (onUnauthorized = fn) };
}

/**
 * API origin. Set EXPO_PUBLIC_API_URL when building. The default points at a dev API on your computer:
 * the Android emulator reaches the host at 10.0.2.2, the iOS simulator at localhost.
 */
export const API_URL: string = process.env.EXPO_PUBLIC_API_URL ?? (Platform.OS === "android" ? "http://10.0.2.2:4000" : "http://localhost:4000");
