import { describe, expect, it } from "vitest";
import { assertCutoutPayload, buildCutoutInput, buildMatteInput, cutoutImageField, cutoutModelFor, matteVideoField } from "./cutout.js";

const schema = (props: Record<string, unknown>) => ({ components: { schemas: { Input: { properties: props } } } });

describe("cutout job", () => {
  it("pins one model per provider and ignores a payload's own model id", () => {
    expect(cutoutModelFor("fal").id).toBe("fal-ai/birefnet/v2");
    expect(assertCutoutPayload({ assetId: "a", name: " Hero ", provider: "replicate", modelId: "evil/model" })).toEqual({ assetId: "a", name: "Hero", provider: "replicate", modelId: "lucataco/remove-bg", media: "image" });
    expect(() => assertCutoutPayload({ assetId: "", provider: "fal" })).toThrow();
    expect(() => assertCutoutPayload({ assetId: "a", provider: "other" })).toThrow();
  });
  it("finds the picture field in the live schema and sends only that", () => {
    expect(buildCutoutInput(schema({ image: { type: "string" }, threshold: { type: "number" } }) as never, "https://x/p.png")).toEqual({ image: "https://x/p.png" });
    expect(cutoutImageField(schema({ image_url: { type: "string" } }) as never)).toBe("image_url");
    expect(cutoutImageField(schema({ source_image: { type: "string" } }) as never)).toBe("source_image");
    expect(cutoutImageField(schema({ images: { type: "array" }, prompt: { type: "string" } }) as never)).toBeNull();
    expect(() => buildCutoutInput(schema({ prompt: { type: "string" } }) as never, "u")).toThrow(/picture input/);
  });
});

describe("video matting", () => {
  it("pins a video model per provider and keeps media in the payload", () => {
    expect(cutoutModelFor("replicate", "video").id).toBe("arielreplicate/robust_video_matting");
    expect(assertCutoutPayload({ assetId: "a", provider: "fal", media: "video" })).toMatchObject({ media: "video", modelId: "fal-ai/birefnet/v2/video" });
    expect(assertCutoutPayload({ assetId: "a", provider: "fal" }).media).toBe("image");
  });
  it("finds the clip field and asks for a matte only when the model offers one", () => {
    expect(matteVideoField(schema({ input_video: { type: "string" } }) as never)).toBe("input_video");
    expect(buildMatteInput(schema({ input_video: { type: "string" }, output_type: { type: "string", enum: ["green-screen", "alpha-mask"] } }) as never, "u")).toEqual({ input_video: "u", output_type: "alpha-mask" });
    expect(buildMatteInput(schema({ video_url: { type: "string" } }) as never, "u")).toEqual({ video_url: "u" });
    expect(() => buildMatteInput(schema({ prompt: { type: "string" } }) as never, "u")).toThrow(/video input/);
  });
});

