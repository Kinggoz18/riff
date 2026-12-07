import { describe, expect, it } from "vitest";
import { falListedRates, FAL_LISTED_RATES, REPLICATE_LISTED_RATES, replicateListedRates } from "./listed-prices.js";
import { estimateVideoCall, requestExtras } from "./rates.js";
import { estimate, listedRateFromRaw, priceCallPlan } from "../usage/estimate.js";
import { providerPresets } from "./presets.js";

const call = (endpoint: string, durationSec: number, resolution = "model default", generateAudio = false) =>
  estimateVideoCall({ rates: falListedRates(endpoint) }, { durationSec, resolution, generateAudio, mode: "reference", referenceImages: 0 });

describe("every paid step has a price: from the provider, else a named source", () => {
  it("a fee for each request and a minimum length are part of the price", () => {
    // 4 s at 480p on a model that bills at least 5 s at $0.05 and $0.50 a request.
    expect(call("minimax/h3-max/3d-to-video", 4, "480p")).toBe(750_000);
    expect(call("minimax/h3-max/3d-to-video", 8, "480p")).toBe(900_000);
    expect(call("minimax/h3-max/3d-to-video", 5, "768p")).toBe(900_000);
    expect(requestExtras(falListedRates("minimax/h3-max/3d-to-video"))).toEqual({ perRequestUsd: 0.5, minSeconds: 5, stepSeconds: 0 });
    expect(requestExtras({ usd_per_second: "0.1" })).toEqual({ perRequestUsd: 0, minSeconds: 0, stepSeconds: 0 });
  });
  it("a model priced per second, dearer with sound, prices both ways", () => {
    expect(call("fal-ai/kling-video/o3/pro/reference-to-video", 5)).toBe(560_000);
    expect(call("fal-ai/kling-video/o3/pro/reference-to-video", 5, "model default", true)).toBe(700_000);
    expect(call("fal-ai/kling-video/o3/standard/reference-to-video", 5)).toBe(420_000);
    expect(call("fal-ai/kling-video/o3/standard/reference-to-video", 5, "model default", true)).toBe(560_000);
  });
  it("the fee and the minimum are never read as a price per second", () => {
    const rate = listedRateFromRaw("minimax/h3-max/3d-to-video", falListedRates("minimax/h3-max/3d-to-video"), "480p");
    expect(rate).toMatchObject({ unit: "second", microUsd: 50_000 });
    expect(listedRateFromRaw("x", { usd_per_request: "0.5", min_billed_seconds: "5" }).microUsd).toBeNull();
  });
  it("the provider's own list wins over the named source, key by key", () => {
    expect(falListedRates("fal-ai/sync-lipsync/v2")).toEqual({ usd_per_second: "0.05" });
    expect(falListedRates("fal-ai/sync-lipsync/v2", { usd_per_second: "0.07" })).toEqual({ usd_per_second: "0.07" });
    expect(falListedRates("someone/unknown")).toEqual({});
    expect(falListedRates("minimax/h3-max/3d-to-video", { usd_per_second_480p: "0.06" })).toMatchObject({ usd_per_second_480p: "0.06", usd_per_request: "0.50" });
  });
  it("sound effects on Mirelo SFX 2.0 are priced by the clip's seconds, not as a clip edit", () => {
    const id = "mirelo-ai/sfx2.0/video-to-audio";
    const quote = estimate({ kind: "edit", model: id, durationSec: 5 }, { [id]: listedRateFromRaw(id, falListedRates(id)) });
    expect(quote.oneTake).toBe(75_000);
    expect(quote.lines[0]).toMatchObject({ model: id, units: 5, unit: "second" });
  });

  it("an estimate's line for such a model carries the fee, once for each call", () => {
    const [line] = priceCallPlan([{ label: "Draft", model: "minimax/h3-max/3d-to-video", calls: 2, durationSec: 4, resolution: "480p" }], { "minimax/h3-max/3d-to-video": { model: "minimax/h3-max/3d-to-video", unit: "second", microUsd: 50_000, tariffs: FAL_LISTED_RATES["minimax/h3-max/3d-to-video"] } } as never);
    expect(line!.microUsd).toBe(1_500_000);
  });
  it("a checking model billed by the token is priced as one typical look", () => {
    // The page's own per-token rates ride along; the hand-kept typical look is what one run costs.
    expect(replicateListedRates("google/gemini-3-flash")).toMatchObject({ usd_per_run: "0.005", usd_per_million_input_tokens: "0.5", usd_per_million_output_tokens: "3" });
    expect(listedRateFromRaw("google/gemini-3-flash", replicateListedRates("google/gemini-3-flash"))).toMatchObject({ unit: "run", microUsd: 5_000 });
  });
  it("a model billed by the token is priced at the named bound for one call, and a model the page lists by the run at that", () => {
    const tokens = replicateListedRates("deepseek-ai/deepseek-v3.1");
    expect(tokens.usd_per_million_input_tokens).toBe("0.672");
    // The provider reports no token count, so one call is an upper bound: never "no price listed".
    expect(listedRateFromRaw("deepseek-ai/deepseek-v3.1", tokens)).toMatchObject({ unit: "run", microUsd: 12_096 });
    expect(listedRateFromRaw("cjwbw/depth-anything", replicateListedRates("cjwbw/depth-anything"))).toMatchObject({ unit: "run", microUsd: 21_000 });
  });
});

describe("one estimate for a take picks its rate from what is sent", () => {
  const every = { ...REPLICATE_LISTED_RATES, ...FAL_LISTED_RATES };
  const perSecond = Object.entries(every).filter(([, rates]) => Object.keys(rates).some((key) => /usd_per_second/.test(key)));
  const price = (rates: Record<string, string>, durationSec: number, resolution: string, generateAudio: boolean) => estimateVideoCall({ rates }, { durationSec, resolution, generateAudio, mode: "reference", referenceImages: 0 });
  // What the provider bills: the asked length, never under its minimum, rounded up to its step, plus its fee.
  const billed = (rates: Record<string, string>, perSecond: string, seconds: number) => {
    const { perRequestUsd, minSeconds, stepSeconds } = requestExtras(rates);
    const atLeast = Math.max(seconds, minSeconds);
    const stepped = stepSeconds ? Math.ceil(atLeast / stepSeconds) * stepSeconds : atLeast;
    return Math.round((Number(perSecond) * stepped + perRequestUsd) * 1e6);
  };
  it("covers every listed model priced by the second", () => {
    expect(perSecond.length).toBeGreaterThan(6);
  });
  it("with sound on it uses the rate with sound where one is listed, and never with sound off", () => {
    for (const [id, rates] of perSecond) {
      const keys = Object.keys(rates);
      const resolutions = ["model default", ...new Set(keys.flatMap((key) => /_(\d+p|4k)/.exec(key)?.[1] ?? []))];
      for (const resolution of resolutions) {
        const res = resolution === "model default" ? "" : `_${resolution}`;
        const plain = rates[`usd_per_second${res}`], audio = rates[`usd_per_second${res}_audio`];
        if (plain) expect(price(rates, 10, resolution, false), `${id} ${resolution} silent`).toBe(billed(rates, plain, 10));
        if (audio) expect(price(rates, 10, resolution, true), `${id} ${resolution} with sound`).toBe(billed(rates, audio, 10));
        if (plain && audio) expect(price(rates, 10, resolution, true)!).toBeGreaterThan(price(rates, 10, resolution, false)!);
      }
    }
  });
  it("a rate for another resolution is never used for the one asked for", () => {
    for (const [id, rates] of perSecond) {
      const byRes = Object.keys(rates).filter((key) => /^usd_per_second_(\d+p|4k)$/.test(key));
      if (byRes.length < 2) continue;
      const got = new Set(byRes.map((key) => price(rates, 10, key.replace("usd_per_second_", ""), false)));
      expect(got.size, id).toBe(new Set(byRes.map((key) => rates[key])).size);
    }
  });
});

describe("a rate priced only by resolution, asked with none, is an upper bound, never unknown", () => {
  it("Kling v4.0, as an edit with no resolution: its 1080p rate", () => {
    const rates = replicateListedRates("kwaivgi/kling-v4.0");
    expect(listedRateFromRaw("kwaivgi/kling-v4.0", rates)).toEqual({ model: "kwaivgi/kling-v4.0", unit: "second", microUsd: 235_000 });
    expect(estimateVideoCall({ rates }, { durationSec: 4, resolution: "model default", generateAudio: false, mode: "reference", referenceImages: 0 })).toBe(940_000);
    // A resolution that is asked for still gets its own rate.
    expect(listedRateFromRaw("kwaivgi/kling-v4.0", rates, "720p").microUsd).toBe(157_000);
  });
  it("every listed model priced by the second has a rate with no resolution asked", () => {
    for (const [id, rates] of Object.entries({ ...REPLICATE_LISTED_RATES, ...FAL_LISTED_RATES })) {
      if (!Object.keys(rates).some((key) => /usd_per_second/.test(key) && !/input|audio/.test(key))) continue;
      expect(listedRateFromRaw(id, rates).microUsd, id).not.toBeNull();
    }
  });
});

describe("a masks model is billed by the frame, a unit the provider's price list cannot give as a rate", () => {
  it("every masks choice Riff offers on fal has a price from its page, so its ledger row is never unpriced", () => {
    const masks = providerPresets().filter((row) => row.role === "segment" && row.provider === "fal");
    expect(masks.length).toBeGreaterThan(1);
    for (const row of masks) expect(listedRateFromRaw(row.id, falListedRates(row.id)).microUsd, row.id).not.toBeNull();
    // The dearer model's page lists twice the price for the same 16 frames.
    expect(listedRateFromRaw("fal-ai/sam-3-1/video", falListedRates("fal-ai/sam-3-1/video")).microUsd).toBe(18_750);
  });
});
