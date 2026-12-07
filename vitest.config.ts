import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
export default defineConfig({
  oxc: { jsx: { runtime: "automatic" } },
  resolve: { alias: { "@": fileURLToPath(new URL("./apps/web/src", import.meta.url)) } },
  test: {
    include: ["packages/**/*.test.ts", "apps/web/src/**/*.test.{ts,tsx}", "scripts/**/*.test.mjs"],
    globalSetup: ["scripts/test-setup.mjs"],
    env: { RIFF_FAKE_PROVIDER: "1", RIFF_PUBLIC_DIR: fileURLToPath(new URL("./apps/web/public", import.meta.url)) },
  },
});
