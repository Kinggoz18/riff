import { describe, expect, it } from "vitest";
import { assertCutoutPayload, buildCutoutInput, buildMatteInput, cutoutImageField, cutoutModelFor, matteResultName, matteVideoField } from "./cutout.js";

const schema = (props: Record<string, unknown>) => ({ components: { schemas: { Input: { properties: props } } } });

describe("cutout job", () => {
  it("pins one model per provider and ignores a payload's own model id", () => {
    expect(cutoutModelFor("fal").id).toBe("fal-ai/birefnet/v2");
    expect(assertCutoutPayload({ assetId: "a", name: " Hero ", provider: "replicate", modelId: "evil/model" })).toEqual({ assetId: "a", name: "Hero", provider: "replicate", modelId: "bria/remove-background", media: "image" });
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
    expect(cutoutModelFor("replicate", "video").id).toBe("bria/video-remove-background");
    expect(assertCutoutPayload({ assetId: "a", provider: "fal", media: "video" })).toMatchObject({ media: "video", modelId: "fal-ai/birefnet/v2/video" });
    expect(assertCutoutPayload({ assetId: "a", provider: "fal" }).media).toBe("image");
  });
  it("finds the clip field and asks for a matte only when the model offers one", () => {
    expect(matteVideoField(schema({ input_video: { type: "string" } }) as never)).toBe("input_video");
    expect(buildMatteInput(schema({ input_video: { type: "string" }, output_type: { type: "string", enum: ["green-screen", "alpha-mask"] } }) as never, "u")).toEqual({ input_video: "u", output_type: "alpha-mask" });
    expect(buildMatteInput(schema({ video_url: { type: "string" } }) as never, "u")).toEqual({ video_url: "u" });
    expect(() => buildMatteInput(schema({ prompt: { type: "string" } }) as never, "u")).toThrow(/video input/);
  });

  it("asks a clip model that paints its background for a transparent one, in a container that keeps it", () => {
    const schema = (props: Record<string, unknown>) => ({ components: { schemas: { Input: { properties: props } } } }) as never;
    const bria = schema({ video_url: { type: "string" }, background_color: { type: "string", enum: ["Transparent", "Black", "Green"] }, output_container_and_codec: { type: "string", enum: ["mp4_h264", "mov_proresks", "webm_vp9"] } });
    expect(buildMatteInput(bria, "https://x/clip.mp4")).toEqual({ video_url: "https://x/clip.mp4", background_color: "Transparent", output_container_and_codec: "webm_vp9" });
    const proresOnly = schema({ video_url: { type: "string" }, background_color: { type: "string", enum: ["Transparent"] }, output_container_and_codec: { type: "string", enum: ["mp4_h264", "mov_proresks"] } });
    expect(buildMatteInput(proresOnly, "u")).toMatchObject({ background_color: "Transparent", output_container_and_codec: "mov_proresks" });
    // A container list with nothing that keeps transparency: leave the model's defaults alone.
    expect(buildMatteInput(schema({ video_url: { type: "string" }, background_color: { type: "string", enum: ["Transparent"] }, output_container_and_codec: { type: "string", enum: ["mp4_h264"] } }), "u")).toEqual({ video_url: "u" });
    // No transparent choice, or no colour field at all: as before.
    expect(buildMatteInput(schema({ video_url: { type: "string" }, background_color: { type: "string", enum: ["Black", "Green"] } }), "u")).toEqual({ video_url: "u" });
    expect(buildMatteInput(schema({ video_url: { type: "string" } }), "u")).toEqual({ video_url: "u" });
  });

  it("builds Replicate's Bria requests from their own schemas: the picture alone, and a clip asked for a transparent WebM", () => {
    // The inputs as Bria's model pages list them.
    const picture = schema({
      image: { type: "string", format: "uri", description: "Image file" },
      image_url: { type: "string", description: "Image URL" },
      preserve_alpha: { type: "boolean", default: true },
      content_moderation: { type: "boolean", default: false },
    }) as never;
    expect(buildCutoutInput(picture, "https://x/p.png")).toEqual({ image: "https://x/p.png" });
    const clip = schema({
      video_url: { type: "string", description: "URL of the video file" },
      preserve_audio: { type: "boolean", default: true },
      background_color: { type: "string", enum: ["Transparent", "Black", "White", "Gray", "Red", "Green", "Blue"], default: "Transparent" },
      output_container_and_codec: { type: "string", enum: ["mp4_h264", "mp4_h265", "webm_vp9", "mov_h265", "mov_proresks", "mkv_h264", "mkv_h265", "mkv_vp9", "gif"], default: "webm_vp9" },
    }) as never;
    expect(buildMatteInput(clip, "https://x/clip.mp4")).toEqual({ video_url: "https://x/clip.mp4", background_color: "Transparent", output_container_and_codec: "webm_vp9" });
    expect(cutoutModelFor("replicate").id).toBe("bria/remove-background");
  });

  it("saves a clip result under its real container, so its transparency is read back", () => {
    expect(matteResultName("video/webm", "jobs/x/out")).toBe("result.webm");
    expect(matteResultName(null, "jobs/x/out.webm")).toBe("result.webm");
    expect(matteResultName("video/quicktime", "jobs/x/out")).toBe("result.mov");
    expect(matteResultName("video/mp4", "jobs/x/out.mp4")).toBe("result.mp4");
    expect(matteResultName(undefined, "jobs/x/out")).toBe("result.mp4");
  });
});
