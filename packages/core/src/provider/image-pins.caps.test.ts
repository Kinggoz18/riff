import { describe, expect, it } from "vitest";
import { imageReferenceCap } from "../jobs/image.js";
import qwen from "./fixtures/image-pins/alibaba__qwen-image-3.json";
import falQwen from "./fixtures/image-pins/alibaba__qwen-image-3__edit.json";
import seedream45 from "./fixtures/image-pins/bytedance__seedream-4.5.json";
import seedream5 from "./fixtures/image-pins/bytedance__seedream-5-pro.json";
import bananaPro from "./fixtures/image-pins/fal-ai__nano-banana-pro__edit.json";
import banana from "./fixtures/image-pins/google__nano-banana-2.1__edit.json";
import gptImage2 from "./fixtures/image-pins/openai__gpt-image-2.json";
import snap from "./fal/schema-snapshot.json";
import { REPLICATE_SCHEMA_SNAPSHOT } from "./replicate/snapshot.js";
import { providerPresets } from "./presets.js";
import { capabilitiesFromSchema, type OpenApiSchema } from "./schema.js";

const SCHEMAS: Record<string, OpenApiSchema> = {
  "replicate alibaba/qwen-image-3": qwen as OpenApiSchema,
  "fal alibaba/qwen-image-3/edit": falQwen as OpenApiSchema,
  "fal openai/gpt-image-2": (snap as unknown as Record<string, OpenApiSchema>)["openai/gpt-image-2"]!,
  "fal openai/gpt-image-2/edit": (snap as unknown as Record<string, OpenApiSchema>)["openai/gpt-image-2/edit"]!,
  "fal alibaba/qwen-image-3/text-to-image": (snap as unknown as Record<string, OpenApiSchema>)["alibaba/qwen-image-3/text-to-image"]!,
  "replicate bytedance/seedream-4.5": seedream45 as OpenApiSchema,
  "replicate bytedance/seedream-5-pro": seedream5 as OpenApiSchema,
  "fal google/nano-banana-2.1/edit": banana as OpenApiSchema,
  "fal fal-ai/nano-banana-pro/edit": bananaPro as OpenApiSchema,
  "replicate openai/gpt-image-2": gptImage2 as OpenApiSchema,
  "replicate google/nano-banana-2.1": REPLICATE_SCHEMA_SNAPSHOT["google/nano-banana-2.1"]!,
  "replicate google/nano-banana-3": REPLICATE_SCHEMA_SNAPSHOT["google/nano-banana-3"]!,
  "replicate openai/gpt-image-2.6-sunburst": REPLICATE_SCHEMA_SNAPSHOT["openai/gpt-image-2.6-sunburst"]!,
  ...Object.fromEntries(["google/nano-banana-3", "google/nano-banana-3/edit", "openai/gpt-image-2.6/sunburst/text-to-image", "openai/gpt-image-2.6/sunburst/edit"]
    .map((id) => [`fal ${id}`, (snap as unknown as Record<string, OpenApiSchema>)[id]!])),
  "replicate google/nano-banana-pro": REPLICATE_SCHEMA_SNAPSHOT["google/nano-banana-pro"]!,
};

const STILL_CAP: Record<string, number> = {
  "replicate alibaba/qwen-image-3": 1,
  "fal alibaba/qwen-image-3/edit": 3,
  "fal alibaba/qwen-image-3/text-to-image": 0,
  "fal openai/gpt-image-2": 0,
  "fal openai/gpt-image-2/edit": 16,
  "replicate bytedance/seedream-4.5": 14,
  "replicate bytedance/seedream-5-pro": 10,
  "fal google/nano-banana-2.1/edit": 14,
  "fal fal-ai/nano-banana-pro/edit": 14,
  "replicate openai/gpt-image-2": 14,
  "replicate google/nano-banana-2.1": 14,
  "replicate google/nano-banana-pro": 14,
  "replicate google/nano-banana-3": 14,
  "replicate openai/gpt-image-2.6-sunburst": 14,
  "fal google/nano-banana-3": 0,
  "fal google/nano-banana-3/edit": 14,
  "fal openai/gpt-image-2.6/sunburst/text-to-image": 0,
  "fal openai/gpt-image-2.6/sunburst/edit": 16,
};

function stillCap(schema: OpenApiSchema): number {
  const caps = capabilitiesFromSchema(schema);
  return imageReferenceCap(caps.referenceImageMax, caps.imageIn, caps.imagesIn);
}

describe("live image pin still caps", () => {
  it("covers every Image and Image edit pin we load", () => {
    const pins = providerPresets().filter((pin) => pin.role === "image" || pin.role === "imageEdit");
    expect(pins).toHaveLength(28);
    const ids = [...new Set(pins.map((pin) => `${pin.provider} ${pin.id}`))].sort();
    expect(ids).toEqual(Object.keys(STILL_CAP).sort());
    for (const pin of pins) {
      const key = `${pin.provider} ${pin.id}`;
      const schema = SCHEMAS[key];
      expect(schema, key).toBeTruthy();
      if (!schema) continue;
      expect(stillCap(schema), `${pin.provider} ${pin.role} ${pin.tier} ${pin.id}`).toBe(STILL_CAP[key]);
    }
  });
});
