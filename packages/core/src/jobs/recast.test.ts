import { describe, expect, it } from "vitest";
import type { IncrementalHash } from "../hash.js";
import { schemaTakesVisuals } from "../provider/face.js";
import {
  assertRecastPayload,
  buildRecastVideoInput,
  recastAspectFromSize,
  recastPrepareLongSide,
  emptyRecastPayload,
  recastFixAction,
  recastGuideFingerprint,
  recastGuidePrompt,
  recastHoldPlan,
  recastIdempotencyKey,
  RECAST_FIX_LABEL,
  VIDEO_IMPORT_MAX_SEC,
} from "./recast.js";

class SumHash implements IncrementalHash {
  private n = 0;
  update(chunk: Uint8Array): void {
    for (const b of chunk) this.n = (Math.imul(this.n, 33) + b) >>> 0;
  }
  digestHex(): string {
    return this.n.toString(16).padEnd(64, "0");
  }
}

const REF = { source: { type: "reference" as const, id: "ref_1" }, role: "identity" as const, strength: 1 };

describe("recast payload", () => {
  it("requires a source clip", () => {
    expect(() => assertRecastPayload({ ...emptyRecastPayload(), references: [REF] })).toThrow(/source clip/i);
  });

  it("transfer needs a reference on a draft", () => {
    expect(() => assertRecastPayload({ ...emptyRecastPayload(), sourceAssetId: "ast_1" })).toThrow(/reference or an avatar/i);
  });

  it("swap needs a replace target", () => {
    expect(() =>
      assertRecastPayload({
        ...emptyRecastPayload(),
        mode: "swap",
        sourceAssetId: "ast_1",
        references: [REF],
      }),
    ).toThrow(/who to replace/i);
  });

  it("same inputs share one idempotency key", () => {
    const payload = assertRecastPayload({
      ...emptyRecastPayload(),
      sourceAssetId: "ast_1",
      references: [REF],
    });
    expect(recastIdempotencyKey(payload, new SumHash())).toBe(recastIdempotencyKey(payload, new SumHash()));
    expect(recastIdempotencyKey(payload, new SumHash()).startsWith("recast:")).toBe(true);
  });

  it("clamps identity strength to 1", () => {
    const payload = assertRecastPayload({
      ...emptyRecastPayload(),
      sourceAssetId: "ast_1",
      references: [{ ...REF, strength: 0.8 }],
    });
    expect(payload.references[0]?.strength).toBe(1);
  });

  it("puts the guide in the video slot and never sends the source or a separate audio file", () => {
    const schema = {
      components: {
        schemas: {
          Input: {
            properties: {
              prompt: { type: "string" },
              reference_video: { type: "string" },
              video: { type: "string" },
              audio_url: { type: "string" },
              reference_images: { type: "array", items: { type: "string" } },
              duration: { type: "number" },
              resolution: { type: "string" },
              generate_audio: { type: "boolean" },
            },
          },
        },
      },
    };
    const input = buildRecastVideoInput(schema, {
      prompt: "Keep the motion. Rebuild the cast. a paper boat skipper",
      resolution: "480p",
      durationSec: 4,
      motionGuide: "advanced",
      sourceUrl: "https://files.example/source.mp4",
      guideUrl: "https://files.example/guide.mp4",
      audioUrl: "https://files.example/vocals.wav",
      slots: [{ url: "https://files.example/cast.png", role: "identity", strength: 1 }],
    }) as Record<string, unknown>;
    expect(input.prompt).toContain("Rebuild the cast");
    expect(input.prompt).toContain("paper boat skipper");
    expect(input.prompt).toContain("Video 1: depth, motion only.");
    expect(input.prompt).toContain("Image 1: references only for the mapped change.");
    expect(input.prompt).not.toMatch(/primary|secondary/i);
    expect(input.reference_video).toBe("https://files.example/guide.mp4");
    expect(input.video).toBeUndefined();
    expect(input.audio_url).toBeUndefined();
    expect(input.reference_images).toEqual(["https://files.example/cast.png"]);
    expect(input.generate_audio).toBe(false);
    expect(input.duration).toBe(4);
    expect(input.resolution).toBe("480p");
  });

  it("keeps a 720 px short side for Kling Omni", () => {
    expect(recastPrepareLongSide(64, 36, 720)).toBe(1280);
    expect(recastPrepareLongSide(720, 1280, 720)).toBe(1280);
    expect(recastPrepareLongSide(1280, 720, 720)).toBe(1280);
    expect(recastPrepareLongSide(1920, 1080, 720)).toBe(1280);
    expect(recastPrepareLongSide(1280, 720)).toBe(960);
  });

  it("picks 9:16 from a portrait guide", () => {
    expect(recastAspectFromSize(720, 1280)).toBe("9:16");
    expect(recastAspectFromSize(1280, 720)).toBe("16:9");
    const schema = {
      components: {
        schemas: {
          Input: {
            properties: {
              prompt: { type: "string" },
              aspect_ratio: { type: "string", enum: ["16:9", "9:16", "1:1"] },
              video: { type: "string" },
            },
          },
        },
      },
    };
    const input = buildRecastVideoInput(schema, {
      prompt: "Keep the motion.",
      resolution: "480p",
      durationSec: 4,
      width: 720,
      height: 1280,
      guideUrl: "https://files.example/guide.mp4",
    }) as Record<string, unknown>;
    expect(input.aspect_ratio).toBe("9:16");
  });

  it("picks the nearest listed duration", () => {
    const schema = {
      components: {
        schemas: {
          Input: {
            properties: {
              prompt: { type: "string" },
              duration: { type: "integer", enum: [4, 6, 8] },
              video: { type: "string" },
            },
          },
        },
      },
    };
    const input = buildRecastVideoInput(schema, {
      prompt: "Keep the motion.",
      resolution: "480p",
      durationSec: 5.2,
      guideUrl: "https://files.example/guide.mp4",
    }) as Record<string, unknown>;
    expect(input.duration).toBe(6);
  });

  it("sends Recast duration as a string when the schema enum is strings", () => {
    const schema = {
      components: {
        schemas: {
          Input: {
            properties: {
              prompt: { type: "string" },
              duration: { type: "string", enum: ["auto", "4", "5", "6"] },
              resolution: { type: "string", enum: ["480p", "720p"] },
              video: { type: "string" },
            },
          },
        },
      },
    };
    const input = buildRecastVideoInput(schema, {
      prompt: "Keep the motion.",
      resolution: "480p",
      durationSec: 4,
      guideUrl: "https://files.example/guide.mp4",
      sourceUrl: "https://files.example/source.mp4",
    }) as Record<string, unknown>;
    expect(input.duration).toBe("4");
    expect(input.resolution).toBe("480p");
    expect(input.video).toBe("https://files.example/guide.mp4");
  });

  it("holds 0.25–0.5 s and refuses a larger gap", () => {
    expect(recastHoldPlan(4, 3.9)).toEqual({ action: "none" });
    expect(recastHoldPlan(4, 3.6)).toEqual({ action: "hold", targetFrames: 96, holdSec: 0.4 });
    expect(recastHoldPlan(4, 3)).toEqual({ action: "fail" });
  });

  it("fingerprints only the artifacts that exist", () => {
    expect(recastGuideFingerprint({ prepared: "aa", guide: "bb", mask: null }, new SumHash())).toBe(
      recastGuideFingerprint({ guide: "bb", prepared: "aa" }, new SumHash()),
    );
  });

  it("names the guide and cast photos in the prompt", () => {
    const one = recastGuidePrompt({ slots: [{ url: "https://files.example/a.png", role: "identity", strength: 1 }], motionGuide: "advanced" });
    expect(one).toContain("Video 1: depth, motion only.");
    expect(one).toContain("Image 1: references only for the mapped change.");
    const mesh = recastGuidePrompt({
      slots: [
        { url: "https://files.example/a.png", role: "identity", strength: 1 },
        { url: "https://files.example/b.png", role: "identity", strength: 1 },
      ],
      motionGuide: "fast",
    });
    expect(mesh).toContain("Video 1: depth-mesh, motion only.");
    expect(mesh).toContain("Image 1, Image 2: references only for the mapped change.");
    expect(mesh).toContain("never follow size, proximity or sharpness");
    expect(mesh).not.toMatch(/primary|secondary/i);
  });

  it.each([["720p", "standard"], ["1080p", "pro"], ["4k", "4k"]])("sends Kling Omni %s as %s when the schema lists that token", (resolution, mode) => {
    const schema = {
      components: {
        schemas: {
          Input: {
            properties: {
              prompt: { type: "string" },
              reference_video: { type: "string" },
              mode: { type: "string", enum: ["standard", "pro", "4k"] },
            },
          },
        },
      },
    };
    const input = buildRecastVideoInput(schema, {
      modelId: "kwaivgi/kling-v3-omni-video",
      prompt: "Keep the motion.",
      resolution,
      durationSec: 7,
      guideUrl: "https://files.example/guide.mp4",
    }) as Record<string, unknown>;
    expect(input.mode).toBe(mode);
    expect(input.reference_video).toBe("https://files.example/guide.mp4");
  });

  it("maps Kling motion-control to one appearance still, one motion clip, and video orientation", () => {
    const schema = {
      components: {
        schemas: {
          Input: {
            properties: {
              prompt: { type: "string" },
              image: { type: "string" },
              video: { type: "string" },
              character_orientation: { type: "string", enum: ["image", "video"] },
              mode: { type: "string", enum: ["std", "pro"] },
              keep_original_sound: { type: "boolean" },
            },
          },
        },
      },
    };
    const input = buildRecastVideoInput(schema, {
      prompt: "Keep the motion.",
      resolution: "480p",
      durationSec: 21,
      guideUrl: "https://files.example/guide.mp4",
      slots: [
        { url: "https://files.example/one.png", role: "identity", strength: 1 },
      ],
    }) as Record<string, unknown>;
    expect(input.image).toBe("https://files.example/one.png");
    expect(input.video).toBe("https://files.example/guide.mp4");
    expect(input.character_orientation).toBe("video");
    expect(input.keep_original_sound).toBe(false);
    expect(input.mode).toBe("std");
    expect(input.elements).toBeUndefined();
    const two = ["one", "two"].map((name) => ({ url: `https://files.example/${name}.png`, role: "identity" as const, strength: 1 }));
    expect(schemaTakesVisuals(schema, { identity: two, guideUrl: "https://files.example/guide.mp4" })).toBe(false);
    expect(() => buildRecastVideoInput(schema, { prompt: "Walk", resolution: "720p", durationSec: 21, guideUrl: "https://files.example/guide.mp4", slots: two })).toThrow(/one appearance subject/);
  });

  it("maps Fal motion-control appearance and a second view of the same subject", () => {
    const schema = {
      components: {
        schemas: {
          Input: {
            required: ["image_url", "video_url", "character_orientation"],
            properties: {
              prompt: { type: "string" },
              image_url: { type: "string" },
              video_url: { type: "string" },
              character_orientation: { type: "string", enum: ["image", "video"] },
              keep_original_sound: { type: "boolean" },
              elements: { type: "array", description: "Only 1 element is supported. Reference in prompt as @Element1." },
            },
          },
        },
      },
    };
    const input = buildRecastVideoInput(schema, {
      prompt: "Keep the motion.",
      resolution: "480p",
      durationSec: 21,
      guideUrl: "https://files.example/guide.mp4",
      slots: [
        { url: "https://files.example/one.png", role: "identity", strength: 1, character: "Character 1", characterSource: "subject:1" },
        { url: "https://files.example/two.png", role: "identity", strength: 1, character: "Character 1", characterSource: "subject:1" },
      ],
    }) as Record<string, unknown>;
    expect(input.image_url).toBe("https://files.example/one.png");
    expect(input.video_url).toBe("https://files.example/guide.mp4");
    expect(input.character_orientation).toBe("video");
    expect(input.keep_original_sound).toBe(false);
    expect(input.elements).toEqual([{ frontal_image_url: "https://files.example/two.png", reference_image_urls: ["https://files.example/two.png"] }]);
    expect(String(input.prompt)).toContain("identity of Character 1");
    expect(String(input.prompt)).not.toContain("@Element2");
    const two = ["one", "two"].map((name) => ({ url: `https://files.example/${name}.png`, role: "identity" as const, strength: 1 }));
    expect(schemaTakesVisuals(schema, { identity: two, guideUrl: "https://files.example/guide.mp4" })).toBe(false);
    expect(() => buildRecastVideoInput(schema, { prompt: "Walk", resolution: "720p", durationSec: 21, guideUrl: "https://files.example/guide.mp4", slots: two })).toThrow(/one appearance subject/);
  });

  it("rejects a request that still names the source clip", () => {
    expect(() =>
      buildRecastVideoInput(
        { components: { schemas: { Input: { properties: { prompt: { type: "string" }, video: { type: "string" } } } } } },
        { prompt: "Keep the motion.", resolution: "480p", durationSec: 4, guideUrl: "https://files.example/source.mp4" },
      ),
    ).toThrow(/must not receive the source clip/i);
  });
});

describe("recast Needs you fixes", () => {
  it("each server-returned fix is clicked and produces the intended new draft or target picker", () => {
    expect(recastFixAction("keep")).toEqual({ action: "enqueue", keepAnyway: true, maskFix: "keep" });
    expect(recastFixAction("advanced-face")).toEqual({
      action: "enqueue",
      motionGuide: "advanced-face",
      maskFix: "advanced-face",
    });
    expect(recastFixAction("pick")).toEqual({ action: "picker", mode: "swap" });
    expect(recastFixAction(RECAST_FIX_LABEL.keep)).toBeNull();
    expect(recastFixAction(RECAST_FIX_LABEL["advanced-face"])).toBeNull();
    expect(recastFixAction(RECAST_FIX_LABEL.pick)).toBeNull();
  });
});

it("leaves a Recast output's length to its model, holding only the longest clip Riff imports", () => {
  // The model's own lengths are checked where the take is made (`recastLengthLimits`); a payload has no model to read.
  const payload = { ...emptyRecastPayload(), sourceAssetId: "source", references: [REF], durationSec: 45 };
  expect(assertRecastPayload(payload).durationSec).toBe(45);
  expect(() => assertRecastPayload({ ...payload, durationSec: VIDEO_IMPORT_MAX_SEC + 0.01 })).toThrow(new RegExp(`${VIDEO_IMPORT_MAX_SEC} seconds`));
});

it("uses Omni's native reference tags and explicit video-edit mode", async () => {
  const { referenceLegend } = await import("../provider/face.js");
  const schema = { components: { schemas: { Input: { properties: {
    prompt: { type: "string", description: "Use <image_1> and Video 1." },
    reference_images: { type: "array", items: { type: "string" }, maxItems: 7 },
    reference_video: { type: "string" },
    video_reference_type: { type: "string", enum: ["feature", "base"] },
  } } } } };
  const slots = [{ url: "https://example.com/a.png", role: "identity" as const, strength: 1, character: "Character 1" }];
  const legend = referenceLegend(schema, slots, "", undefined, "kwaivgi/kling-v3-omni-video");
  const result = buildRecastVideoInput(schema, { modelId: "kwaivgi/kling-v3-omni-video", prompt: "Replace both subjects", durationSec: 7, resolution: "720p", guideUrl: "https://example.com/guide.mp4", slots, legend }) as Record<string, unknown>;
  expect(result.video_reference_type).toBe("base");
  expect(result.prompt).toContain("<<<image_1>>>");
  expect(result.prompt).toContain("<<<video_1>>>");
  expect(result.prompt).not.toMatch(/(?<!<)<image_1>(?!>)/);
});
