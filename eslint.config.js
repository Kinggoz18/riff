import tseslint from "typescript-eslint";

const NODE_BUILTINS = ["node:*", "fs", "fs/*", "path", "child_process", "os", "stream", "stream/*", "crypto", "http", "https", "net", "zlib", "url", "worker_threads"];
const INFRA = ["better-sqlite3", "drizzle-orm", "drizzle-orm/*", "drizzle-kit", "@aws-sdk/*", "ffmpeg-static", "ffprobe-static"];
const UI = ["next", "next/*", "react", "react/*", "react-dom", "react-dom/*"];

export default tseslint.config(
  { ignores: ["**/node_modules/**", "**/.next/**", "**/dist/**", "**/next-env.d.ts", "docs/**", "playwright-report/**", "test-results/**", ".artifacts/**"] },
  ...tseslint.configs.recommended,
  {
    rules: {
      eqeqeq: ["error", "always"],
      "no-console": ["error", { allow: ["warn", "error"] }],
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
    },
  },
  {
    // Core is domain logic only: no runtime, storage, database, queue or UI code.
    files: ["packages/core/**/*.ts"],
    rules: {
      "no-restricted-imports": ["error", { patterns: [
        { group: NODE_BUILTINS, message: "packages/core has no Node APIs. Put I/O in packages/local behind a core interface." },
        { group: INFRA, message: "packages/core has no database, storage or ffmpeg code. Implement it in packages/local." },
        { group: UI, message: "packages/core has no UI code." },
        { group: ["@riff/local", "@riff/local/*", "@riff/web", "@riff/web/*"], message: "packages/core never depends on other workspaces." },
      ] }],
    },
  },
  {
    files: ["packages/local/**/*.ts"],
    rules: {
      "no-restricted-imports": ["error", { patterns: [
        { group: UI, message: "packages/local has no UI code." },
        { group: ["@riff/web", "@riff/web/*"], message: "packages/local never depends on the app." },
      ] }],
    },
  },
  {
    // The app reaches implementations only through src/composition.ts.
    files: ["apps/web/src/**/*.{ts,tsx}"],
    ignores: ["apps/web/src/composition.ts"],
    rules: {
      "no-restricted-imports": ["error", { patterns: [
        { group: ["@riff/local", "@riff/local/*"], message: "Import implementations from @/composition, never from @riff/local." },
        { group: ["@riff/core/testing"], message: "In-memory fakes are for tests only." },
      ] }],
    },
  },
  {
    files: ["**/*.test.ts", "**/*.test.mjs", "**/e2e/**/*.ts", "scripts/**/*.mjs"],
    rules: { "no-console": "off" },
  },
);
