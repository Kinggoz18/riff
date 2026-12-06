import { describe, expect, it } from "vitest";
import { isRiffError } from "../errors.js";
import { buildUpscaleInput, buildVideoInput, emptyVideoPayload, videoIdempotencyKey, assertVideoPayload } from "./video.js";
import type { IncrementalHash } from "../hash.js";

class SumHash implements IncrementalHash {
  private n = 0;
  update(chunk: Uint8Array): void {
    for (const b of chunk) this.n = (Math.imul(this.n, 33) + b) >>> 0;
  }
  digestHex(): string {
    return this.n.toString(16).padEnd(64, "0");
  }
}

describe("video payload", () => {
  it("rejects an empty prompt", () => {
    expect(() => assertVideoPayload({ ...emptyVideoPayload(), prompt: "  " })).toThrow();
    try {
      assertVideoPayload({ prompt: "" });
    } catch (e) {
      expect(isRiffError(e, "invalid_input")).toBe(true);
      if (isRiffError(e)) expect(e.message).toBe("Describe the shot first.");
    }
  });

  it("accepts style mode without a start frame", () => {
    const payload = assertVideoPayload({ prompt: "walk", mode: "style", stylePresetId: "cel" });
    expect(payload.mode).toBe("style");
    expect(payload.stylePresetId).toBe("cel");
    expect(payload.startImageAssetId).toBeNull();
  });

  it("rejects image mode without a start frame", () => {
    try {
      assertVideoPayload({ prompt: "walk", mode: "image" });
      throw new Error("expected throw");
    } catch (e) {
      expect(isRiffError(e, "invalid_input")).toBe(true);
      if (isRiffError(e)) expect(e.message).toBe("Add a start frame, or switch to text.");
    }
  });

  it("hashes the same payload to the same key", () => {
    const a = assertVideoPayload({ prompt: "walk", durationSec: 4 });
    const b = assertVideoPayload({ prompt: "walk", durationSec: 4 });
    expect(a.reshoot).toBeNull();
    expect(videoIdempotencyKey(a, new SumHash(), "group_a")).toBe(videoIdempotencyKey(b, new SumHash(), "group_a"));
    expect(videoIdempotencyKey(a, new SumHash(), "group_a")).not.toBe(videoIdempotencyKey(b, new SumHash(), "group_b"));
    const seeded = assertVideoPayload({ prompt: "walk", durationSec: 4, seed: 99 });
    expect(videoIdempotencyKey(a, new SumHash(), "group_a")).toBe(videoIdempotencyKey(seeded, new SumHash(), "group_a"));
    const c = assertVideoPayload({ prompt: "walk", durationSec: 4, reshoot: "job_01RESHootxxxxxxxxxxxxxxxx" });
    expect(c.reshoot).toBe("job_01RESHootxxxxxxxxxxxxxxxx");
    const ha = new SumHash();
    const hc = new SumHash();
    const ka = videoIdempotencyKey(a, ha);
    const kc = videoIdempotencyKey(c, hc);
    expect(ka).not.toBe(kc);
  });

  it("hashes a different style pack as a new key", () => {
    const cel = assertVideoPayload({ prompt: "walk", stylePresetId: "cel" });
    const pixel = assertVideoPayload({ prompt: "walk", stylePresetId: "pixel" });
    expect(videoIdempotencyKey(cel, new SumHash())).not.toBe(videoIdempotencyKey(pixel, new SumHash()));
  });

  it("drops an unknown camera id and hashes a different chip as a new key", () => {
    const unknown = assertVideoPayload({ prompt: "walk", cameraPresetId: "crash-zoom" });
    expect(unknown.cameraPresetId).toBeNull();
    const push = assertVideoPayload({ prompt: "walk", cameraPresetId: "push-in" });
    const orbit = assertVideoPayload({ prompt: "walk", cameraPresetId: "orbit-left" });
    expect(push.cameraPresetId).toBe("push-in");
    expect(videoIdempotencyKey(push, new SumHash())).not.toBe(videoIdempotencyKey(orbit, new SumHash()));
    expect(videoIdempotencyKey(push, new SumHash())).not.toBe(videoIdempotencyKey(unknown, new SumHash()));
  });

  it("keeps attached references on the payload", () => {
    const uses = [{ source: { type: "reference" as const, id: "ref_01JB8X00000000000000000000" }, role: "identity" as const, strength: 0.8 }];
    const payload = assertVideoPayload({ prompt: "walk", references: uses });
    expect(payload.references).toEqual(uses);
  });

  it("a reference-to-video model with no cast gets the start frame as its reference too", () => {
    const schema = { components: { schemas: { Input: { properties: { prompt: { type: "string" }, image_url: { type: "string" }, reference_image_urls: { type: "array", items: { type: "string" } } } } } } };
    const start = "https://files.example/start.png";
    const alone = buildVideoInput(schema, assertVideoPayload({ prompt: "walk", shotId: "sht_1", model: "minimax/h3-max/reference-to-video" }), { start }) as Record<string, unknown>;
    expect(alone.image_url).toBe(start);
    expect(alone.reference_image_urls).toEqual([start]);
    const other = buildVideoInput(schema, assertVideoPayload({ prompt: "walk", shotId: "sht_1", model: "some/image-to-video" }), { start }) as Record<string, unknown>;
    expect(other).not.toHaveProperty("reference_image_urls");
  });

  it("sends only schema-listed input keys", () => {
    const payload = assertVideoPayload({ prompt: "walk", durationSec: 5, resolution: "480p" });
    const input = buildVideoInput(
      {
        components: {
          schemas: {
            Input: { properties: { prompt: { type: "string" }, duration: { type: "number" }, image: { type: "string" } } },
          },
        },
      },
      payload,
      { start: "https://files.example/start.png" },
    );
    expect(input).toEqual({ prompt: "walk", duration: 5, image: "https://files.example/start.png" });
    expect(input).not.toHaveProperty("resolution");
    expect(input).not.toHaveProperty("reference_images");
  });

  it("sends duration as a string when the schema enum is strings", () => {
    const payload = assertVideoPayload({ prompt: "walk", durationSec: 4, resolution: "480p" });
    const input = buildVideoInput(
      {
        components: {
          schemas: {
            Input: {
              properties: {
                prompt: { type: "string" },
                duration: { type: "string", enum: ["auto", "4", "5", "6"] },
                resolution: { type: "string", enum: ["480p", "720p"] },
                image_urls: { type: "array" },
              },
            },
          },
        },
      },
      payload,
      { references: ["https://files.example/sheet.png"] },
    ) as Record<string, unknown>;
    expect(input.duration).toBe("4");
    expect(input.resolution).toBe("480p");
  });

  it("maps Kling O3 identity to elements and duration as a 3-15 string", () => {
    const payload = assertVideoPayload({ prompt: "walk", durationSec: 4, generateAudio: false });
    const input = buildVideoInput(
      {
        components: {
          schemas: {
            Input: {
              properties: {
                prompt: { type: "string", description: "Reference in prompt as @Element1 and @Image1." },
                elements: { type: "array" },
                image_urls: { type: "array" },
                duration: { type: "string", enum: ["3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "13", "14", "15"] },
                generate_audio: { type: "boolean" },
                personGeneration: { type: "string", enum: ["dont_allow", "allow_adult"] },
              },
            },
          },
        },
      },
      payload,
      {
        slots: [{ url: "https://files.example/face.png", role: "identity", strength: 1, character: "Ada", characterSource: "avatar:a" }],
      },
    ) as Record<string, unknown>;
    expect(input.duration).toBe("4");
    expect(input.generate_audio).toBe(false);
    expect(input.personGeneration).toBe("allow_adult");
    expect(input.elements).toEqual([
      { frontal_image_url: "https://files.example/face.png", reference_image_urls: ["https://files.example/face.png"] },
    ]);
    expect(input).not.toHaveProperty("image_urls");
    expect(String(input.prompt)).toContain("@Element1: identity of Ada, keep face and features.");
    expect(String(input.prompt)).not.toMatch(/avatar:a|ast_/);
  });

  it("does not send personGeneration when Replicate Veo omits the field", () => {
    const payload = assertVideoPayload({ prompt: "walk", durationSec: 4 });
    const input = buildVideoInput(
      {
        components: {
          schemas: {
            Input: {
              properties: {
                prompt: { type: "string" },
                reference_images: { type: "array" },
                duration: { type: "integer", enum: [4, 6, 8] },
              },
            },
          },
        },
      },
      payload,
      { slots: [{ url: "https://files.example/face.png", role: "identity", strength: 1 }] },
    );
    expect(input).not.toHaveProperty("personGeneration");
    expect(input).not.toHaveProperty("person_generation");
  });

  it("keeps integer duration and snaps Veo enums to listed seconds", () => {
    const payload = assertVideoPayload({ prompt: "walk", durationSec: 5, resolution: "480p", aspectRatio: "16:9" });
    const replicate = buildVideoInput(
      {
        components: {
          schemas: {
            Input: {
              properties: {
                prompt: { type: "string" },
                duration: { type: "integer", minimum: -1, maximum: 15 },
                resolution: { type: "string", enum: ["480p", "720p"] },
                aspect_ratio: { type: "string", enum: ["16:9", "9:16"] },
              },
            },
          },
        },
      },
      payload,
      {},
    ) as Record<string, unknown>;
    expect(replicate.duration).toBe(5);
    expect(replicate.resolution).toBe("480p");
    expect(replicate.aspect_ratio).toBe("16:9");
    const veo = buildVideoInput(
      {
        components: {
          schemas: {
            Input: {
              properties: {
                prompt: { type: "string" },
                duration: { type: "integer", enum: [4, 6, 8] },
                resolution: { type: "string", enum: ["720p", "1080p"] },
              },
            },
          },
        },
      },
      payload,
      {},
    ) as Record<string, unknown>;
    expect(veo.duration).toBe(4);
    expect(veo.resolution).toBe("720p");
  });

  it("sends last frame on the schema last-frame field", () => {
    const payload = assertVideoPayload({ prompt: "walk", durationSec: 4, lastImageAssetId: "ast_last" });
    const input = buildVideoInput(
      {
        components: {
          schemas: {
            Input: {
              properties: {
                prompt: { type: "string" },
                last_frame: { type: "string" },
                reference_images: { type: "array" },
              },
            },
          },
        },
      },
      payload,
      { last: "https://files.example/last.png" },
    );
    expect(input).toEqual({ prompt: "walk", last_frame: "https://files.example/last.png" });
  });

  it("sends the motion clip on the schema reference-video field", () => {
    const payload = assertVideoPayload({
      prompt: "walk",
      durationSec: 4,
      motionGuide: { clipAssetId: "ast_guide", mode: "fast" },
    });
    const input = buildVideoInput(
      {
        components: {
          schemas: {
            Input: {
              properties: {
                prompt: { type: "string" },
                image: { type: "string" },
                reference_video: { type: "string" },
              },
            },
          },
        },
      },
      payload,
      { start: "https://files.example/start.png", guide: "https://files.example/guide.mp4" },
    );
    expect(input).toEqual({
      prompt: "walk",
      image: "https://files.example/start.png",
      reference_video: "https://files.example/guide.mp4",
    });
  });

  it("sends start frame and identity refs together", () => {
    const payload = assertVideoPayload({ prompt: "walk", durationSec: 4 });
    const input = buildVideoInput(
      {
        components: {
          schemas: {
            Input: {
              properties: {
                prompt: { type: "string" },
                image: { type: "string" },
                reference_images: { type: "array" },
                reference_strength: { type: "number" },
              },
            },
          },
        },
      },
      payload,
      {
        start: "https://files.example/start.png",
        slots: [{ url: "https://files.example/face.png", role: "identity", strength: 0.8 }],
      },
    );
    expect(input).toEqual({
      prompt: "walk\n\nImage 1: identity of Character A, keep face and features.",
      image: "https://files.example/start.png",
      reference_images: ["https://files.example/face.png"],
      reference_strength: 0.8,
    });
  });

  it("maps references onto the live-schema reference field", () => {
    const payload = assertVideoPayload({ prompt: "walk", durationSec: 4 });
    const input = buildVideoInput(
      {
        components: {
          schemas: {
            Input: { properties: { prompt: { type: "string" }, reference_images: { type: "array" }, image: { type: "string" } } },
          },
        },
      },
      payload,
      { references: ["https://files.example/fake/assets/a"] },
    );
    expect(input).toEqual({ prompt: "walk\n\nImage 1: identity of Character A, keep face and features.", reference_images: ["https://files.example/fake/assets/a"] });
    expect(input).not.toHaveProperty("input_references");
    expect(input).not.toHaveProperty("image");
  });

  it("sends last-frame identity refs with per-image weights", () => {
    const payload = assertVideoPayload({ prompt: "walk", durationSec: 4 });
    const input = buildVideoInput(
      {
        components: {
          schemas: {
            Input: {
              properties: {
                prompt: { type: "string" },
                last_frame: { type: "string" },
                reference_images: { type: "array" },
                style_reference_images: { type: "array" },
                image_weights: { type: "array" },
              },
            },
          },
        },
      },
      payload,
      {
        last: "https://files.example/last.png",
        slots: [
          { url: "https://files.example/face.png", role: "identity", strength: 0.3 },
          { url: "https://files.example/grade.png", role: "colour", strength: 1 },
        ],
      },
    );
    expect(input).toEqual({
      prompt: "walk\n\nImage 1: identity of Character A, keep face and features. Style Image 1: style only, use its look, not its content.",
      last_frame: "https://files.example/last.png",
      reference_images: ["https://files.example/face.png"],
      style_reference_images: ["https://files.example/grade.png"],
      image_weights: [0.3],
    });
  });

  it("sends generate_audio only when the schema lists it", () => {
    const off = assertVideoPayload({ prompt: "walk" });
    const on = assertVideoPayload({ prompt: "walk", generateAudio: true });
    const withFlag = {
      components: { schemas: { Input: { properties: { prompt: { type: "string" }, generate_audio: { type: "boolean" } } } } },
    };
    const withoutFlag = {
      components: { schemas: { Input: { properties: { prompt: { type: "string" } } } } },
    };
    expect(buildVideoInput(withFlag, off, {})).toEqual({ prompt: "walk", generate_audio: false });
    expect(buildVideoInput(withFlag, on, {})).toEqual({ prompt: "walk", generate_audio: true });
    expect(buildVideoInput(withoutFlag, on, {})).toEqual({ prompt: "walk" });
    expect(buildVideoInput(withFlag, on, {})).not.toHaveProperty("frame_images");
    expect(buildVideoInput(withFlag, on, {})).not.toHaveProperty("input_references");
  });

  it("maps a clip onto the live upscale fields", () => {
    const input = buildUpscaleInput(
      {
        components: {
          schemas: {
            Input: {
              properties: {
                video: { type: "string" },
                target_resolution: { type: "string" },
              },
              required: ["video"],
            },
          },
        },
      },
      { videoUrl: "https://files.example/fake/clip.mp4", targetResolution: "1080p" },
    );
    expect(input).toEqual({ video: "https://files.example/fake/clip.mp4", target_resolution: "1080p" });
  });

  it("maps upscale clip and 1080p onto live field names and enums", () => {
    const clip = { videoUrl: "https://files.example/fake/clip.mp4", targetResolution: "1080p" };
    expect(
      buildUpscaleInput(
        {
          components: {
            schemas: {
              Input: {
                properties: {
                  video_path: { type: "string" },
                  resolution: { type: "string", enum: ["FHD", "2k", "4k"] },
                },
              },
            },
          },
        },
        clip,
      ),
    ).toEqual({ video_path: "https://files.example/fake/clip.mp4", resolution: "FHD" });
    expect(
      buildUpscaleInput(
        {
          components: {
            schemas: {
              Input: { properties: { media: { type: "string" }, seed: { type: "integer" } } },
            },
          },
        },
        clip,
      ),
    ).toEqual({ media: "https://files.example/fake/clip.mp4" });
    expect(
      buildUpscaleInput(
        {
          components: {
            schemas: {
              Input: {
                properties: { video_url: { type: "string" }, upscale_factor: { type: "number", minimum: 1, maximum: 4 } },
              },
            },
          },
        },
        clip,
      ),
    ).toEqual({ video_url: "https://files.example/fake/clip.mp4", upscale_factor: 2 });
  });
});

it("keeps any positive length; the model's own documented range is checked where the job is made", () => {
  expect(assertVideoPayload({ ...emptyVideoPayload(), prompt: "Walk", durationSec: 45 }).durationSec).toBe(45);
  expect(() => assertVideoPayload({ ...emptyVideoPayload(), prompt: "Walk", durationSec: 0 })).toThrow();
});

it("retains the selected sequence instance in durable payloads and identity", () => {
  const a = assertVideoPayload({ prompt: "walk", sequenceClip: { id: "clp_a", generationId: "gen_a" } });
  const b = assertVideoPayload({ ...a, sequenceClip: { id: "clp_b", generationId: "gen_a" } });
  expect(a.sequenceClip).toEqual({ id: "clp_a", generationId: "gen_a" });
  expect(videoIdempotencyKey(a, new SumHash())).not.toBe(videoIdempotencyKey(b, new SumHash()));
  expect(() => assertVideoPayload({ ...a, sequenceClip: { id: "", generationId: null } })).toThrow();
});
