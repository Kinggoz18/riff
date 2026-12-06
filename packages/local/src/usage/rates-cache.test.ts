import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearProviderCache, FAL_PRICES, providerPresets } from "@riff/core";
import { loadRates, setRatesKeySource } from "./rates-cache.js";

const dirs: string[] = [];
beforeEach(() => {
  vi.stubEnv("VITEST", "false");
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("RIFF_E2E", "");
  vi.stubEnv("RIFF_FAKE_PROVIDER", "");
  clearProviderCache();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const tmp = () => { const dir = mkdtempSync(join(tmpdir(), "riff-rates-")); dirs.push(dir); return dir; };

it("live mode prices Replicate from the table without a key", async () => {
  const dir = tmp();
  vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("no network expected"); }));
  const rates = await loadRates(dir);
  expect(rates["bytedance/seedream-4.5"]).toMatchObject({ unit: "image", microUsd: 40_000 });
  // Billed by the token: its page rates are kept, and a run is priced at the named upper bound for one call.
  expect(rates["deepseek-ai/deepseek-v3.1"]).toMatchObject({ unit: "run", microUsd: 12_096 });
});

it("live mode adds Fal prices when a key is saved, and the key reaches the price list call", async () => {
  const dir = tmp();
  const fal = providerPresets().find((p) => p.provider === "fal")!.id;
  const headers: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    expect(String(input)).toContain(FAL_PRICES);
    headers.push(String((init?.headers as Record<string, string>).Authorization));
    return Response.json({ prices: [{ endpoint_id: fal, unit_price: 0.1, unit: "seconds", currency: "USD" }], next_cursor: null });
  }));
  setRatesKeySource(dir, { getKey: (kind) => (kind === "fal" ? "secret" : null) });
  const rates = await loadRates(dir);
  expect(headers[0]).toBe("Key secret");
  expect(rates[fal]).toMatchObject({ unit: "second", microUsd: 100_000 });
  expect(rates["alibaba/qwen-image-3"]).toBeDefined();
});

it("keeps the Replicate table and retries soon when the Fal price list call fails", async () => {
  const dir = tmp();
  vi.stubGlobal("fetch", vi.fn(async () => new Response("down", { status: 500 })));
  setRatesKeySource(dir, { getKey: () => "secret" });
  const rates = await loadRates(dir);
  expect(rates["bytedance/seedream-4.5"]).toBeDefined();
  // Only the Recast models' page prices stand for fal: they are called by name, and their pages were read.
  expect(Object.keys(rates).filter((id) => id.startsWith("fal-ai/")).sort()).toEqual(["fal-ai/kling-video/o3/pro/video-to-video/edit", "fal-ai/kling-video/o3/standard/video-to-video/edit"]);
});
