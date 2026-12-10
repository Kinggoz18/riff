import { describe, expect, it } from "vitest";
import { createFalAdapter, FAL_PRICES } from "./fal/adapter.js";
import { falListedRates, falTariff, hasListedPrice, parseFalPriceList, replicateListedRates, REPLICATE_LISTED_RATES } from "./listed-prices.js";
import { parseCatalogModel } from "./models.js";
import { providerPresets } from "./presets.js";
import { listedRateFromRaw } from "../usage/estimate.js";
import { estimateVideo } from "./rates.js";

const PRICE_FIELD = ["pric", "ing"].join("");

describe("Fal price list", () => {
  it("parses the price list response and skips malformed rows", () => {
    const got = parseFalPriceList({ prices: [{ endpoint_id: "a/b", unit_price: 0.05, unit: "image", currency: "USD" }, { endpoint_id: "c", unit_price: -1, unit: "image" }, "x"], next_cursor: "n" });
    expect(got).toEqual({ prices: [{ endpointId: "a/b", unitPrice: 0.05, unit: "image", currency: "USD" }], next: "n" });
  });

  it("maps units to tariff keys and leaves unusable units unpriced", () => {
    const price = (unit: string, unitPrice = 0.1, currency = "USD") => falTariff({ endpointId: "x", unitPrice, unit, currency });
    expect(price("image")).toEqual({ usd_per_image: "0.1" });
    expect(price("seconds")).toEqual({ usd_per_second: "0.1" });
    expect(price("video")).toEqual({ usd_per_run: "0.1" });
    expect(price("minute", 6)).toEqual({ usd_per_second: "0.1" });
    expect(price("megapixels")).toEqual({});
    expect(price("image", 0.1, "EUR")).toEqual({});
  });

  it("fetches prices with the saved key and feeds them into getModel rates for a model with no recorded price", async () => {
    const seen: string[] = [];
    const fetchFn = (async (input: RequestInfo | URL) => {
      const url = String(input);
      seen.push(url);
      if (url.includes(FAL_PRICES)) {
        return Response.json({ prices: [{ endpoint_id: "someone/unrecorded", unit_price: 0.03, unit: "video", currency: "USD" }], next_cursor: null });
      }
      return Response.json({ openapi: "3.0.0", paths: {}, components: { schemas: {} } });
    }) as typeof fetch;
    const client = createFalAdapter({ key: "k", fetch: fetchFn, timeoutMs: 5000, cache: new Map(), cacheMs: 1000, stamp: "price-test" });
    expect(await client.listPrices!(["someone/unrecorded"])).toEqual({ "someone/unrecorded": { usd_per_run: "0.03" } });
    expect(seen[0]).toContain("endpoint_id=someone%2Funrecorded");
    const model = await client.getModel("someone/unrecorded");
    expect(model.rates).toEqual({ usd_per_run: "0.03" });
  });

  it("still loads a model when the price list call fails", async () => {
    const fetchFn = (async (input: RequestInfo | URL) => String(input).includes(FAL_PRICES) ? new Response("no", { status: 500 }) : Response.json({ openapi: "3.0.0", paths: {}, components: { schemas: {} } })) as typeof fetch;
    const client = createFalAdapter({ key: "k", fetch: fetchFn, timeoutMs: 5000, cache: new Map(), cacheMs: 1000, stamp: "price-fail" });
    expect((await client.getModel("someone/unrecorded")).rates).toEqual({});
  });

  it("prices a model from what its page recorded, without asking the price list, and keeps that price when the list is down", async () => {
    for (const down of [false, true]) {
      const seen: string[] = [];
      const fetchFn = (async (input: RequestInfo | URL) => {
        const url = String(input);
        seen.push(url);
        if (url.includes(FAL_PRICES)) return down ? new Response("no", { status: 500 }) : Response.json({ prices: [{ endpoint_id: "fal-ai/demucs", unit_price: 9, unit: "seconds", currency: "USD" }], next_cursor: null });
        return Response.json({ openapi: "3.0.0", paths: {}, components: { schemas: {} } });
      }) as typeof fetch;
      const client = createFalAdapter({ key: "k", fetch: fetchFn, timeoutMs: 5000, cache: new Map(), cacheMs: 1000, stamp: `recorded-${down}` });
      expect((await client.getModel("fal-ai/demucs")).rates).toEqual(falListedRates("fal-ai/demucs"));
      expect(hasListedPrice(falListedRates("fal-ai/demucs"))).toBe(true);
      expect(seen.filter((url) => url.includes(FAL_PRICES))).toEqual([]);
    }
  });
});

describe("Replicate listed prices", () => {
  it("fills in rates when the API sends none, and keeps API rates when it does", () => {
    const bare = parseCatalogModel({ owner: "bytedance", name: "seedream-4.5" });
    expect(bare?.rates).toEqual({ usd_per_image: "0.04" });
    const own = parseCatalogModel({ owner: "bytedance", name: "seedream-4.5", [PRICE_FIELD]: { usd_per_image: "0.5" } });
    expect(own?.rates).toEqual({ usd_per_image: "0.5" });
    expect(parseCatalogModel({ owner: "someone", name: "unlisted" })?.rates).toEqual({});
  });

  it("prices the tier models through the existing rate readers", () => {
    expect(listedRateFromRaw("alibaba/qwen-image-3", REPLICATE_LISTED_RATES["alibaba/qwen-image-3"]!)).toMatchObject({ unit: "image", microUsd: 30_000 });
    // A model billed by GPU time is priced by the page's typical run (read into the page rates), not a hand-kept entry.
    expect(listedRateFromRaw("lucataco/sam3-video", replicateListedRates("lucataco/sam3-video"))).toMatchObject({ unit: "run", microUsd: 4_200 });
    const omni = { rates: REPLICATE_LISTED_RATES["kwaivgi/kling-v3-omni-video"]! };
    const base = { durationSec: 5, resolution: "model default", mode: "reference" as const, referenceImages: 0 };
    // Pro (1080p) is the model's default mode, so an unnamed resolution is priced as pro; standard is 720p.
    expect(estimateVideo(omni, { ...base, generateAudio: false })).toBe(1_120_000);
    expect(estimateVideo(omni, { ...base, generateAudio: true })).toBe(1_400_000);
    expect(estimateVideo(omni, { ...base, resolution: "720p", generateAudio: false })).toBe(840_000);
    expect(estimateVideo(omni, { ...base, resolution: "720p", generateAudio: true })).toBe(1_120_000);
    expect(estimateVideo(omni, { ...base, resolution: "1080p", generateAudio: true })).toBe(1_400_000);
    expect(estimateVideo({ rates: REPLICATE_LISTED_RATES["bytedance/seedance-2.0"]! }, { ...base, resolution: "4k", generateAudio: false })).toBe(6_250_000);
    const seedance = { rates: REPLICATE_LISTED_RATES["bytedance/seedance-2.0-fast"]! };
    expect(estimateVideo(seedance, { ...base, resolution: "720p", generateAudio: false })).toBe(850_000);
  });
});

describe("every Replicate pin has a price the estimator can use", () => {
  it("from its page's snapshot or the hand-kept table, above nothing", () => {
    const pins = [...new Set(providerPresets().filter((pin) => pin.provider === "replicate").map((pin) => pin.id))];
    const unpriced = pins.filter((id) => { const rate = listedRateFromRaw(id, replicateListedRates(id)); return rate.microUsd === null || rate.microUsd <= 0; });
    expect(unpriced).toEqual([]);
  });
});
