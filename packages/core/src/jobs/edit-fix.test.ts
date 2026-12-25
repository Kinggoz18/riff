import { describe, expect, it } from "vitest";
import type { OpenApiSchema } from "../provider/schema.js";
import { askedSeconds, assertEditPayload, buildEditInput, editPrompt, editVideoPlan, isLocalFix, outputAsks, remakeProblem } from "./edit.js";

const schema = (properties: Record<string, unknown>): OpenApiSchema => ({ openapi: "3.0.0", components: { schemas: { Input: { type: "object", properties } } } }) as unknown as OpenApiSchema;
const uri = (description: string) => ({ type: "string", format: "uri", description });
// The shapes of the clip models read on 12 November, with each field's own words.
const OMNI = schema({ prompt: { type: "string" }, duration: { type: "integer", minimum: 3, maximum: 15, default: 5 }, aspect_ratio: { type: "string", enum: ["16:9", "9:16", "1:1"], default: "16:9" }, start_image: uri("First frame image."), end_image: uri("Last frame image. Requires start_image."), reference_video: uri("Reference video (.mp4/.mov). Duration 3-10s."), video_reference_type: { type: "string", enum: ["feature", "base"], default: "feature", description: "How to use reference video: 'feature' for style/camera reference, 'base' for video editing." }, keep_original_sound: { type: "boolean", default: true }, generate_audio: { type: "boolean" } });
const V4 = schema({ prompt: { type: "string" }, duration: { type: "integer", default: 5 }, resolution: { type: "string", enum: ["720p", "1080p"], default: "1080p" }, aspect_ratio: { type: "string", enum: ["16:9", "9:16", "1:1", "21:9"] }, start_image: uri("First frame."), end_image: uri("Last frame of the video."), base_video: uri("Video to edit (.mp4/.mov, 3-30 seconds). When set, the output keeps the length and aspect ratio of this video."), reference_videos: { type: "array", items: { type: "string", format: "uri" }, description: "Reference videos to take motion, camera work or style from." } });
const MODIFY = schema({ prompt: { type: "string" }, video: uri("The video to modify. Maximum video duration is 30 seconds."), mode: { type: "string", enum: ["adhere_1", "adhere_2", "flex_1", "reimagine_1"], description: "How closely the output should follow the source video." }, first_frame: uri("An optional first frame of the video to modify.") });
const REFERENCE_ONLY = schema({ prompt: { type: "string" }, image: uri("First frame."), reference_videos: { type: "array", items: { type: "string", format: "uri" }, description: "Reference videos for motion transfer and style." } });
const VEO = schema({ prompt: { type: "string" }, image: uri("Input image to start generating from."), last_frame: uri("Ending image for interpolation."), duration: { type: "integer", enum: [4, 6, 8], default: 8 }, aspect_ratio: { type: "string", enum: ["16:9", "9:16"], default: "16:9" }, resolution: { type: "string", enum: ["720p", "1080p"], default: "1080p" }, generate_audio: { type: "boolean", default: true } });
const fix = (over: Record<string, unknown> = {}) => assertEditPayload({ op: "fix", assetId: "ast_1", prompt: "her jacket is red", provider: "replicate", modelId: "m", take: TAKE, ...over });
const TAKE = { sourceJobId: "job_1", shotId: null, projectId: null };
const like = { width: 720, height: 1280, seconds: 4.04 };

describe("a clip is sent to be edited, never as a reference by default", () => {
  it("finds each model's edit field and sets its edit mode", () => {
    expect(editVideoPlan(OMNI)).toEqual({ field: "reference_video", set: { video_reference_type: "base" } });
    expect(editVideoPlan(V4)).toEqual({ field: "base_video", set: {} });
    expect(editVideoPlan(MODIFY)).toEqual({ field: "video", set: { mode: "adhere_1" } });
    expect(editVideoPlan(REFERENCE_ONLY)).toBeNull();
  });

  it("asks for the clip's own shape, size and length, keeps its sound and makes no new one", () => {
    expect(outputAsks(OMNI, like)).toEqual({ aspect_ratio: "9:16", duration: 4, keep_original_sound: true, generate_audio: false });
    expect(outputAsks(V4, like)).toEqual({ aspect_ratio: "9:16", resolution: "720p", duration: 4 });
    expect(outputAsks(VEO, { width: 1920, height: 1080, seconds: 2.5 })).toEqual({ aspect_ratio: "16:9", resolution: "1080p", duration: 4, generate_audio: false });
    expect(outputAsks(MODIFY, like)).toEqual({});
  });

  it("builds a look change as an edit on every edit model, and refuses a model that only takes a reference", () => {
    const omni = buildEditInput(OMNI, fix(), { video: "https://x/clip.mp4", like }) as Record<string, unknown>;
    expect(omni).toMatchObject({ reference_video: "https://x/clip.mp4", video_reference_type: "base", aspect_ratio: "9:16", keep_original_sound: true });
    expect(String(omni.prompt)).toContain("Change this: her jacket is red.");
    expect(buildEditInput(V4, fix(), { video: "https://x/clip.mp4", like })).toMatchObject({ base_video: "https://x/clip.mp4", aspect_ratio: "9:16", resolution: "720p" });
    expect((buildEditInput(V4, fix(), { video: "https://x/clip.mp4", like }) as Record<string, unknown>).reference_videos).toBeUndefined();
    expect(() => buildEditInput(REFERENCE_ONLY, fix(), { video: "https://x/clip.mp4", like })).toThrow(/cannot edit a clip/);
  });
});

describe("seconds that move wrong are made again between the clip's own frames", () => {
  const motion = fix({ fixKind: "motion", prompt: "she slows and rests her arms on the pool edge", startMs: 1500, endMs: 3000 });
  it("sends the frames and the length, no clip, and words that continue from the frame", () => {
    const input = buildEditInput(OMNI, motion, { first: "https://x/first.png", last: "https://x/last.png", like: { ...like, seconds: 1.5 } }) as Record<string, unknown>;
    expect(input).toMatchObject({ start_image: "https://x/first.png", end_image: "https://x/last.png", duration: 3, aspect_ratio: "9:16", generate_audio: false });
    expect(input.reference_video).toBeUndefined();
    expect(input.video_reference_type).toBeUndefined();
    expect(editPrompt(motion)).toMatch(/^Continue from this exact frame: she slows and rests her arms on the pool edge\./);
    expect(buildEditInput(VEO, motion, { first: "https://x/first.png", last: "https://x/last.png", like: { ...like, seconds: 1.5 } })).toMatchObject({ image: "https://x/first.png", last_frame: "https://x/last.png", duration: 4 });
  });

  // The same models on the provider that names its fields another way: the fields as its public pages list them.
  const O3 = schema({ prompt: { type: "string" }, start_image_url: uri(""), end_image_url: uri(""), image_urls: { type: "array" }, duration: { type: "string", enum: ["3", "4", "5", "10"] }, aspect_ratio: { type: "string", enum: ["16:9", "9:16"] }, generate_audio: { type: "boolean" } });
  const SEEDANCE = schema({ prompt: { type: "string" }, image_url: uri(""), end_image_url: uri(""), return_last_frame: { type: "boolean" }, duration: { type: "string", enum: ["auto", "4", "5", "6"] } });
  const NULLABLE = schema({ prompt: { type: "string" }, start_image_url: uri(""), end_image_url: uri(""), duration: { default: 10, anyOf: [{ type: "integer", minimum: 3, maximum: 45 }, { type: "null" }] } });
  const FROM_PICTURES = schema({ prompt: { type: "string" }, image_urls: { type: "array" }, video_urls: { type: "array" }, duration: { type: "string", enum: ["auto", "4", "5"] } });
  it("finds the frame fields by every provider's names for them", () => {
    const frames = { first: "https://x/first.png", last: "https://x/last.png", like: { ...like, seconds: 1.5 } };
    expect(buildEditInput(O3, motion, frames)).toMatchObject({ start_image_url: frames.first, end_image_url: frames.last, duration: "3", generate_audio: false });
    expect(buildEditInput(SEEDANCE, motion, frames)).toMatchObject({ image_url: frames.first, end_image_url: frames.last, duration: "4" });
    expect(buildEditInput(NULLABLE, motion, frames)).toMatchObject({ start_image_url: frames.first, end_image_url: frames.last, duration: 3 });
    expect([askedSeconds(O3, 1.5), askedSeconds(O3, 4.02), askedSeconds(O3, 30), askedSeconds(SEEDANCE, 1), askedSeconds(OMNI, 1.5), askedSeconds(OMNI, 20), askedSeconds(MODIFY, 3)]).toEqual([3, 4, 10, 4, 3, 15, null]);
  });

  it("says what a model cannot do before it is asked, and the request is refused in the same words", () => {
    expect(remakeProblem(O3, true)).toBeNull(); expect(remakeProblem(SEEDANCE, true)).toBeNull(); expect(remakeProblem(MODIFY, false)).toBeNull();
    expect(remakeProblem(FROM_PICTURES, false)).toEqual({ message: "The model this clip was made on cannot start from a frame, so part of it cannot be made again.", hint: "Use Reshoot to make the whole clip again." });
    expect(remakeProblem(MODIFY, true)!.hint).toBe("Mark the seconds up to the end of the clip, or use Reshoot.");
    expect(() => buildEditInput(FROM_PICTURES, motion, { first: "a" })).toThrow(remakeProblem(FROM_PICTURES, false)!.message);
  });

  it("refuses a model that cannot be pinned, and a span that starts on the first frame", () => {
    expect(() => buildEditInput(MODIFY, motion, { first: "a", last: "b" })).toThrow(/cannot arrive on a frame/);
    expect(() => fix({ fixKind: "motion", startMs: 0, endMs: 2000 })).toThrow(/Mark the seconds/);
  });
});

describe("a cut or a hold is free", () => {
  it("needs a moment and no words, and is not a model's job", () => {
    const cut = assertEditPayload({ op: "fix", fixKind: "cut", assetId: "ast_1", startMs: 2500, provider: "local", modelId: "riff-local", take: TAKE });
    expect(isLocalFix(cut)).toBe(true);
    expect(isLocalFix(fix())).toBe(false);
    expect(isLocalFix(fix({ fixKind: "motion", startMs: 1000, endMs: 2000 }))).toBe(false);
    expect(() => assertEditPayload({ op: "fix", fixKind: "hold", assetId: "ast_1", provider: "local", modelId: "riff-local", take: TAKE })).toThrow(/Choose the moment/);
  });
});
