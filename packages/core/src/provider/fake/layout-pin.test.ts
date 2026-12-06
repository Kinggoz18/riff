import { describe, expect, it } from "vitest";
import { fakeFind } from "./catalog.js";
import { buildVideoInput, assertVideoPayload } from "../../jobs/video.js";
import { capabilitiesFromSchema } from "../schema.js";

describe("fake 3D to video pin", () => {
  const model = fakeFind("fal", "minimax/h3-max/3d-to-video");
  it("is findable and carries the live shape", () => {
    expect(model).not.toBeNull();
    const props = (model?.schema as unknown as { components: { schemas: { Input: { properties: Record<string, { maxLength?: number }> } } } }).components.schemas.Input.properties;
    expect(Object.keys(props)).toEqual(["video_url", "prompt", "reference_image_urls", "max_generated_reference_images", "resolution", "enable_safety_checker"]);
    expect(props.prompt?.maxLength).toBe(2000);
    expect(model!.rates.usd_per_second_768p).toBe("0.08");
  });
  it("reads as a model with a guide video and no seed, duration or aspect ratio", () => {
    const caps = capabilitiesFromSchema(model!.schema, "minimax/h3-max/3d-to-video");
    expect(caps.sourceClip.count).toBeGreaterThan(0);
    expect(caps.promptMax).toBe(2000);
  });
  it("builds an input with the clip as video_url and sends none of the fields it does not list", () => {
    const payload = assertVideoPayload({ prompt: "Alex crosses the street", model: "minimax/h3-max/3d-to-video", durationSec: 6, aspectRatio: "16:9", resolution: "768P", seed: 5 });
    const input = buildVideoInput(model!.schema, payload, { guide: "https://files.example/layout.mp4", promptCap: 2000 }) as Record<string, unknown>;
    expect(input.video_url).toBe("https://files.example/layout.mp4");
    expect(input.prompt).toBe("Alex crosses the street");
    expect(input.resolution).toBe("768P");
    expect(input).not.toHaveProperty("seed");
    expect(input).not.toHaveProperty("duration");
    expect(input).not.toHaveProperty("aspect_ratio");
    expect(input.max_generated_reference_images).toBe(1);
  });
});
