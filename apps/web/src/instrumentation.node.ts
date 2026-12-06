import { startAppWorker } from "./composition.js";

export function start(): void {
  if (process.env.NODE_ENV === "production" && process.env.RIFF_BUILD_FIXTURES !== "1" && (process.env.RIFF_E2E === "1" || process.env.RIFF_FAKE_PROVIDER === "1")) {
    console.error("Test providers are unavailable in this production build. Start with saved provider keys.");
    process.exit(1);
  }
  startAppWorker();
}
