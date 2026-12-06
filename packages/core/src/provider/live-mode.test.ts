import { describe, expect, it } from "vitest";
import { isRiffError } from "../errors.js";
import { jsonRequest } from "./http.js";
import { liveProviderAllowed, paidWorkNeedsBucket } from "./live-mode.js";
import { clearProviderCache, createProviderClient } from "./client.js";

describe("liveProviderAllowed", () => {
  it("is off in tests, e2e, and dev", () => {
    expect(liveProviderAllowed({ NODE_ENV: "test" })).toBe(false);
    expect(liveProviderAllowed({ NODE_ENV: "development" })).toBe(false);
    expect(liveProviderAllowed({ NODE_ENV: "production", RIFF_E2E: "1" })).toBe(false);
    expect(liveProviderAllowed({ NODE_ENV: "production", RIFF_FAKE_PROVIDER: "1" })).toBe(false);
    expect(liveProviderAllowed({ NODE_ENV: "production", VITEST: "true" })).toBe(false);
  });

  it("is on only under npm start", () => {
    expect(liveProviderAllowed({ NODE_ENV: "production" })).toBe(true);
  });

  it("needs a bucket only when live calls are on", () => {
    expect(paidWorkNeedsBucket("local", { NODE_ENV: "development" })).toBe(false);
    expect(paidWorkNeedsBucket("local", { NODE_ENV: "production", RIFF_E2E: "1" })).toBe(false);
    expect(paidWorkNeedsBucket("s3", { NODE_ENV: "production" })).toBe(false);
    expect(paidWorkNeedsBucket("local", { NODE_ENV: "production" })).toBe(true);
  });
});

describe("spend guard", () => {
  it("does not call the network when a key is saved during tests", async () => {
    clearProviderCache();
    const calls: string[] = [];
    const fetchFn: typeof fetch = async (input) => {
      calls.push(String(input));
      throw new Error("live call");
    };
    const client = createProviderClient({ key: "saved-key-value-xxxx", fetch: fetchFn });
    expect(await client.countModels()).toBeGreaterThan(0);
    const started = await client.submit({ version: "v1", input: { prompt: "hi" } });
    expect(started.id.startsWith("fake:")).toBe(true);
    await client.getPrediction(started.id);
    const streamed = await client.streamUrl("https://api.replicate.com/v1/files/out.mp4");
    const chunks: Uint8Array[] = [];
    for await (const c of streamed.body) chunks.push(c);
    expect(chunks.reduce((n, c) => n + c.byteLength, 0)).toBeGreaterThan(0);
    expect(calls).toEqual([]);
  });

  it("refuses the real fetch even with a saved key", async () => {
    await expect(
      jsonRequest({
        method: "GET",
        url: "https://api.replicate.com/v1/models",
        headers: { Authorization: "Bearer saved-key-value-xxxx" },
        timeoutMs: 1000,
        fetch: globalThis.fetch,
      }),
    ).rejects.toSatisfy((e) => isRiffError(e, "provider_unavailable") && isRiffError(e) && e.message.includes("Live provider calls are off"));
  });
});
