import { describe, expect, it } from "vitest";
import { REPLICATE_SCHEMA_SNAPSHOT } from "../provider/replicate/snapshot.js";
import { assertEditPayload, buildEditInput, continueClipFor, editChoices, frameLengths } from "./edit.js";

const CLIP = "https://files.example/clip.mp4", FIRST = "https://files.example/first.png", LAST = "https://files.example/last.png";
const payload = (op: string, extra: Record<string, unknown> = {}) => assertEditPayload({ op, assetId: "a", secondAssetId: "b", prompt: "make it night", durationSec: 6, region: { x: 0, y: 0, w: 1, h: 1 }, aspectRatio: "9:16", ...extra });
const schema = (id: string) => REPLICATE_SCHEMA_SNAPSHOT[id]!;

describe("Fix, Extend and Bridge on the Replicate clip-edit models, read from their schemas", () => {
  it("Kling O1 Edit: edits the clip it is sent, and carries a clip on from its last frame at the lengths it makes from a frame", () => {
    const o1 = schema("kwaivgi/kling-o1");
    const fix = buildEditInput(o1, payload("fix"), { video: CLIP, like: { width: 1280, height: 720, seconds: 6 } }) as Record<string, unknown>;
    expect(fix).toMatchObject({ reference_video: CLIP, video_reference_type: "base", prompt: expect.any(String), keep_original_sound: true });
    expect(continueClipFor(o1)).toBe("frame-only");
    // Its length field says "For text/image-to-video: 5 or 10": a 4-second Extend from a frame asks for 5.
    expect(frameLengths(o1)).toEqual([5, 10]);
    expect(editChoices(o1).seconds).toEqual([5, 10]);
    const extend = buildEditInput(o1, payload("extend", { seconds: 4 }), { video: CLIP, first: FIRST }) as Record<string, unknown>;
    expect(extend).toMatchObject({ start_image: FIRST, duration: 5 });
    expect(extend).not.toHaveProperty("reference_video");
    const bridge = buildEditInput(o1, payload("bridge"), { video: CLIP, first: FIRST, last: LAST }) as Record<string, unknown>;
    expect(bridge).toMatchObject({ start_image: FIRST, end_image: LAST });
    expect(bridge).not.toHaveProperty("reference_video");
  });

  it("Gemini Omni: its clip field is the clip to edit, so Extend and Bridge start from frames and never send it", () => {
    const omni = schema("google/gemini-omni-1.2-flash");
    expect(buildEditInput(omni, payload("fix"), { video: CLIP, like: { width: 1280, height: 720, seconds: 6 } })).toMatchObject({ video: CLIP, resolution: "720p" });
    expect(continueClipFor(omni)).toBe("frame-only");
    expect(frameLengths(omni)).toBeNull();
    const extend = buildEditInput(omni, payload("extend", { seconds: 4 }), { video: CLIP, first: FIRST }) as Record<string, unknown>;
    expect(extend).toMatchObject({ image: FIRST, duration: 4 });
    expect(extend).not.toHaveProperty("video");
    expect(buildEditInput(omni, payload("bridge"), { video: CLIP, first: FIRST, last: LAST })).toMatchObject({ image: FIRST, last_frame: LAST });
  });

  it("Kling 4.0 and its Flash: a clip to edit named base_video is edited by Fix, and Extend starts from the last frame", () => {
    for (const id of ["kwaivgi/kling-v4.0", "kwaivgi/kling-v4-flash"]) {
      const kling = schema(id);
      expect(buildEditInput(kling, payload("fix"), { video: CLIP, like: { width: 1280, height: 720, seconds: 6 } }), id).toMatchObject({ base_video: CLIP });
      expect(continueClipFor(kling), id).toBe("frame-only");
      const extend = buildEditInput(kling, payload("extend", { seconds: 4 }), { video: CLIP, first: FIRST }) as Record<string, unknown>;
      expect(extend, id).toMatchObject({ start_image: FIRST, duration: 4 });
      expect(extend, id).not.toHaveProperty("base_video");
    }
  });

  it("a model whose required clip is the clip to extend still gets it", () => {
    const grok = { components: { schemas: { Input: { type: "object", required: ["video", "prompt"], properties: { video: { type: "string", format: "uri", description: "Source video to extend." }, prompt: { type: "string" }, duration: { type: "integer", minimum: 2, maximum: 10 } } } } } };
    expect(continueClipFor(grok as never)).toBe("send");
    // An optional clip to edit, with no frame to start from, cannot carry a clip on.
    const editOnly = { components: { schemas: { Input: { type: "object", properties: { video: { type: "string", format: "uri", description: "Video to edit." }, prompt: { type: "string" } } } } } };
    expect(continueClipFor(editOnly as never)).toBe("cannot");
  });
});
