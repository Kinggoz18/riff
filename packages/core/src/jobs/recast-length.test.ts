import { describe, expect, it } from "vitest";
import { videoLimitsFromSchema, type OpenApiSchema } from "../provider/schema.js";
import { oneStepRecastSchema } from "../provider/fake/catalog.js";
import { RECAST_SOURCE_FALLBACK_MAX_SEC, RECAST_SOURCE_FALLBACK_MIN_SEC } from "./limits.js";
import { FAL_ONE_STEP_RECAST, FAL_RECAST_EDIT_DRAFT } from "./recast-ids.js";
import { RECAST_VIDEO_MODEL } from "./recast.js";
import { asksEditorTrim, recastLengthIssue, recastLengthLimits, recastLengthRange, recastSourceRefusal, RECAST_TRIM_IN_EDITOR_HINT, withoutEditorTrim } from "./recast-length.js";

const h3 = { provider: "fal" as const, id: FAL_ONE_STEP_RECAST };
const omni = { provider: "replicate" as const, id: RECAST_VIDEO_MODEL };
const clipSchema = (description: string): OpenApiSchema => ({ components: { schemas: { Input: { properties: { video_url: { type: "string", description: description }, reference_image_urls: { type: "array", items: { type: "string" } } } } } } }) as OpenApiSchema;

describe("Recast's source lengths follow the picked model", () => {
  it("reads the one-step model's 5 to 30 seconds and 15-second shots from its schema", () => {
    const clip = videoLimitsFromSchema(oneStepRecastSchema(), FAL_ONE_STEP_RECAST).sourceClip;
    expect(clip).toMatchObject({ min: 5, max: 30, shotMax: 15 });
    expect(recastLengthLimits(clip, h3)).toEqual({ minSec: 5, maxSec: 30, shotMaxSec: 15, from: { min: "model", max: "model" } });
  });

  it("keeps the one-step model's recorded page limits when its live schema says nothing", () => {
    const clip = videoLimitsFromSchema(clipSchema("The video to recast."), FAL_ONE_STEP_RECAST).sourceClip;
    expect(recastLengthLimits(clip, h3)).toMatchObject({ minSec: 5, maxSec: 30, shotMaxSec: 15 });
  });

  it("uses a one-pass model's own different limit, longer or shorter than the fallback", () => {
    const shorter = videoLimitsFromSchema(clipSchema("Source video, 2 to 20 seconds, each shot up to 8 seconds."), FAL_ONE_STEP_RECAST).sourceClip;
    expect(recastLengthLimits(shorter, h3)).toMatchObject({ minSec: 2, maxSec: 20, shotMaxSec: 8 });
    const longer = videoLimitsFromSchema(clipSchema("Source video, 4 to 60 seconds."), FAL_ONE_STEP_RECAST).sourceClip;
    expect(recastLengthLimits(longer, h3)).toMatchObject({ minSec: 4, maxSec: 60, from: { max: "model" } });
  });

  it("splits a guided model's clip into pieces, so its per-call limit does not bound the source; its stated total does", () => {
    const omniClip = videoLimitsFromSchema(clipSchema("Reference video, 3-10s duration, max 200MB."), RECAST_VIDEO_MODEL).sourceClip;
    expect(recastLengthLimits(omniClip, omni)).toEqual({ minSec: 3, maxSec: RECAST_SOURCE_FALLBACK_MAX_SEC, shotMaxSec: null, from: { min: "model", max: "riff" } });
    expect(recastLengthLimits({ min: 2, max: 10, totalMax: 24 }, { provider: "fal", id: FAL_RECAST_EDIT_DRAFT })).toMatchObject({ minSec: 2, maxSec: 24, from: { max: "model" } });
  });

  it("falls back to Riff's named lengths only for a model that states none", () => {
    expect(recastLengthLimits({ min: null, max: null, totalMax: null }, h3)).toEqual({ minSec: RECAST_SOURCE_FALLBACK_MIN_SEC, maxSec: RECAST_SOURCE_FALLBACK_MAX_SEC, shotMaxSec: null, from: { min: "riff", max: "riff" } });
    expect(recastLengthLimits(null, null)).toMatchObject({ minSec: 3, maxSec: 30 });
    expect(recastLengthRange(recastLengthLimits(null, null))).toBe("3 to 30 seconds");
  });

  it("refuses a clip too short or too long for the model, saying its own numbers", () => {
    const limits = recastLengthLimits({ min: 5, max: 30, totalMax: null, shotMax: 15 }, h3);
    expect(recastLengthIssue(4, limits)).toEqual({ kind: "short", message: "Recast needs a clip of at least 5 seconds; this one is 4 seconds.", hint: "Use a longer clip." });
    expect(recastLengthIssue(31.4, limits)).toMatchObject({ kind: "long", message: "Recast takes clips up to 30 seconds; this one is 31.4 seconds." });
    expect(recastLengthIssue(5, limits)).toBeNull();
    expect(recastLengthIssue(30, limits)).toBeNull();
    expect(recastLengthIssue(25, recastLengthLimits({ min: 2, max: 20, totalMax: null }, h3))?.kind).toBe("long");
  });
});

describe("a model's refusal of the source clip, said plainly", () => {
  it("names a shot that runs too long, with the number the refusal carries or the model's own", () => {
    for (const text of ["Each shot must be at most 15s; shot 2 is 18.4s.", "Video contains a scene longer than 15 seconds", "input video segment exceeds maximum shot duration of 15 seconds"]) {
      expect(recastSourceRefusal(text, null)).toEqual({ message: "One shot in this clip runs longer than 15 seconds.", hint: RECAST_TRIM_IN_EDITOR_HINT });
    }
    expect(recastSourceRefusal("shot too long", 15)?.message).toBe("One shot in this clip runs longer than 15 seconds.");
    expect(recastSourceRefusal("shot too long", null)?.message).toBe("One shot in this clip runs longer than this model takes.");
  });

  it("gives any other refusal about the clip's length one general line, and leaves other refusals alone", () => {
    expect(recastSourceRefusal("video_url: duration must be between 5 and 30 seconds", 15)).toEqual({ message: "This clip doesn't suit this model's length rules.", hint: RECAST_TRIM_IN_EDITOR_HINT });
    expect(recastSourceRefusal("The prompt is too long.", 15)).toBeNull();
    expect(recastSourceRefusal("Invalid image URL", 15)).toBeNull();
    expect(recastSourceRefusal(null, 15)).toBeNull();
  });

  it("marks the Editor sentence so a screen can show it as a link", () => {
    expect(asksEditorTrim({ hint: RECAST_TRIM_IN_EDITOR_HINT })).toBe(true);
    expect(asksEditorTrim({ hint: "Edit the inputs." })).toBe(false);
    expect(withoutEditorTrim(`Trim it to the part you want. ${RECAST_TRIM_IN_EDITOR_HINT}`)).toBe("Trim it to the part you want.");
    for (const words of [RECAST_TRIM_IN_EDITOR_HINT, recastSourceRefusal("shot longer than 15s", 15)!.message]) expect(words).not.toMatch(/fal|replicate|minimax|h3/i);
  });
});
