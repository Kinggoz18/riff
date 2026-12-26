import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearProviderCache, FAL_PRICES, falListedRates, providerPresets } from "@riff/core";
import { loadRates, ratesForPicks, readRatesCache, setRatesKeySource, writeRatesCache } from "./rates-cache.js";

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
  expect(rates["openai/gpt-oss-120b"]).toMatchObject({ unit: "run", microUsd: 3_600 });
});

it("live mode adds Fal prices when a key is saved: the price list fills in a model with no recorded price, and the key reaches it", async () => {
  const dir = tmp();
  const recorded = providerPresets().find((p) => p.provider === "fal")!.id;
  const headers: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    expect(String(input)).toContain(FAL_PRICES);
    headers.push(String((init?.headers as Record<string, string>).Authorization));
    return Response.json({ prices: [{ endpoint_id: "someone/unrecorded", unit_price: 0.1, unit: "seconds", currency: "USD" }, { endpoint_id: recorded, unit_price: 9, unit: "seconds", currency: "USD" }], next_cursor: null });
  }));
  setRatesKeySource(dir, { getKey: (kind) => (kind === "fal" ? "secret" : null), extraIds: () => ["someone/unrecorded"] });
  const rates = await loadRates(dir);
  expect(headers[0]).toBe("Key secret");
  expect(rates["someone/unrecorded"]).toMatchObject({ unit: "second", microUsd: 100_000 });
  // A model whose page price is recorded is priced as its calls are held: from that record.
  expect(rates[recorded]?.tariffs).toEqual(falListedRates(recorded));
  expect(rates["alibaba/qwen-image-3"]).toBeDefined();
});

it("keeps the Replicate table and retries soon when the Fal price list call fails", async () => {
  const dir = tmp();
  vi.stubGlobal("fetch", vi.fn(async () => new Response("down", { status: 500 })));
  setRatesKeySource(dir, { getKey: () => "secret" });
  const rates = await loadRates(dir);
  expect(rates["bytedance/seedream-4.5"]).toBeDefined();
  // Every Fal model whose page price is recorded keeps it: Fal's own default picture model included, and the Recast models.
  expect(rates["google/nano-banana-2.1/edit"]).toMatchObject({ unit: "image", microUsd: 180_000 });
  expect(rates["fal-ai/kling-video/o3/standard/video-to-video/edit"]).toBeDefined();
  for (const preset of providerPresets().filter((p) => p.provider === "fal" && !p.id.startsWith("fal-ai/birefnet"))) expect(rates[preset.id], preset.id).toBeDefined();
});

it("lists the price of a service's own background removal, which no role names", async () => {
  const dir = tmp();
  mkdirSync(join(dir, "files")); mkdirSync(join(dir, "tmp")); writeFileSync(join(dir, "secret.key"), randomBytes(32));
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ prices: [], next_cursor: null })));
  const { openLocal } = await import("../runtime.js");
  const s = openLocal({ dataDir: dir, start: false });
  s.secrets.set("fal", Buffer.from("secret"));
  s.settings.set("modelRoster", { roles: {}, cutout: { image: "fal:bria/rmbg-3", video: "fal:bria/video/background-removal/v3" } });
  const rates = await loadRates(dir);
  expect(rates["bria/rmbg-3"]).toMatchObject({ unit: "image", microUsd: 18_000 }); expect(rates["bria/video/background-removal/v3"]).toMatchObject({ unit: "second", microUsd: 50_000 });
  s.db.close();
});

it("a real run never charges by the prices a demo saved in the same folder", async () => {
  const dir = tmp();
  vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("no network expected"); }));
  // A demo saves its stand-in's prices; the model bills by the token there and has none.
  vi.stubEnv("RIFF_FAKE_PROVIDER", "1");
  writeRatesCache(dir, { "openai/gpt-5.6-sol": { model: "openai/gpt-5.6-sol", unit: "run", microUsd: null } });
  expect(readRatesCache(dir)?.rates["openai/gpt-5.6-sol"]?.microUsd).toBeNull();
  // The real app starts next, as another process with nothing in memory.
  vi.stubEnv("RIFF_FAKE_PROVIDER", "");
  vi.resetModules();
  const fresh = await import("./rates-cache.js");
  expect(fresh.readRatesCache(dir)).toBeNull();
  expect((await fresh.loadRates(dir))["openai/gpt-5.6-sol"]?.microUsd).toBe(44_000);
});

it("a model two providers sell under one name is priced on the one it is picked on", async () => {
  const dir = tmp();
  vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("no network expected"); }));
  const rates = await loadRates(dir), id = "openai/gpt-image-2";
  const at = (...picks: string[]) => ratesForPicks(rates, picks)[id]!.microUsd;
  expect(at(`replicate:${id}`)).toBe(128_000);
  expect(at(`fal:${id}`)).toBe(500_000);
  expect(at(`fal:${id}`, `replicate:${id}`)).toBe(128_000);
  // Nothing else in the table moves, and the table itself is left as it was.
  const { [id]: _own, ...rest } = ratesForPicks(rates, [`replicate:${id}`]), { [id]: before, ...others } = rates;
  expect(rest).toEqual(others);
  expect(rates[id]).toBe(before);
});

it("prices a run where the list cannot be kept", async () => {
  const dir = join(tmp(), "gone"); writeFileSync(dir, "a file where the data folder should be");
  vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("no network expected"); }));
  expect((await loadRates(dir))["bytedance/seedream-4.5"]).toMatchObject({ microUsd: 40_000 });
});
