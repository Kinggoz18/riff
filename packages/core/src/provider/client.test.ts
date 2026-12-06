import { describe, expect, it } from "vitest";
import { clearProviderCache, createProviderClient } from "./client.js";

describe("provider client factory", () => {
  it("returns the fake catalog in tests", async () => {
    clearProviderCache();
    const fetchFn: typeof fetch = async (input) => {
      throw new Error(String(input));
    };
    const client = createProviderClient({ key: "test-token", fetch: fetchFn });
    expect(await client.countModels()).toBeGreaterThan(0);
    const list = await client.listModels();
    expect(list.length).toBeGreaterThan(0);
    expect(list.every((m) => m.provider === "replicate")).toBe(true);
  });

  it("submits a fake prediction without fetch", async () => {
    clearProviderCache();
    const fetchFn: typeof fetch = async (input) => {
      throw new Error(String(input));
    };
    const client = createProviderClient({ key: "test-token", fetch: fetchFn });
    const started = await client.submit({ version: "ver1", input: { prompt: "hi" } });
    expect(started.id.startsWith("fake:")).toBe(true);
    const next = await client.getPrediction(started.id);
    expect(["processing", "succeeded", "starting"]).toContain(next.status);
  });
});
