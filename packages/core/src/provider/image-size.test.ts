import { describe, expect, it } from "vitest";
import { buildImageInput, emptyImagePayload, imageResolution, schemaTakesImageIn } from "../jobs/image.js";
import { lineCost, listedRateFromRaw, priceCallPlan } from "../usage/estimate.js";
import { FAL_SCHEMA_SNAPSHOT } from "./fal/snapshot.js";
import { aspectFrame, atDefaultImageSize, defaultSizeTier, imageSizeTiers, presetAspects, presetForAspect, presetRatio, pricedImageSize, requestedImageSize, sizeTierEdge, withinDefaultSize } from "./image-size.js";
import { falCallRates, replicateListedRates } from "./listed-prices.js";
import { outputCapabilities } from "./output-settings.js";
import { providerPresets } from "./presets.js";
import { REPLICATE_SCHEMA_SNAPSHOT } from "./replicate/snapshot.js";
import type { OpenApiSchema } from "./schema.js";

const schemaOf = (provider: string, id: string): OpenApiSchema | undefined => (provider === "fal" ? FAL_SCHEMA_SNAPSHOT : REPLICATE_SCHEMA_SNAPSHOT)[id];
const ratesOf = (provider: string, id: string) => (provider === "fal" ? falCallRates(id) : replicateListedRates(id));

/**
 * Every pinned picture model: the size it is asked for when the person names none, and the price held for one picture. A
 * model with size tiers is asked for its full HD tier ("2K") and held at that tier's price; one that takes its own width
 * and height is asked for a full HD frame ("1080p", long edge 1920) of the shape picked; one with neither is left to its own
 * size and held at its one listed price.
 */
const EXPECTED: Record<string, { size: string | null; microUsd: number }> = {
  "replicate alibaba/qwen-image-3": { size: null, microUsd: 30_000 },
  "replicate bytedance/seedream-4.5": { size: "2K", microUsd: 40_000 },
  "replicate google/nano-banana-2.1": { size: "2K", microUsd: 50_400 },
  "replicate bytedance/seedream-5-pro": { size: "2K", microUsd: 90_000 },
  "replicate openai/gpt-image-2": { size: null, microUsd: 128_000 },
  "replicate google/nano-banana-3": { size: "2K", microUsd: 50_400 },
  "replicate openai/gpt-image-2.6-sunburst": { size: null, microUsd: 128_000 },
  "replicate google/nano-banana-pro": { size: "2K", microUsd: 150_000 },
  "fal alibaba/qwen-image-3/text-to-image": { size: "1080p", microUsd: 75_000 },
  "fal alibaba/qwen-image-3/edit": { size: "1080p", microUsd: 75_000 },
  "fal google/nano-banana-2.1/edit": { size: "2K", microUsd: 110_000 },
  "fal fal-ai/nano-banana-pro/edit": { size: "2K", microUsd: 150_000 },
  "fal google/nano-banana-3": { size: "2K", microUsd: 80_000 },
  "fal google/nano-banana-3/edit": { size: "2K", microUsd: 110_000 },
  "fal openai/gpt-image-2.6/sunburst/text-to-image": { size: "1080p", microUsd: 140_000 },
  "fal openai/gpt-image-2.6/sunburst/edit": { size: "1080p", microUsd: 270_000 },
  "fal openai/gpt-image-2": { size: "1080p", microUsd: 320_000 },
  "fal openai/gpt-image-2/edit": { size: "1080p", microUsd: 450_000 },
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

  it("asks for high quality by name where the model would pick its own and bill it dearer", () => {
    const quality = (provider: string, id: string) => (buildImageInput(schemaOf(provider, id), { ...emptyImagePayload(), prompt: "x" }, {}) as Record<string, unknown>).quality;
    expect(quality("replicate", "openai/gpt-image-2.6-sunburst")).toBe("high");
    expect(quality("fal", "openai/gpt-image-2.6/sunburst/edit")).toBeUndefined();
    expect(quality("replicate", "google/nano-banana-3")).toBeUndefined();
  });

  it("leaves out a width and height that would override the size and shape picked", () => {
    const schema = schemaOf("fal", "google/nano-banana-3/edit");
    const input = buildImageInput(schema, { ...emptyImagePayload(), prompt: "x", resolution: "4K", aspectRatio: "9:16" }, {}) as Record<string, unknown>;
    expect(input).toMatchObject({ resolution: "4K", aspect_ratio: "9:16" });
    expect(input).not.toHaveProperty("image_size");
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

  it("leaves a model with no size options as it was", () => {
    const schema = schemaOf("replicate", "alibaba/qwen-image-3");
    const before = buildImageInput(schema, { ...emptyImagePayload(), prompt: "x", resolution: "1K", aspectRatio: "16:9" }, {});
    const after = buildImageInput(schema, { ...emptyImagePayload(), prompt: "x", resolution: imageResolution(schema), aspectRatio: "16:9" }, {});
    expect(after).toEqual(before);
    expect((after as Record<string, unknown>).aspect_ratio).toBe("16:9");
  });

  it("sends the frame of the shape picked at full HD or above where the aspect field lists frames", () => {
    const schema = schemaOf("replicate", "openai/gpt-image-2");
    const sent = (aspectRatio: string) => (buildImageInput(schema, { ...emptyImagePayload(), prompt: "x", resolution: imageResolution(schema), aspectRatio: aspectRatio as never }, {}) as Record<string, unknown>).aspect_ratio;
    expect(sent("16:9")).toBe("2048x1152");
    expect(sent("9:16")).toBe("1152x2048");
    expect(sent("1:1")).toBe("2048x2048");
    // No frame of this shape reaches full HD: the largest one listed.
    expect(sent("4:3")).toBe("1536x1152");
    expect(sent("3:4")).toBe("1152x1536");
    // A shape with no frame listed is sent as the shape.
    expect(aspectFrame(schema, "21:9")).toBeNull();
    // Its price is one per picture, whatever the size.
    expect(held("replicate", "openai/gpt-image-2", "1K").microUsd).toBe(128_000);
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

describe("a picture model that names sizes by shape, or takes its own width and height", () => {
  const FAL_SHAPED = ["alibaba/qwen-image-3/text-to-image", "alibaba/qwen-image-3/edit", "openai/gpt-image-2", "openai/gpt-image-2/edit"];
  const build = (id: string, aspectRatio: string, resolution: string) => buildImageInput(schemaOf("fal", id), { ...emptyImagePayload(), prompt: "x", resolution, aspectRatio: aspectRatio as never }, {}) as Record<string, unknown>;

  it("makes the shape picked, at full HD by default, never a square preset", () => {
    for (const id of FAL_SHAPED) {
      const schema = schemaOf("fal", id);
      const size = imageResolution(schema);
      expect(size, id).toBe("1080p");
      expect(build(id, "16:9", size).image_size, id).toEqual({ width: 1920, height: 1088 });
      expect(build(id, "9:16", size).image_size, id).toEqual({ width: 1088, height: 1920 });
      expect(build(id, "1:1", size).image_size, id).toEqual({ width: 1920, height: 1920 });
      expect(build(id, "4:5", size).image_size, id).toEqual({ width: 1536, height: 1920 });
      // A saved preset name is never sent: the shape picked wins.
      expect(build(id, "9:16", "square_hd").image_size, id).toEqual({ width: 1088, height: 1920 });
    }
  });

  it("keeps every frame inside the limits each model states", () => {
    for (const id of FAL_SHAPED) {
      const schema = schemaOf("fal", id);
      for (const size of imageSizeTiers(schema)) for (const aspect of ["16:9", "9:16", "1:1", "21:9", "4:5"]) {
        const { width, height } = build(id, aspect, size).image_size as { width: number; height: number };
        expect(width % 16 + height % 16, `${id} ${size} ${aspect}`).toBe(0);
        // Qwen: between 512 × 512 and 2048 × 2048 pixels. GPT Image 2: at most 3840 a side and 8,294,400 pixels.
        const most = id.startsWith("alibaba") ? 2048 * 2048 : 8_294_400;
        expect(width * height, `${id} ${size} ${aspect}`).toBeLessThanOrEqual(most);
        expect(Math.max(width, height), `${id} ${size} ${aspect}`).toBeLessThanOrEqual(3840);
      }
    }
    // Qwen makes up to 2K here; GPT Image 2 up to 4K.
    expect(imageSizeTiers(schemaOf("fal", "alibaba/qwen-image-3/text-to-image"))).toEqual(["720p", "1080p", "1440p"]);
    expect(imageSizeTiers(schemaOf("fal", "openai/gpt-image-2"))).toEqual(["720p", "1080p", "1440p", "2160p"]);
  });

  it("offers every shape and plain size words, never preset names", () => {
    for (const id of FAL_SHAPED) {
      const caps = outputCapabilities(schemaOf("fal", id), { provider: "fal", id, version: null }, "still");
      if (caps.status !== "ready") throw new Error(id);
      expect(caps.aspect, id).toEqual({ kind: "choices", values: ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9", "4:5"] });
      const words = caps.resolutions.map((value) => caps.sizeLabels?.[value] ?? value);
      expect(words.slice(0, 3), id).toEqual(["HD", "Full HD", "2K"]);
      for (const word of words) expect(word, id).not.toMatch(/square|landscape|portrait|_/);
      expect(caps.defaultResolution, id).toBe("1080p");
    }
  });

  it("picks the shape preset closest to the aspect when a model takes presets only", () => {
    const presets = ["square_hd", "square", "portrait_4_3", "portrait_16_9", "landscape_4_3", "landscape_16_9"];
    expect(presetForAspect(presets, "16:9")).toBe("landscape_16_9");
    expect(presetForAspect(presets, "9:16")).toBe("portrait_16_9");
    expect(presetForAspect(presets, "1:1")).toBe("square_hd");
    expect(presetForAspect(presets, "3:4")).toBe("portrait_4_3");
    expect(presetAspects(presets, ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9", "4:5"])).toEqual(["16:9", "9:16", "1:1", "4:3", "3:4"]);
  });

  it("prices and holds the size asked, and covers only the default as free", () => {
    for (const id of FAL_SHAPED) {
      const schema = schemaOf("fal", id);
      const at = (size: string) => { const input = build(id, "9:16", size); return { sent: requestedImageSize(schema, input), free: atDefaultImageSize(schema, input), held: lineCost(listedRateFromRaw(id, ratesOf("fal", id), requestedImageSize(schema, input)), 1) }; };
      expect(at("1080p"), id).toMatchObject({ sent: "1080p", free: true });
      expect(at("720p"), id).toMatchObject({ sent: "720p", free: true });
      expect(at("1440p"), id).toMatchObject({ sent: "1440p", free: false });
      expect(shown("fal", id, "1440p"), id).toBe(at("1440p").held);
      expect(shown("fal", id), id).toBe(at("1080p").held);
    }
    // Qwen's page prices 1K and 2K pictures; a full HD frame is past 1K, so it is held at the 2K price.
    expect(held("fal", "alibaba/qwen-image-3/text-to-image", "1080p").microUsd).toBe(75_000);
  });
});

describe("the schema check reads a width and height", () => {
  it("passes a frame inside the model's limits and names one outside them", async () => {
    const { inputProblems } = await import("./input-check.js");
    const schema = schemaOf("fal", "alibaba/qwen-image-3/text-to-image");
    expect(inputProblems({ prompt: "x", image_size: { width: 1088, height: 1920 } }, schema)).toEqual([]);
    expect(inputProblems({ prompt: "x", image_size: "portrait_16_9" }, schema)).toEqual([]);
    expect(inputProblems({ prompt: "x", image_size: { width: 20000, height: 1920 } }, schema)).toEqual([{ field: "image_size.width", problem: "20000 is above the most it takes, 14142" }]);
    expect(inputProblems({ prompt: "x", image_size: "huge" }, schema).length).toBe(1);
  });
});

describe("a model whose size field names shapes only", () => {
  const schema = {
    components: { schemas: { Input: { type: "object", properties: {
      prompt: { type: "string" },
      image_size: { type: "string", enum: ["square_hd", "square", "portrait_4_3", "portrait_16_9", "landscape_4_3", "landscape_16_9"], default: "square_hd" },
    } } } },
  } as unknown as OpenApiSchema;

  it("is sent the preset of the shape picked, the larger of two alike, and offers only the shapes it makes", () => {
    const sent = (aspectRatio: string) => (buildImageInput(schema, { ...emptyImagePayload(), prompt: "x", resolution: imageResolution(schema), aspectRatio: aspectRatio as never }, {}) as Record<string, unknown>).image_size;
    expect(sent("9:16")).toBe("portrait_16_9");
    expect(sent("16:9")).toBe("landscape_16_9");
    expect(sent("1:1")).toBe("square_hd");
    const caps = outputCapabilities(schema, { provider: "fal", id: "x", version: null }, "still");
    if (caps.status !== "ready") throw new Error("x");
    expect(caps.aspect).toEqual({ kind: "choices", values: ["16:9", "9:16", "1:1", "4:3", "3:4"] });
    // No size to choose: its presets are shapes, and none is shown by name.
    expect(caps.resolutions).toEqual([]);
    expect(atDefaultImageSize(schema, { prompt: "x", image_size: "portrait_16_9" })).toBe(true);
  });
});

describe("every pinned picture model, every shape it offers", () => {
  const pins = [...new Set(providerPresets().filter((pin) => pin.role === "image" || pin.role === "imageEdit").map((pin) => `${pin.provider} ${pin.id}`))].sort();

  /** The width over height a built request asks for, from whichever field carries the shape; null when the model decides. */
  function shapeSent(input: Record<string, unknown>): number | null {
    for (const key of ["image_size", "size", "resolution"]) {
      const v = input[key];
      if (v && typeof v === "object") { const { width, height } = v as { width: number; height: number }; return width / height; }
      if (typeof v === "string" && presetRatio(v) !== null) return presetRatio(v);
    }
    const a = input.aspect_ratio;
    if (typeof a !== "string") return null;
    const wh = /^(\d+)x(\d+)$/.exec(a);
    if (wh) return Number(wh[1]) / Number(wh[2]);
    const r = /^(\d+):(\d+)$/.exec(a);
    return r ? Number(r[1]) / Number(r[2]) : null;
  }

  it("sends the shape picked, at a size the schema takes, full HD or above by default", async () => {
    const { inputProblems } = await import("./input-check.js");
    for (const key of pins) {
      const [provider, id] = key.split(" ") as [string, string];
      const schema = schemaOf(provider, id);
      const caps = outputCapabilities(schema, { provider: provider as "fal", id, version: null }, "still");
      if (caps.status !== "ready") throw new Error(key);
      expect(caps.aspect.kind, key).toBe("choices");
      if (caps.aspect.kind !== "choices") continue;
      for (const aspect of caps.aspect.values) for (const size of caps.resolutions.length ? caps.resolutions : ["model default"]) {
        const input = buildImageInput(schema, { ...emptyImagePayload(), prompt: "x", resolution: size, aspectRatio: aspect }, schemaTakesImageIn(schema) ? { references: ["https://files.example/a.png"] } : {}) as Record<string, unknown>;
        expect(inputProblems(input, schema), `${key} ${aspect} ${size}`).toEqual([]);
        const [w, h] = aspect.split(":").map(Number) as [number, number];
        const shape = shapeSent(input);
        expect(shape, `${key} ${aspect} ${size}`).not.toBeNull();
        // Width and height are rounded to the multiple the model asks for: within 3% of the shape picked.
        expect(Math.abs(Math.log(shape! / (w / h))), `${key} ${aspect} ${size}`).toBeLessThan(0.03);
      }
      // The default: a width and height has a long edge of at least 1920 at every shape; a listed tier is the full HD one.
      const fallback = caps.defaultResolution;
      for (const aspect of caps.aspect.values) {
        const input = buildImageInput(schema, { ...emptyImagePayload(), prompt: "x", resolution: fallback, aspectRatio: aspect }, {}) as Record<string, unknown>;
        const dims = Object.values(input).find((v): v is { width: number; height: number } => Boolean(v && typeof v === "object" && "width" in v));
        if (dims) expect(Math.max(dims.width, dims.height), `${key} ${aspect}`).toBeGreaterThanOrEqual(1920);
      }
      if (caps.resolutions.length) expect(sizeTierEdge(fallback)! >= 1920 || fallback === defaultSizeTier(caps.resolutions), key).toBe(true);
    }
  });

  it("labels every size in plain words, never a preset name", () => {
    for (const key of pins) {
      const [provider, id] = key.split(" ") as [string, string];
      const caps = outputCapabilities(schemaOf(provider, id), { provider: provider as "fal", id, version: null }, "still");
      if (caps.status !== "ready") throw new Error(key);
      for (const value of caps.resolutions) {
        const word = caps.sizeLabels?.[value] ?? value;
        expect(word, key).toMatch(/^(HD|Full HD|2K|4K|\d+(\.\d+)?K)$/);
      }
    }
  });

  it("prices a larger size at least as high as a smaller one, and the size asked is the size held", () => {
    for (const key of pins) {
      const [provider, id] = key.split(" ") as [string, string];
      const tiers = [...imageSizeTiers(schemaOf(provider, id))].sort((a, b) => sizeTierEdge(a)! - sizeTierEdge(b)!);
      const prices = tiers.map((size) => held(provider, id, size));
      for (const [i, p] of prices.entries()) {
        expect(p.sent, `${key} ${tiers[i]}`).toBe(tiers[i]);
        expect(shown(provider, id, tiers[i]), `${key} ${tiers[i]}`).toBe(p.microUsd);
        if (i) expect(p.microUsd!, `${key} ${tiers[i]}`).toBeGreaterThanOrEqual(prices[i - 1]!.microUsd!);
      }
    }
    // GPT Image 2 is billed by the tokens a frame makes: each size is held at its own top, not the 4K price.
    expect(["720p", "1080p", "1440p", "2160p"].map((size) => held("fal", "openai/gpt-image-2", size).microUsd)).toEqual([240_000, 320_000, 430_000, 500_000]);
    expect(["720p", "1080p", "1440p", "2160p"].map((size) => held("fal", "openai/gpt-image-2/edit", size).microUsd)).toEqual([370_000, 450_000, 560_000, 630_000]);
  });
});

describe("the fake provider's picture models", () => {
  it("size and shape a picture as the recorded model does", async () => {
    const { fakeFind } = await import("./fake/catalog.js");
    for (const id of ["alibaba/qwen-image-3/text-to-image", "alibaba/qwen-image-3/edit", "openai/gpt-image-2", "openai/gpt-image-2/edit"]) {
      const fake = fakeFind("fal", id)!.schema as OpenApiSchema;
      const real = schemaOf("fal", id);
      const caps = (schema: OpenApiSchema | undefined) => { const c = outputCapabilities(schema, { provider: "fal", id, version: null }, "still"); if (c.status !== "ready") throw new Error(id); return [c.aspect, c.resolutions, c.defaultResolution, c.sizeLabels]; };
      expect(caps(fake), id).toEqual(caps(real));
      const sent = (schema: OpenApiSchema | undefined) => (buildImageInput(schema, { ...emptyImagePayload(), prompt: "x", resolution: "1080p", aspectRatio: "9:16" }, {}) as Record<string, unknown>).image_size;
      expect(sent(fake), id).toEqual({ width: 1088, height: 1920 });
    }
  });
});
