import { buildRecastVideoInput } from "../jobs/recast.js";
import { describe, expect, it } from "vitest";
import { resolveVideoModel, videoModelProblem, type VideoNeed } from "./video-route.js";
import { createFakeProvider } from "./fake/adapter.js";
import { capabilitiesFromSchema, type OpenApiSchema } from "./schema.js";

const seed = "bytedance/seedance-2.0/fast/reference-to-video";
const wan = "alibaba/wan-3.0/reference-to-video";
const kling = "fal-ai/kling-video/o3/standard/reference-to-video";
const veo = "google/veo-3.1";
const omni = "kwaivgi/kling-v3-omni-video";
const need: VideoNeed = { quality: "draft", durationSec: 4, visual: { identity: [{ role: "identity", strength: 1, url: "https://files.example/face.png" }] } };
const recastNeed: VideoNeed = { ...need, sources: [{ durationSec: 4, fps: 24, width: 1280, height: 720 }] };
const recastGuideNeed: VideoNeed = { ...recastNeed, visual: { ...need.visual, guideUrl: "https://files.example/guide.mp4" } };
async function route(input = need, id = seed, kind: "fal" | "replicate" = "fal") {
  const client = createFakeProvider({ kind });
  return resolveVideoModel({ client, pick: { provider: kind, id, version: null }, model: await client.getModel(id), need: input });
}
describe("video input routing", () => {
  it("prefers an eligible 480p draft over a model with no resolution setting", async () => {
    expect((await route()).pick.id).toBe(wan);
    await expect(route({ ...need, visual: { identity: Array.from({ length: 51 }, (_, i) => ({ role: "identity", strength: 1, url: `https://files.example/${i}` })) } })).rejects.toThrow(/10 reference images; this request has 51/);
  });
  it("uses only a real start/end input and accepts model default when 480p cannot fit", async () => {
    for (const field of ["startUrl", "lastUrl"] as const) expect((await route({ ...need, visual: { ...need.visual, [field]: "https://files.example/frame.png" } })).pick.id).toMatch(/kling-video\/o3/);
  });
  it("moves only to a model the service offers, where the service chooses the models", async () => {
    const started: VideoNeed = { ...need, visual: { ...need.visual, startUrl: "https://files.example/frame.png" } };
    const from = async (ids: readonly string[]) => {
      const client = createFakeProvider({ kind: "fal" });
      return resolveVideoModel({ client, pick: { provider: "fal", id: wan, version: null }, model: await client.getModel(wan), need: started, offered: ids.map((id) => ({ provider: "fal" as const, id, version: null })) });
    };
    // Wan 3.0 takes no start picture. With nothing said, any listed model may take the shot; offered only Wan, none may.
    expect((await route(started, wan)).pick.id).toBe(kling);
    expect((await from([wan, kling])).pick.id).toBe(kling);
    await expect(from([wan])).rejects.toThrow();
    await expect(from([])).rejects.toThrow();
    // A model offered on another provider is not one this provider's client can run.
    const client = createFakeProvider({ kind: "fal" });
    await expect(resolveVideoModel({ client, pick: { provider: "fal", id: wan, version: null }, model: await client.getModel(wan), need: started, offered: [{ provider: "replicate", id: "kwaivgi/kling-v4.0", version: null }] })).rejects.toThrow();
  });
  it("keeps Kling O3 when Recast did not require a motion clip", async () => {
    const value = await route(recastNeed, kling);
    expect(value.pick.id).toBe(kling);
    expect(value.note).toBeNull();
    const request = buildRecastVideoInput(value.model.schema, {
      modelId: value.pick.id,
      prompt: "Keep motion",
      resolution: "480p",
      durationSec: 4,
      motionGuide: "fast",
      guideUrl: "https://files.example/guide.mp4",
      sourceUrl: "https://files.example/source.mp4",
      slots: need.visual.identity,
    }) as Record<string, unknown>;
    expect(JSON.stringify(request)).not.toMatch(/source\.mp4|prepared\.mp4/);
    expect(request.elements).toEqual([{ frontal_image_url: "https://files.example/face.png", reference_image_urls: ["https://files.example/face.png"] }]);
  });
  it("swaps Recast off Kling O3 onto Wan 3.0 when a motion guide is required", async () => {
    const value = await route(recastGuideNeed, kling);
    expect(value.pick.id).toBe(wan);
    expect(value.note).toMatch(/Kling O3 does not accept a motion guide, so this take uses Wan 3.0/);
  });
  it("swaps Recast off Veo 3.1 onto Kling Omni when a motion guide is required", async () => {
    const value = await route(recastGuideNeed, veo, "replicate");
    expect(value.pick.id).toBe(omni);
    expect(value.note).toMatch(/Veo 3\.1 does not accept a motion guide, so this take uses Kling Omni/);
  });
  it("keeps Kling Omni when it is the Recast preview pick", async () => {
    const value = await route(recastGuideNeed, omni, "replicate");
    expect(value.pick.id).toBe(omni);
    expect(value.note).toBeNull();
  });
  it("still skips element-only schemas when a source clip must be sent", async () => {
    const value = await route({ ...need, sources: [{ durationSec: 10, fps: 24 }], visual: { ...need.visual, sourceUrl: "https://files.example/source.mp4" } });
    expect(value.pick.id).toBe(wan);
    expect(value.note).toMatch(/Kling O3 [a-z ]+, so this take uses Wan 3.0|Seedance can't take real faces, so this take uses Wan 3.0/);
  });
  it("reports actual source bounds, independently of output duration", async () => {
    await expect(route({ ...need, sources: [{ durationSec: 60 }], visual: { ...need.visual, sourceUrl: "source" } })).rejects.toThrow(/15 s.*60 s/);
  });
  it("lets Recast split a seedless motion-guide model", async () => {
    const client = createFakeProvider({ kind: "fal" });
    const model = await client.getModel(wan);
    const seedless: OpenApiSchema = {
      components: {
        schemas: {
          Input: {
            properties: {
              prompt: { type: "string" },
              reference_video_urls: { type: "array", items: { type: "string" }, maxItems: 5, description: "Up to 5 clips totaling at most 15 seconds." },
              reference_image_urls: { type: "array", items: { type: "string" } },
            },
          },
        },
      },
    };
    const bounded = { ...model, schema: seedless, caps: capabilitiesFromSchema(seedless, wan) };
    const split = { ...need, allowSplit: true, durationSec: 21, sources: [{ durationSec: 21 }] };
    expect(videoModelProblem(bounded, split)).toMatch(/no seed input for fixed-seed pieces/);
    expect(videoModelProblem(bounded, { ...split, requireSeed: false })).toBeNull();
  });
  it("swaps a long Recast split off Kling O3 onto Wan 3.0 when a motion guide is required", async () => {
    const value = await route({ ...recastGuideNeed, allowSplit: true, requireSeed: false, durationSec: 21, sources: [{ durationSec: 21 }] }, kling);
    expect(value.pick.id).toBe(wan);
    expect(value.note).toMatch(/Kling O3 does not accept a motion guide, so this take uses Wan 3.0/);
  });
  it("checks size, dimensions, count, total duration and fps from parsed limits", async () => {
    const client = createFakeProvider({ kind: "fal" });
    const model = await client.getModel(wan);
    expect(videoModelProblem(model, { ...need, sources: [{ durationSec: 4, fps: 12 }] })).toMatch(/16 fps.*12 fps/);
    const schema: OpenApiSchema = { components: { schemas: { Input: { properties: { reference_video: { type: "string", description: "3-10 s, under 200 MB, 720-2160 pixels" } } } } } };
    const bounded = { ...model, schema, caps: capabilitiesFromSchema(schema) };
    expect(videoModelProblem(bounded, { ...need, visual: { identity: [] }, sources: [{ durationSec: 5, bytes: 201_000_000 }] })).toMatch(/200 MB/);
    expect(videoModelProblem(bounded, { ...need, visual: { identity: [] }, sources: [{ durationSec: 5, width: 640, height: 480 }] })).toMatch(/720–2160/);
  });
});

it("limits Omni to four stills when a video guide is attached", async () => {
  const client = createFakeProvider({ kind: "replicate" });
  const model = await client.getModel(omni);
  expect(videoModelProblem(model, { ...recastGuideNeed, visual: { ...recastGuideNeed.visual, identity: Array.from({ length: 5 }, () => need.visual.identity[0]!) } })).toMatch(/accepts 4 reference images/);
});

describe("a step after the clip is checked against its own model", () => {
  it("names the limit a clip or a line breaks, and is silent when the model publishes none", async () => {
    const { stepInputProblem } = await import("./video-route.js");
    const client = createFakeProvider({ kind: "fal" });
    const base = await client.getModel(wan);
    const withClip = (sourceClip: Partial<typeof base.caps.sourceClip>) => ({ ...base, caps: { ...base.caps, sourceClip: { ...base.caps.sourceClip, min: null, max: null, totalMax: null, sizeMb: null, pxRange: null, minFps: null, ...sourceClip } } });
    const clip = { durationSec: 12, bytes: 40_000_000, width: 1280, height: 720, fps: 24 };
    expect(stepInputProblem(withClip({}), { clip })).toBeNull();
    expect(stepInputProblem(withClip({ max: 10 }), { clip })).toBe("takes clips up to 10 s and this one is 12 s");
    expect(stepInputProblem(withClip({ min: 15 }), { clip })).toBe("needs clips of at least 15 s and this one is 12 s");
    // A real clip is rarely a round length: it is said short, and never as the limit it is over.
    expect(stepInputProblem(withClip({ max: 10 }), { clip: { ...clip, durationSec: 23.4371 } })).toBe("takes clips up to 10 s and this one is 23.4 s");
    expect(stepInputProblem(withClip({ max: 10 }), { clip: { ...clip, durationSec: 10.04 } })).toBe("takes clips up to 10 s and this one is 10.04 s");
    expect(stepInputProblem(withClip({ sizeMb: 25 }), { clip })).toBe("takes clips under 25 MB; this clip is 40.0 MB");
    expect(stepInputProblem(withClip({ minFps: 30 }), { clip })).toBe("needs at least 30 fps; this clip is 24 fps");
    expect(stepInputProblem(withClip({ pxRange: [256, 1024] }), { clip })).toBe("takes clips within 256–1024 px; this clip is 1280×720 px");
    const seedance = withClip({ pxArea: [640 * 640, 834 * 1112] });
    expect(stepInputProblem(seedance, { clip: { ...clip, width: 720, height: 1280 } })).toBeNull();
    expect(stepInputProblem(seedance, { clip: { ...clip, width: 1080, height: 1920 } })).toContain("pixels in area");
    expect(stepInputProblem(seedance, { clip: { ...clip, width: 320, height: 480 } })).toContain("pixels in area");
    const worded = { ...base, schema: { components: { schemas: { Input: { properties: { text: { type: "string", maxLength: 20 } } } } } } } as typeof base;
    expect(stepInputProblem(worded, { text: "A line that is longer than twenty characters." })).toBe("takes up to 20 characters; this line has 45");
    expect(stepInputProblem(worded, { text: "Short line." })).toBeNull();
  });
});
