import { defineConfig } from "vitest/config";

// Runs the real React Native screens through react-native-web in jsdom.
// This checks auth logic, navigation and form behaviour. It does NOT replace testing on a device/emulator (native rendering, keyboard, secure storage).
export default defineConfig({
  resolve: { alias: { "react-native": "react-native-web", "@react-navigation/native-stack": new URL("./tests/native-stack-shim.tsx", import.meta.url).pathname }, extensions: [".web.tsx", ".web.ts", ".tsx", ".ts", ".js", ".mjs"] },
  define: { __DEV__: "true", "process.env.EXPO_PUBLIC_API_URL": JSON.stringify("http://api.test") },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./tests/setup.ts"],
    include: ["tests/**/*.test.tsx"],
    server: { deps: { inline: [/react-native/, /@react-navigation/, /react-native-screens/, /react-native-safe-area-context/, /@agrisense\//] } },
  },
});
