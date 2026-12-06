import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearProviderCache, createProviderClient } from "@riff/core";
import { setFakeJobStoreFactory } from "@riff/core/testing";
import { bindFakeJobStore } from "./fake-store.js";

const dirs: string[] = [];
afterEach(() => {
  clearProviderCache();
  setFakeJobStoreFactory(null);
  vi.unstubAllEnvs();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("fake job file store", () => {
  it("reloads a submitted job after the in-process cache is cleared", async () => {
    const dir = mkdtempSync(join(tmpdir(), "riff-fake-store-"));
    dirs.push(dir);
    bindFakeJobStore(dir);
    const a = createProviderClient({ key: "fake-token", kind: "replicate" });
    const started = await a.submit({ version: "v1", input: { prompt: "ok", scenario: "restart-mid-job" } });
    expect((await a.getPrediction(started.id)).status).toBe("processing");
    clearProviderCache();
    const b = createProviderClient({ key: "fake-token", kind: "replicate" });
    expect((await b.getPrediction(started.id)).status).toBe("processing");
    expect((await b.getPrediction(started.id)).status).toBe("succeeded");
  });
});

it.each(["", "1"])("records wire inputs only with browser test mode set to %j", async mode => {
  vi.stubEnv("RIFF_E2E", mode);
  const dir = mkdtempSync(join(tmpdir(), "riff-fake-store-"));
  dirs.push(dir);
  bindFakeJobStore(dir);
  const client = createProviderClient({ key: "fake-token", kind: "replicate" });
  const input = { prompt: "A synthetic fixture with a picture", reference_images: ["https://files.example/fake/assets/fixture"] };
  const started = await client.submit({ version: "v1", input });
  const stored = JSON.parse(readFileSync(join(dir, "fake-jobs-replicate.json"), "utf8"));
  expect(stored.jobs[started.id].request).toEqual(mode ? { input } : undefined);
});
