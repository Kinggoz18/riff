import { describe, expect, it } from "vitest";
import { buildImageInput, emptyImagePayload, imageResolution } from "../jobs/image.js";
import { FAL_SCHEMA_SNAPSHOT } from "./fal/snapshot.js";
import { atDefaultImageSize, customDimensions, customSizeField, keptShapeInput, nearestAspectRatio, requestedImageSize } from "./image-size.js";
import { inputProblems } from "./input-check.js";
import { providerPresets } from "./presets.js";
import { REPLICATE_SCHEMA_SNAPSHOT } from "./replicate/snapshot.js";
import type { OpenApiSchema } from "./schema.js";

const schemaOf = (provider: string, id: string): OpenApiSchema => (provider === "fal" ? FAL_SCHEMA_SNAPSHOT : REPLICATE_SCHEMA_SNAPSHOT)[id]!;
const SHAPES = { portrait: { width: 1080, height: 1920 }, square: { width: 1024, height: 1024 }, odd: { width: 1600, height: 1000 } } as const;
const SHAPE_FIELDS = ["aspect_ratio", "image_size", "size", "resolution", "match_input_image"];

/** The size and shape fields of an edit of an upload with no recorded aspect, at the model's default size. */
function sent(provider: string, id: string, shape: { width: number; height: number } | null, aspectRatio = "16:9", resolution?: string) {
  const schema = schemaOf(provider, id);
  const input = buildImageInput(schema, { ...emptyImagePayload(), prompt: "Change this: warmer light.", useAs: "edit", aspectRatio: aspectRatio as "16:9", resolution: resolution ?? imageResolution(schema), ...(shape ? { keepShape: { assetId: "ast_up", ...shape } } : {}) }, { slots: [{ url: "https://files.example/up.png", role: "object", strength: 1 }] }) as Record<string, unknown>;
  return { input, fields: Object.fromEntries(Object.entries(input).filter(([key]) => SHAPE_FIELDS.includes(key))) };
}

/**
 * Every pinned picture edit model, an upload of each shape with no recorded aspect. A size field that takes a width and height
 * gets the upload's shape at Full HD; an aspect list gets its nearest shape (an exact frame where it lists frames) when that is
 * within 3%, else the model's own "match the input" or "auto".
 */
const EXPECTED: Record<string, Record<keyof typeof SHAPES, Record<string, unknown>>> = {
  "replicate alibaba/qwen-image-3": {
    portrait: { aspect_ratio: "9:16" }, square: { aspect_ratio: "1:1" }, odd: { aspect_ratio: "3:2", match_input_image: true },
  },
  "replicate bytedance/seedream-4.5": {
    portrait: { aspect_ratio: "9:16", size: "2K" }, square: { aspect_ratio: "1:1", size: "2K" }, odd: { aspect_ratio: "match_input_image", size: "2K" },
  },
  "replicate google/nano-banana-2.1": {
    portrait: { aspect_ratio: "9:16", resolution: "2K" }, square: { aspect_ratio: "1:1", resolution: "2K" }, odd: { aspect_ratio: "match_input_image", resolution: "2K" },
  },
  "replicate google/nano-banana-3": {
    portrait: { aspect_ratio: "9:16", resolution: "2K" }, square: { aspect_ratio: "1:1", resolution: "2K" }, odd: { aspect_ratio: "match_input_image", resolution: "2K" },
  },
  "replicate openai/gpt-image-2.6-sunburst": {
    portrait: { aspect_ratio: "1152x2048" }, square: { aspect_ratio: "2048x2048" }, odd: { aspect_ratio: "auto" },
  },
  "fal google/nano-banana-3/edit": {
    portrait: { aspect_ratio: "9:16", resolution: "2K" }, square: { aspect_ratio: "1:1", resolution: "2K" }, odd: { aspect_ratio: "auto", resolution: "2K" },
  },
  "fal openai/gpt-image-2.6/sunburst/edit": {
    portrait: { image_size: { width: 1088, height: 1920 } }, square: { image_size: { width: 1920, height: 1920 } }, odd: { image_size: { width: 1920, height: 1200 } },
  },
  "replicate bytedance/seedream-5-pro": {
    portrait: { aspect_ratio: "9:16", size: "2K" }, square: { aspect_ratio: "1:1", size: "2K" }, odd: { aspect_ratio: "match_input_image", size: "2K" },
  },
  "replicate openai/gpt-image-2": {
    portrait: { aspect_ratio: "1152x2048" }, square: { aspect_ratio: "2048x2048" }, odd: { aspect_ratio: "auto" },
  },
  "replicate google/nano-banana-pro": {
    portrait: { aspect_ratio: "9:16", resolution: "2K" }, square: { aspect_ratio: "1:1", resolution: "2K" }, odd: { aspect_ratio: "match_input_image", resolution: "2K" },
  },
  "fal alibaba/qwen-image-3/edit": {
    portrait: { image_size: { width: 1088, height: 1920 } }, square: { image_size: { width: 1920, height: 1920 } }, odd: { image_size: { width: 1920, height: 1200 } },
  },
  "fal google/nano-banana-2.1/edit": {
    portrait: { aspect_ratio: "9:16", resolution: "2K" }, square: { aspect_ratio: "1:1", resolution: "2K" }, odd: { aspect_ratio: "auto", resolution: "2K" },
  },
  "fal fal-ai/nano-banana-pro/edit": {
    portrait: { aspect_ratio: "9:16", resolution: "2K" }, square: { aspect_ratio: "1:1", resolution: "2K" }, odd: { aspect_ratio: "auto", resolution: "2K" },
  },
  "fal openai/gpt-image-2/edit": {
    portrait: { image_size: { width: 1088, height: 1920 } }, square: { image_size: { width: 1920, height: 1920 } }, odd: { image_size: { width: 1920, height: 1200 } },
  },
};

describe("an edit with no shape picked keeps the picture's own shape", () => {
  const pins = [...new Set(providerPresets().filter((pin) => pin.role === "imageEdit").map((pin) => `${pin.provider} ${pin.id}`))].sort();

  it("covers every pinned picture edit model", () => {
    expect(pins).toEqual(Object.keys(EXPECTED).sort());
  });

  it("sends a portrait, a square and an odd-shaped upload in its own shape, in a request each schema takes", () => {
    for (const key of pins) {
      const [provider, id] = key.split(" ") as [string, string];
      for (const [name, shape] of Object.entries(SHAPES)) {
        const { input, fields } = sent(provider, id, shape);
        expect(fields, `${key} ${name}`).toEqual(EXPECTED[key]![name as keyof typeof SHAPES]);
        expect(inputProblems(input, schemaOf(provider, id)), `${key} ${name}`).toEqual([]);
      }
    }
  });

  it("a shape the person picks wins over the picture's own", () => {
    for (const key of pins) {
      const [provider, id] = key.split(" ") as [string, string];
      const picked = sent(provider, id, null, "16:9").fields;
      expect(picked, key).not.toEqual(EXPECTED[key]!.portrait);
      expect(JSON.stringify(picked), key).not.toMatch(/match_input|"auto"/);
    }
  });

  it("the size asked and its price follow the size, never the shape: free covers the default size only", () => {
    for (const key of pins) {
      const [provider, id] = key.split(" ") as [string, string];
      const schema = schemaOf(provider, id);
      const sizes = [imageResolution(schema), "4K", "1440p", "2160p"];
      for (const size of sizes) {
        const kept = sent(provider, id, SHAPES.portrait, "16:9", size).input;
        const picked = sent(provider, id, null, "9:16", size).input;
        expect(requestedImageSize(schema, kept), `${key} ${size}`).toBe(requestedImageSize(schema, picked));
        expect(atDefaultImageSize(schema, kept), `${key} ${size}`).toBe(atDefaultImageSize(schema, picked));
      }
    }
  });

  it("records Riff's aspect nearest the picture", () => {
    expect(nearestAspectRatio(SHAPES.portrait)).toBe("9:16");
    expect(nearestAspectRatio(SHAPES.square)).toBe("1:1");
    expect(nearestAspectRatio({ width: 1000, height: 1250 })).toBe("4:5");
  });

  it("never sends a width and height under the fewest pixels a model takes", () => {
    const custom = customSizeField(schemaOf("fal", "alibaba/qwen-image-3/edit"))!;
    expect(custom.minPixels).toBe(512 * 512);
    for (const [w, h] of [[1, 8], [8, 1], [1, 4]] as const) {
      const dims = customDimensions(custom, `${w}:${h}`, "720p");
      expect(dims.width * dims.height, `${w}:${h}`).toBeGreaterThanOrEqual(custom.minPixels);
      expect(inputProblems({ prompt: "x", image_size: dims, image_urls: ["https://files.example/a.png"] }, schemaOf("fal", "alibaba/qwen-image-3/edit"))).toEqual([]);
    }
  });

  it("a model with only a free aspect field is sent Riff's nearest aspect; one with a match switch turns it on only when nothing listed is close", () => {
    const free = { components: { schemas: { Input: { properties: { prompt: { type: "string" }, aspect_ratio: { type: "string" } } } } } } as OpenApiSchema;
    expect(keptShapeInput(free, SHAPES.portrait, "1K")).toEqual({ aspect_ratio: "9:16" });
    const qwen = schemaOf("replicate", "alibaba/qwen-image-3");
    expect(keptShapeInput(qwen, SHAPES.portrait, "1K")).toEqual({ aspect_ratio: "9:16" });
    expect(keptShapeInput(qwen, { width: 1000, height: 1250 }, "1K")).toEqual({ aspect_ratio: "3:4", match_input_image: true });
  });
});
