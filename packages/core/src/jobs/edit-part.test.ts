import { describe, expect, it } from "vitest";
import { FAL_SCHEMA_SNAPSHOT } from "../provider/fal/snapshot.js";
import { REPLICATE_SCHEMA_SNAPSHOT } from "../provider/replicate/snapshot.js";
import { videoLimitsFromSchema } from "../provider/schema.js";
import { editClipLimit, editOutputLongest, editPartSec, outputAsks } from "./edit.js";

const RAY = "luma/agent/ray/v3.2/video-to-video";
const model = (schema: unknown, id: string) => ({ schema: schema as never, caps: videoLimitsFromSchema(schema as never, id) });

describe("the part of a clip an edit sends", () => {
  it("is the chosen seconds for an edit that sends the clip, and the whole clip otherwise", () => {
    expect(editPartSec({ op: "sfx", startMs: 500, endMs: 1500 }, 2)).toBe(1);
    expect(editPartSec({ op: "sfx", startMs: 500, endMs: 9000 }, 2)).toBe(1.5);
    expect(editPartSec({ op: "sfx", startMs: null, endMs: null }, 2)).toBe(2);
    expect(editPartSec({ op: "extend", startMs: 500, endMs: 1500 }, 2)).toBe(2);
  });

  it("asks a model that lists lengths as words for the length that holds the part, and never more than it makes", () => {
    const ray = FAL_SCHEMA_SNAPSHOT[RAY];
    // Ray lists "5s" and "10s": a 7 s part is asked for at 10 s, not at its 5 s default.
    expect(outputAsks(ray, { width: 1280, height: 720, seconds: 7 }).duration).toBe("10s");
    expect(outputAsks(ray, { width: 1280, height: 720, seconds: 4 }).duration).toBe("5s");
    expect(editOutputLongest(ray)).toBe(10);
    expect(editClipLimit(model(ray, RAY), "fix").maxSec).toBe(10);
    expect(editClipLimit(model(ray, RAY), "reframe").maxSec).toBe(10);
    // Kling O1 Edit takes 3 to 10 s and gives back the clip's own length; Gemini Omni takes up to 15 s.
    expect(editClipLimit(model(REPLICATE_SCHEMA_SNAPSHOT["kwaivgi/kling-o1"], "kwaivgi/kling-o1"), "fix")).toEqual({ minSec: 3, maxSec: 10 });
    expect(editClipLimit(model(REPLICATE_SCHEMA_SNAPSHOT["google/gemini-omni-1.2-flash"], "google/gemini-omni-1.2-flash"), "fix").maxSec).toBe(15);
    // Topaz on fal takes up to 5 minutes.
    expect(editClipLimit(model(FAL_SCHEMA_SNAPSHOT["topaz/upscale/video/precision"], "topaz/upscale/video/precision"), "upscale").maxSec).toBe(300);
    // Sync lip sync states no limit.
    expect(editClipLimit(model(REPLICATE_SCHEMA_SNAPSHOT["sync/lipsync-2"], "sync/lipsync-2"), "lipsync").maxSec).toBeNull();
  });
});
