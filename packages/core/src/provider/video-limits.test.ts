import { describe, expect, it } from "vitest";
import { videoLimitsFromSchema, resolutionPixels, capabilitiesFromSchema, type JsonSchema } from "./schema.js";
import { pickResolutions } from "../draft/pick.js";
import { assignSourceVideo, assignGuideVideo } from "./face.js";
import { fakeCatalog } from "./fake/catalog.js";
import { routerPinSchema } from "./fake/schemas.js";

const limits = (properties: Record<string, JsonSchema>) => videoLimitsFromSchema({ components: { schemas: { Input: { properties } } } });
describe("video limits", () => {
  it.each(["reference_videos", "video_urls", "reference_video_urls"])("binds source and guide arrays using %s", key => {
    const props = { [key]: { type: "array", items: { type: "string" } } };
    const source = {};
    assignSourceVideo(source, props, "source");
    expect(source).toEqual({ [key]: ["source"] });
    const guide = {};
    assignGuideVideo(guide, props, "guide");
    expect(guide).toEqual({ [key]: ["guide"] });
  });
  it("keeps source seconds separate from output and treats -1 as no minimum", () => {
    const value = limits({ duration: { type: "integer", minimum: -1, maximum: 15 }, reference_video: { description: "3-10s, max 200MB", type: "string" } });
    expect(value.sourceClip).toMatchObject({ min: 3, max: 10, sizeMb: 200, count: 1 });
    expect(value.output).toMatchObject({ min: null, max: 15, step: 1, resolutions: "none" });
    expect(limits({ duration: { enum: [-1, 4, 5, 6] } }).output.min).toBeNull();
  });
  it("reads example sizes as an area window, not the p labels as pixel sides", () => {
    const value = limits({ reference_videos: { type: "array", maxItems: 3, description: "Each video must be between ~480p (640x640) and ~720p (834x1112) in resolution." } }).sourceClip;
    expect(value.pxArea).toEqual([640 * 640, 834 * 1112]);
    expect(value.pxRange).toBeNull();
  });
  it("reads aggregate limits, count, size, pixels and fps", () => {
    expect(limits({ video_urls: { type: "array", maxItems: 3, description: "combined duration between 2 and 15 seconds, total size under 50 MB. Between ~480p and ~720p. At least 16 fps." } }).sourceClip).toEqual({ min: 2, max: 15, totalMax: 15, count: 3, sizeMb: 50, pxRange: [480, 720], minFps: 16 });
    expect(resolutionPixels("4k")).toBe(2160);
  });
  it("does not infer source support from nested element videos or invent a resolution", () => {
    const schema = { components: { schemas: { Input: { properties: { elements: { type: "array", items: { properties: { video_url: { type: "string" } } } } } } } } };
    expect(capabilitiesFromSchema(schema).sourceClip.count).toBe(0);
    expect(pickResolutions(capabilitiesFromSchema(schema)).draftResolution).toBe("model default");
  });
  it("does not invent a one-video cap for arrays whose schemas omit a count", () => {
    expect(limits({ reference_videos: { type: "array", description: "Up to 15 seconds total." } }).sourceClip).toMatchObject({ count: null, totalMax: 15 });
  });
  it("reads mode resolutions from schema descriptions before model gap overrides", () => {
    const schema = { components: { schemas: { Input: { properties: { mode: { type: "string", enum: ["std", "pro", "4k"], description: "std (540p), pro (1440p), 4k" } } } } } };
    expect(videoLimitsFromSchema(schema, "kwaivgi/kling-v3-omni-video").output.modeResolutions).toEqual({ std: "540p", pro: "1440p", "4k": "4k" });
  });
  it("fake schemas match the known values listed in the bug reports", () => {
    const models = [...fakeCatalog("fal"), ...fakeCatalog("replicate")];
    for (const row of models.filter(row => row.id.includes("kling-video/o3"))) {
      expect(row.caps.output.resolutions).toBe("none");
      expect(pickResolutions(row.caps).draftResolution).toBe("model default");
      expect(row.caps.sourceClip.count).toBe(0);
      expect(row.caps.output).toMatchObject({ min: 3, max: 15, step: 1 });
    }
    const kling = models.find(row => row.id === "kwaivgi/kling-v3-omni-video")!;
    expect(kling.caps.sourceClip).toMatchObject({ min: 3, max: 10, count: 1, sizeMb: 200, pxRange: [720, 2160] });
    expect(kling.caps.output.referenceSettings?.excludedResolutions).toEqual(["4k"]);
    expect(kling.caps.output.resolutions).toEqual(expect.arrayContaining(["720p", "1080p", "4k"]));
    for (const row of models.filter(row => row.id.includes("seedance-2.0"))) {
      expect(row.caps.output.max).toBe(15);
      expect(row.caps.sourceClip.totalMax).toBe(15);
      if (row.provider === "fal") {
        expect(row.caps.sourceClip).toMatchObject({ min: 2, count: 3, sizeMb: 50 });
      }
      // Replicate lists the floor as -1; the model itself refuses under 4 s (live error E006), so 4 is the floor.
      expect(row.caps.output.min).toBe(4);
    }
    const veo = models.find(row => row.id === "google/veo-3.1")!;
    expect(veo.caps.sourceClip.count).toBe(0);
    expect(veo.caps.output).toMatchObject({ durations: [4, 6, 8], resolutions: ["720p", "1080p"], referenceSettings: { durationSec: 8, maxWithEndFrame: 0 } });
    expect(veo.caps.output.referenceSettings).not.toHaveProperty("aspectRatio");
    expect(models.find(row => row.id.startsWith("alibaba/wan-3"))!.caps.output).toMatchObject({ min: null, max: null });
    expect(models.find(row => row.id.startsWith("alibaba/wan-3"))!.caps.sourceClip).toMatchObject({ max: 15, totalMax: 15, count: 5, minFps: 16 });
  });
  it("reads Fal clip duration from x-fal and keeps Kling motion-control at 30 s", () => {
    const schema = {
      components: {
        schemas: {
          Input: {
            properties: {
              video_url: {
                type: "string",
                "x-fal": { min_duration: 3, max_duration: 30.05, max_file_size: 104857600, min_width: 340, max_width: 3850 },
              },
            },
          },
        },
      },
    };
    expect(videoLimitsFromSchema(schema).sourceClip).toMatchObject({ min: 3, max: 30.05, sizeMb: 104.8576, count: 1, pxRange: [340, 3850] });
    expect(videoLimitsFromSchema({ components: { schemas: { Input: { properties: { video: { type: "string" } } } } } }, "kwaivgi/kling-v3-motion-control").sourceClip).toMatchObject({ min: 3, max: 30, sizeMb: 100, count: 1, pxRange: [340, 3850] });
  });
});

describe("a duration floor listed as -1", () => {
  it("takes the real floor from the description", () => {
    const out = limits({ duration: { type: "integer", minimum: -1, maximum: 15, description: "Duration must be between 4 and 15 seconds, or -1 for intelligent duration." } }).output;
    expect(out.min).toBe(4);
    expect(out.max).toBe(15);
  });

  it("knows the Seedance 2.0 floor when the schema lists only -1", () => {
    const schema = { components: { schemas: { Input: { properties: { duration: { type: "integer", minimum: -1, maximum: 15 } } } } } };
    expect(videoLimitsFromSchema(schema, "bytedance/seedance-2.0").output.min).toBe(4);
    expect(videoLimitsFromSchema(schema, "bytedance/seedance-2.0-fast").output.min).toBe(4);
    expect(videoLimitsFromSchema(schema, "some/other-model").output.min).toBeNull();
  });
});

describe("MiniMax H3 and H3 Max", () => {
  it("make their own sound: H3 with every clip and no switch for it, H3 Max with one", () => {
    const caps = (id: string) => capabilitiesFromSchema(routerPinSchema(id), id);
    expect(caps("minimax/h3/reference-to-video")).toMatchObject({ nativeAudio: false, alwaysAudio: true });
    expect(caps("minimax/h3-max/reference-to-video")).toMatchObject({ nativeAudio: true, alwaysAudio: false });
    // Its words only explain a layout clip, so it is told no line and is asked for no speech.
    expect(caps("minimax/h3-max/3d-to-video")).toMatchObject({ nativeAudio: false, alwaysAudio: false });
  });
});

describe("Kling 4.0", () => {
  const pin = fakeCatalog("replicate").find(row => row.id === "kwaivgi/kling-v4.0");
  it("is listed with the model card's lengths, sizes and 10-image cap", () => {
    expect(pin).toBeTruthy();
    const { output } = videoLimitsFromSchema(pin!.schema, "kwaivgi/kling-v4.0");
    expect([output.min, output.max]).toEqual([3, 30]);
    expect(output.resolutions).toEqual(["720p", "1080p"]);
    expect(output.referenceSettings?.maxReferenceImages).toBe(10);
  });
  it("names reference images @image_N and hides a character's name behind that label", async () => {
    const { imageReferenceLabel, referenceLegend, referenceHandles } = await import("./face.js");
    expect(imageReferenceLabel(pin!.schema, 2, "", "kwaivgi/kling-v4.0")).toBe("@image_2");
    const slots = [{ url: "https://x/a", role: "identity" as const, strength: 1, character: "Naruto" }];
    expect(referenceLegend(pin!.schema, slots, "", undefined, "kwaivgi/kling-v4.0", true)).toBe("@image_1: identity of this character, keep face and features.");
    expect(referenceHandles(pin!.schema, slots, "", undefined, "kwaivgi/kling-v4.0").get("naruto")).toBe("@image_1");
  });
});

describe("the clip an edit model takes, as its schema and page say it", () => {
  it("reads every way a model states its longest clip, and never a limit meant for another way of sending", async () => {
    const { REPLICATE_SCHEMA_SNAPSHOT } = await import("./replicate/snapshot.js");
    const { FAL_SCHEMA_SNAPSHOT } = await import("./fal/snapshot.js");
    const field = (description: string) => ({ components: { schemas: { Input: { type: "object", properties: { video: { type: "string", format: "uri", description } } } } } });
    // "Maximum video duration is 30 seconds." on the clip field.
    expect(videoLimitsFromSchema(field("The video to modify. Maximum video size is 100mb. Maximum video duration is 30 seconds.") as never).sourceClip).toMatchObject({ max: 30, sizeMb: 100 });
    // Replicate's own pins: the clip each takes, from its schema's words.
    expect(videoLimitsFromSchema(REPLICATE_SCHEMA_SNAPSHOT["kwaivgi/kling-o1"], "kwaivgi/kling-o1").sourceClip).toMatchObject({ min: 3, max: 10, sizeMb: 200 });
    expect(videoLimitsFromSchema(REPLICATE_SCHEMA_SNAPSHOT["google/gemini-omni-1.2-flash"], "google/gemini-omni-1.2-flash").sourceClip).toMatchObject({ max: 15 });
    // A clip to edit named base_video is a clip: its own words give its limits.
    expect(videoLimitsFromSchema(REPLICATE_SCHEMA_SNAPSHOT["kwaivgi/kling-v4-flash"], "kwaivgi/kling-v4-flash").sourceClip).toMatchObject({ min: 3, max: 20, sizeMb: 300, pxRange: [700, 4553] });
    expect(videoLimitsFromSchema(REPLICATE_SCHEMA_SNAPSHOT["kwaivgi/kling-v4.0"], "kwaivgi/kling-v4.0").sourceClip).toMatchObject({ min: 3, max: 30, totalMax: 30, sizeMb: 300 });
    // Limits a page states and a schema does not: Mirelo cuts a clip at 10 seconds, Bria's clip matte takes up to 60.
    expect(videoLimitsFromSchema(REPLICATE_SCHEMA_SNAPSHOT["mirelo/video-to-sfx-v1.5"], "mirelo/video-to-sfx-v1.5").sourceClip.max).toBe(10);
    expect(videoLimitsFromSchema(field("URL of the video file") as never, "bria/video-remove-background").sourceClip.max).toBe(60);
    expect(videoLimitsFromSchema(field("URL of the video file") as never, "someone/other").sourceClip.max).toBeNull();
    // "Videos are limited to 5 minutes." once, in the model's about text.
    for (const id of ["topaz/upscale/video/precision", "topaz/upscale/video/generative"]) expect(videoLimitsFromSchema(FAL_SCHEMA_SNAPSHOT[id], id).sourceClip.max).toBe(300);
    // "a base64 data URI up to 8 MB" limits only an inline clip; Riff sends a link.
    expect(videoLimitsFromSchema(FAL_SCHEMA_SNAPSHOT["mirelo-ai/sfx2.0/video-to-audio"], "mirelo-ai/sfx2.0/video-to-audio").sourceClip.sizeMb).toBeNull();
    expect(videoLimitsFromSchema(field("The clip. Max video length of 45 seconds.") as never).sourceClip.max).toBe(45);
    expect(videoLimitsFromSchema(field("Clips are limited to 2 minutes.") as never).sourceClip.max).toBe(120);
    expect(videoLimitsFromSchema(field("Any clip, as a URL or a data URI up to 10 MB.") as never).sourceClip.sizeMb).toBeNull();
  });
});
