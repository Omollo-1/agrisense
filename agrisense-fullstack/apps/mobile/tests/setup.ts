import "@testing-library/jest-dom/vitest";
import { vi } from "vitest";

// Native-only modules are replaced; the app injects its own token store in tests anyway.
vi.mock("expo-secure-store", () => ({ getItemAsync: async () => null, setItemAsync: async () => {}, deleteItemAsync: async () => {} }));
vi.mock("expo-status-bar", () => ({ StatusBar: () => null }));

// Safe-area insets are a native concern; tests use zero insets.
vi.mock("react-native-safe-area-context", () => ({
  SafeAreaProvider: ({ children }: any) => children,
  SafeAreaView: ({ children }: any) => children,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
