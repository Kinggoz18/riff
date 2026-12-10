import { describe, expect, it } from "vitest";
import { buildImageInput, emptyImagePayload, imageResolution } from "../jobs/image.js";
import { lineCost, listedRateFromRaw, priceCallPlan } from "../usage/estimate.js";
import { FAL_SCHEMA_SNAPSHOT } from "./fal/snapshot.js";
import { atDefaultImageSize, defaultSizeTier, imageSizeTiers, pricedImageSize, requestedImageSize, sizeTierEdge, withinDefaultSize } from "./image-size.js";
import { falCallRates, replicateListedRates } from "./listed-prices.js";
import { outputCapabilities } from "./output-settings.js";
import { providerPresets } from "./presets.js";
import { REPLICATE_SCHEMA_SNAPSHOT } from "./replicate/snapshot.js";
import type { OpenApiSchema } from "./schema.js";

const schemaOf = (provider: string, id: string): OpenApiSchema | undefined => (provider === "fal" ? FAL_SCHEMA_SNAPSHOT : REPLICATE_SCHEMA_SNAPSHOT)[id];
const ratesOf = (provider: string, id: string) => (provider === "fal" ? falCallRates(id) : replicateListedRates(id));

/**
 * Every pinned picture model: the size it is asked for when the person names none, and the price held for one picture. A
 * model with size tiers is asked for its full HD tier ("2K") and held at that tier's price; one without is left to its own
 * size and held at its one listed price.
 */
const EXPECTED: Record<string, { size: string | null; microUsd: number }> = {
  "replicate alibaba/qwen-image-3": { size: null, microUsd: 30_000 },
  "replicate bytedance/seedream-4.5": { size: "2K", microUsd: 40_000 },
  "replicate google/nano-banana-2.1": { size: "2K", microUsd: 50_400 },
  "replicate bytedance/seedream-5-pro": { size: "2K", microUsd: 90_000 },
  "replicate openai/gpt-image-2": { size: null, microUsd: 128_000 },
  "replicate google/nano-banana-pro": { size: "2K", microUsd: 150_000 },
  "fal alibaba/qwen-image-3/text-to-image": { size: null, microUsd: 75_000 },
  "fal alibaba/qwen-image-3/edit": { size: null, microUsd: 75_000 },
  "fal google/nano-banana-2.1/edit": { size: "2K", microUsd: 110_000 },
  "fal fal-ai/nano-banana-pro/edit": { size: "2K", microUsd: 150_000 },
  "fal openai/gpt-image-2": { size: null, microUsd: 410_000 },
  "fal openai/gpt-image-2/edit": { size: null, microUsd: 540_000 },
};

/** What one picture is held at: the price of the size the built request names, as the worker reads it. */
function held(provider: string, id: string, resolution: string): { sent: string | undefined; microUsd: number | null } {
  const schema = schemaOf(provider, id);
  const input = buildImageInput(schema, { ...emptyImagePayload(), prompt: "a paper boat", resolution, aspectRatio: "16:9" }, {});
  const sent = requestedImageSize(schema, input);
  return { sent, microUsd: lineCost(listedRateFromRaw(id, ratesOf(provider, id), sent), 1) };
}

/** What the price line shows for one picture: the size the request would name, priced the way estimates price a call. */
function shown(provider: string, id: string, chosen?: string): number | null {
  const resolution = pricedImageSize(schemaOf(provider, id), chosen);
  const rates = ratesOf(provider, id);
  return priceCallPlan([{ label: "Still", model: id, calls: 1, images: 1, ...(resolution ? { resolution } : {}) }], { [id]: { ...listedRateFromRaw(id, rates), tariffs: rates } })[0]!.microUsd;
}

describe("picture sizes", () => {
  it("reads a size tier's long edge, and nothing from a value that names no size", () => {
    expect(sizeTierEdge("1K")).toBe(1024);
    expect(sizeTierEdge("1.5K")).toBe(1536);
    expect(sizeTierEdge("2k")).toBe(2048);
    expect(sizeTierEdge("1080p")).toBe(1920);
    expect(sizeTierEdge("2048x1152")).toBe(2048);
    for (const none of ["auto", "custom", "match_input_image", "square_hd", "landscape_16_9", "16:9", ""]) expect(sizeTierEdge(none)).toBeNull();
  });

  it("picks the smallest tier at or above full HD, else the largest listed", () => {
    expect(defaultSizeTier(["1K", "2K", "4K"])).toBe("2K");
    expect(defaultSizeTier(["1K", "1.5K", "2K", "auto"])).toBe("2K");
    expect(defaultSizeTier(["2K", "4K", "custom"])).toBe("2K");
    expect(defaultSizeTier(["4K"])).toBe("4K");
    expect(defaultSizeTier(["0.5K", "1K"])).toBe("1K");
    expect(defaultSizeTier(["480p", "720p", "1080p"])).toBe("1080p");
    expect(defaultSizeTier(["square_hd", "landscape_16_9"])).toBeNull();
  });

  it("asks every pinned picture model for its full HD tier and holds that tier's price", () => {
    const pins = providerPresets().filter((pin) => pin.role === "image" || pin.role === "imageEdit");
    const keys = [...new Set(pins.map((pin) => `${pin.provider} ${pin.id}`))].sort();
    expect(keys).toEqual(Object.keys(EXPECTED).sort());
    for (const key of keys) {
      const [provider, id] = key.split(" ") as [string, string];
      const schema = schemaOf(provider, id);
      expect(schema, key).toBeTruthy();
      const want = EXPECTED[key]!;
      // The size sent when the person names none (the Planner, Improve, an agent), and the one Create starts with.
      const asked = imageResolution(schema);
      const caps = outputCapabilities(schema, { provider: provider as "fal", id, version: null }, "still");
      expect(caps.status, key).toBe("ready");
      if (caps.status !== "ready") continue;
      if (want.size) {
        expect(asked, key).toBe(want.size);
        expect(caps.defaultResolution, key).toBe(want.size);
        expect(caps.resolutions, key).toEqual(expect.arrayContaining(imageSizeTiers(schema)));
      } else expect(imageSizeTiers(schema), key).toEqual([]);
      const hold = held(provider, id, asked);
      expect(hold.sent ?? null, key).toBe(want.size);
      expect(hold.microUsd, key).toBe(want.microUsd);
      // The price shown before the call is the price held.
      expect(shown(provider, id), key).toBe(hold.microUsd);
      // Create's own default, sent as the person's choice, lands on the same size and price.
      expect(held(provider, id, caps.defaultResolution).microUsd, key).toBe(want.microUsd);
    }
  });

  it("keeps the person's own choice: 4K is asked for and priced at 4K on both providers", () => {
    expect(held("replicate", "google/nano-banana-2.1", "4K")).toEqual({ sent: "4K", microUsd: 113_400 });
    expect(shown("replicate", "google/nano-banana-2.1", "4K")).toBe(113_400);
    expect(held("fal", "google/nano-banana-2.1/edit", "4K")).toEqual({ sent: "4K", microUsd: 180_000 });
    expect(shown("fal", "google/nano-banana-2.1/edit", "4K")).toBe(180_000);
    expect(held("fal", "google/nano-banana-2.1/edit", "1K")).toEqual({ sent: "1K", microUsd: 90_000 });
    expect(shown("fal", "google/nano-banana-2.1/edit", "1K")).toBe(90_000);
  });

  it("never sends a size the model does not list, and prices it at the model's top", () => {
    expect(held("replicate", "bytedance/seedream-4.5", "1K")).toEqual({ sent: undefined, microUsd: 40_000 });
    expect(held("fal", "google/nano-banana-2.1/edit", "8K")).toEqual({ sent: undefined, microUsd: 180_000 });
    expect(shown("fal", "google/nano-banana-2.1/edit", "8K")).toBe(180_000);
  });

  it("leaves a model with no size tiers as it was", () => {
    for (const [provider, id] of [["replicate", "alibaba/qwen-image-3"], ["fal", "alibaba/qwen-image-3/text-to-image"], ["replicate", "openai/gpt-image-2"]] as const) {
      const schema = schemaOf(provider, id);
      const before = buildImageInput(schema, { ...emptyImagePayload(), prompt: "x", resolution: "1K", aspectRatio: "16:9" }, {});
      const after = buildImageInput(schema, { ...emptyImagePayload(), prompt: "x", resolution: imageResolution(schema), aspectRatio: "16:9" }, {});
      expect(after, id).toEqual(before);
    }
  });

  it("prices a picture tier per picture, and a size between tiers at the next one up", () => {
    const rates = replicateListedRates("bytedance/seedream-5-pro");
    expect(listedRateFromRaw("x", rates, "1K")).toEqual({ model: "x", unit: "image", microUsd: 45_000 });
    expect(listedRateFromRaw("x", rates, "1.5K")).toEqual({ model: "x", unit: "image", microUsd: 90_000 });
    expect(listedRateFromRaw("x", rates)).toEqual({ model: "x", unit: "image", microUsd: 90_000 });
    // A video's prices per second are read as before.
    expect(listedRateFromRaw("v", { usd_per_second_720p: "0.1", usd_per_second_1080p: "0.2" }, "1080p")).toEqual({ model: "v", unit: "second", microUsd: 200_000 });
  });
});

describe("a picture's choices follow the model picked", () => {
  it("lists each model's own sizes, and a size the next model lacks falls back to its default", () => {
    const caps = (provider: string, id: string) => {
      const c = outputCapabilities(schemaOf(provider, id), { provider: provider as "fal", id, version: null }, "still");
      if (c.status !== "ready") throw new Error(id);
      return c;
    };
    const fitted = (sizes: string[], value: string, fallback: string) => (sizes.includes(value) ? value : fallback);
    const banana = caps("replicate", "google/nano-banana-2.1");
    expect(banana.resolutions).toEqual(["1K", "2K", "4K"]);
    expect(banana.defaultResolution).toBe("2K");
    // The person picks 1K, then switches to Seedream 4.5, which makes 2K or 4K only.
    const seedream = caps("replicate", "bytedance/seedream-4.5");
    expect(seedream.resolutions).toEqual(["2K", "4K"]);
    expect(fitted(seedream.resolutions, "1K", seedream.defaultResolution)).toBe("2K");
    // Then to Qwen Image 3, which lists no size: none is offered and none is sent.
    const qwen = caps("replicate", "alibaba/qwen-image-3");
    expect(qwen.resolutions).toEqual([]);
    expect(qwen.defaultResolution).toBe("model default");
    expect(held("replicate", "alibaba/qwen-image-3", fitted(qwen.resolutions, "1K", qwen.defaultResolution)).sent).toBeUndefined();
  });
});

describe("the default size, for free pictures", () => {
  it("is the default tier or smaller, on every pinned model; a model with no tiers is always at its default", () => {
    for (const key of Object.keys(EXPECTED)) {
      const [provider, id] = key.split(" ") as [string, string];
      const schema = schemaOf(provider, id);
      const input = (resolution: string) => buildImageInput(schema, { ...emptyImagePayload(), prompt: "x", resolution, aspectRatio: "16:9" }, {});
      expect(atDefaultImageSize(schema, input(imageResolution(schema))), key).toBe(true);
      const tiers = imageSizeTiers(schema);
      if (!tiers.length) { expect(atDefaultImageSize(schema, input("4K")), key).toBe(true); continue; }
      const top = [...tiers].sort((a, b) => sizeTierEdge(b)! - sizeTierEdge(a)!)[0]!;
      expect(atDefaultImageSize(schema, input(top)), `${key} ${top}`).toBe(top === EXPECTED[key]!.size);
    }
    expect(withinDefaultSize(["1K", "2K", "4K"], "1K")).toBe(true);
    expect(withinDefaultSize(["1K", "2K", "4K"], "4K")).toBe(false);
    expect(withinDefaultSize([], "model default")).toBe(true);
  });
});
