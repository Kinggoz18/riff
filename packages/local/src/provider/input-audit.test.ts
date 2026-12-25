import { describe, expect, it } from "vitest";
import {
  assertEditPayload, buildCutoutInput, buildDepthInput, buildEditInput, buildImageInput, buildMatteInput, buildPlanInput, buildSegmentInput, buildStemInput,
  buildUpscaleInput, buildVideoInput, buildVisionInput, emptyVideoPayload, taskEndpoint, taskSiblings, FAL_SCHEMA_SNAPSHOT, inputProblems, providerPresets, REPLICATE_SCHEMA_SNAPSHOT, type ImagePayload, type OpenApiSchema,
} from "@riff/core";

const URL1 = "https://files.example/a.mp4", IMG = "https://files.example/a.png", SND = "https://files.example/a.mp3";
const image: ImagePayload = { prompt: "a paper boat", model: "preview", useAs: "sheet", aspectRatio: "16:9", resolution: "1K", n: 2, references: [], projectId: null, shotId: null, reshoot: null, avatarId: null, viewLabels: [], stylePresetId: null, stylePackId: null, panelShotIds: [], viewAngleId: null } as unknown as ImagePayload;

type Run = { feature: string; build: () => unknown };

/** Every request the app builds for a role, on the model's own schema. A builder that finds no field for its job refuses, which is not a mismatch. */
function runsFor(role: string, schema: OpenApiSchema, id: string): Run[] {
  const edit = (op: string, extra: Record<string, unknown>, urls: Record<string, unknown>, label = op) => ({
    feature: `edit:${label}`,
    build: () => buildEditInput(schema, assertEditPayload({ provider: "fal", modelId: id, op, assetId: "a", prompt: "make it smoother", durationSec: 4, ...extra }), urls),
  });
  switch (role) {
    case "planner": return [{ feature: "plan", build: () => buildPlanInput(schema, "plan a short", id) }];
    case "image": return [
      { feature: "image", build: () => buildImageInput(schema, image, {}) },
      { feature: "image+reference", build: () => buildImageInput(schema, image, { references: [IMG, IMG] }) },
    ];
    case "imageEdit": return [{ feature: "image-edit", build: () => buildImageInput(schema, image, { references: [IMG, IMG] }) }];
    case "videoPreview": case "videoFinal": {
      // A model split by task is sent each kind of clip on the endpoint for it (`endpointForInputs`), and only that kind.
      const task = ["text-to-video", "image-to-video", "reference-to-video"].findIndex((name) => taskEndpoint(id, name as "text-to-video") === id);
      const clip = { ...emptyVideoPayload(), prompt: "walk", model: id, durationSec: 4 };
      if (task >= 0) return [{ feature: "video", build: () => buildVideoInput(schema, clip, [{}, { start: IMG }, { references: [IMG, IMG] }][task]!) }];
      return [
      { feature: "video", build: () => buildVideoInput(schema, { ...emptyVideoPayload(), prompt: "walk", model: id, durationSec: 4 }, {}) },
      { feature: "video+frame", build: () => buildVideoInput(schema, { ...emptyVideoPayload(), prompt: "walk", model: id, durationSec: 4 }, { start: IMG, references: [IMG, IMG] }) },
      ];
    }
    case "videoEdit": return [
      edit("fix", { region: { x: 0.1, y: 0.1, w: 0.5, h: 0.5 } }, { video: URL1, mask: IMG }),
      edit("fix", { region: { x: 0, y: 0, w: 1, h: 1 } }, { video: URL1 }, "fix-whole"),
      edit("extend", { seconds: 4 }, { video: URL1, first: IMG }),
      edit("bridge", { secondAssetId: "b" }, { video: URL1, first: IMG, last: IMG }),
      edit("reframe", { aspectRatio: "9:16" }, { video: URL1 }),
    ];
    case "sfx": return [edit("sfx", {}, { video: URL1 })];
    case "speech": return [edit("speech", { text: "Hello there.", consent: true }, {})];
    case "lipSync": return [edit("lipsync", { secondAssetId: "b", consent: true }, { video: URL1, audio: SND })];
    case "upscale": return [{ feature: "upscale", build: () => buildUpscaleInput(schema, { videoUrl: URL1, targetResolution: "1080p" }) }];
    case "music": return [edit("music", { prompt: "calm piano" }, {})];
    case "depth": return [{ feature: "depth", build: () => buildDepthInput(schema, { videoUrl: URL1 }) }];
    case "segment": return [{ feature: "segment", build: () => buildSegmentInput(schema, { videoUrl: URL1, prompt: "person" }) }, { feature: "matte", build: () => buildMatteInput(schema, URL1) }, { feature: "cutout", build: () => buildCutoutInput(schema, IMG) }];
    case "stemSplit": return [{ feature: "stem", build: () => buildStemInput(schema, { audioUrl: SND, stem: "vocals" }) }];
    case "qaVision": case "describe": return [{ feature: "vision", build: () => buildVisionInput(schema, { prompt: "describe", images: [IMG], modelId: id }) }];
    default: return [];
  }
}

describe("every request the app builds fits the model's own schema", () => {
  const fal = FAL_SCHEMA_SNAPSHOT;
  const replicate = REPLICATE_SCHEMA_SNAPSHOT;
  const seen = new Set<string>();
  const found: string[] = [];
  const stats = { rows: 0, noSchema: [] as string[], built: 0, refused: [] as string[] };
  const rows = providerPresets().flatMap((row) => [row, ...taskSiblings(row.id).map((id) => ({ ...row, id }))]);
  for (const row of rows) {
    const schema = row.provider === "fal" ? fal[row.id] : replicate[row.id];
    if (!schema) { if (!stats.noSchema.includes(`${row.provider}:${row.id}`)) stats.noSchema.push(`${row.provider}:${row.id}`); continue; }
    const key = `${row.role}|${row.provider}|${row.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    for (const run of runsFor(row.role, schema, row.id)) {
      let built: unknown;
      try { built = run.build(); stats.built += 1; } catch (e) { stats.refused.push(`${row.role}/${run.feature} ${row.provider}:${row.id} -> ${(e as Error).message}`); continue; }
      if (!built || typeof built !== "object") continue;
      for (const p of inputProblems(built as Record<string, unknown>, schema)) found.push(`${row.role} · ${run.feature} · ${row.provider}:${row.id} · ${p.field} ${p.problem}`);
    }
  }
  it("builds a real request for most pins, so a silent skip would show", () => { expect(stats.built).toBeGreaterThan(80); });
  it("has a recorded schema for every pin, so none goes unchecked", () => { expect(stats.noSchema).toEqual([]); });
  it("covers every Replicate pin's roles", () => {
    const checked = new Set([...seen].map((key) => key.split("|").slice(1).join(":")));
    const pins = [...new Set(providerPresets().filter((row) => row.provider === "replicate").map((row) => `replicate:${row.id}`))];
    expect(pins.filter((pin) => !checked.has(pin))).toEqual([]);
  });
  it("has no request the schema would refuse", () => {
    if (found.length) console.log(found.join("\n"));
    expect(found).toEqual([]);
  });
});
