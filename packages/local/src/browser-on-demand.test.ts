import { expect, it, vi } from "vitest";

const loaded = vi.hoisted(() => ({ browser: false }));
vi.mock("playwright", () => {
  loaded.browser = true;
  return { chromium: {} };
});

// The web server imports the runtime when it starts. The browser library behind layout drawing and face tracking costs it
// tens of megabytes for its whole life, so it is loaded by the job that needs it, never by an import.
it("starts the runtime without loading the browser library", async () => {
  await import("./runtime.js");
  await import("./blocking/render.js");
  await import("./face-track/detector.js");
  expect(loaded.browser).toBe(false);
}, 60_000);
