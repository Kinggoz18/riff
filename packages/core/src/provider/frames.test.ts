import { describe, expect, it } from "vitest";
import { FRAME_SAMPLE_MAX, frameSampleCount, shouldSampleVideoFrames } from "./frames.js";
import { capabilitiesFromSchema, type JsonSchema, type OpenApiSchema } from "./schema.js";
import { imageOnlyVisionSchema, mediaVisionSchema } from "./fake/schemas.js";

const uri = { type: "string", format: "uri" } satisfies JsonSchema;

function wrap(properties: Record<string, JsonSchema>, required: string[] = []): OpenApiSchema {
  return { components: { schemas: { Input: { properties, required }, Output: { type: "string" } } } };
}

describe("frame sampling", () => {
  it("samples stills when the model takes images and not video", () => {
    const stills = capabilitiesFromSchema(imageOnlyVisionSchema());
    expect(shouldSampleVideoFrames(stills)).toBe(true);
    const native = capabilitiesFromSchema(
      wrap({ prompt: { type: "string" }, images: { type: "array", items: uri }, videos: { type: "array", items: uri } }, ["prompt"]),
    );
    expect(shouldSampleVideoFrames(native)).toBe(false);
    expect(shouldSampleVideoFrames(capabilitiesFromSchema(mediaVisionSchema()))).toBe(false);
  });

  it("takes 1 frame per second up to 12", () => {
    expect(frameSampleCount(0)).toBe(1);
    expect(frameSampleCount(1)).toBe(1);
    expect(frameSampleCount(5.9)).toBe(5);
    expect(frameSampleCount(40)).toBe(FRAME_SAMPLE_MAX);
  });
});
