import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { STYLE_PACKS, emptyVideoPayload, emptyImagePayload, picksForTier, resolveRole, type ReferenceUse, type VideoPayload, type VideoResult, type Job, type OpenApiSchema } from "@riff/core";
import { createFakeProvider } from "@riff/core/testing";
import { openLocal } from "../../runtime.js";
import { nodeSha256 } from "../../hash.js";
import { enqueueVideoJob } from "../../jobs/video-api.js";
import { enqueueChainedShot } from "../../jobs/chain-api.js";
import { createVideoHandler } from "./video.js";
import { createImageHandler } from "./image.js";
import { COVER_CONTENT_NOTE, COVER_NOTE, COVER_START_NOTE } from "./reference-snapshot.js";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
const a: ReferenceUse = { source: { type: "asset", id: "ast_a" }, role: "identity", strength: 1, character: "Ada", characterSource: "avatar:a" };
const b: ReferenceUse = { source: { type: "asset", id: "ast_b" }, role: "style", strength: 1 };
const now = "2026-01-01T00:00:00.000Z";

async function harness(shape: "text" | "single" | "many" | "split" = "many", pictures?: string) {
  const dataDir = mkdtempSync(join(tmpdir(), "riff-reference-")); dirs.push(dataDir);
  mkdirSync(join(dataDir, "files")); writeFileSync(join(dataDir, "secret.key"), randomBytes(32));
  const s = openLocal({ dataDir, start: false });
  s.settings.set("modelRoles", { ...picksForTier("medium"), videoFinal: "fal:alibaba/wan-3.0/reference-to-video" });
  s.secrets.set("fal", Buffer.from("fake-token")); s.secrets.set("replicate", Buffer.from("fake-token"));
  for (const id of ["ast_a", "ast_b"]) await s.repository.saveAsset({ id, ownerId: "local", kind: "image", source: "upload", storageKey: `assets/local/${id}/original.png`, contentType: "image/png", bytes: 3, width: null, height: null, durationSec: null, posterKey: null, createdAt: now });
  const base = createFakeProvider({ kind: "fal" });
  const pick = { ...resolveRole(picksForTier("medium"), "videoPreview"), version: null };
  const schema: OpenApiSchema = { components: { schemas: { Input: { properties: {
    prompt: { type: "string", maxLength: 4000 }, duration: { type: "number" }, resolution: { type: "string", enum: ["480p", "1080p"] },
    ...(shape === "single" ? { image: { type: "string", format: "uri" } } : shape === "many" || shape === "split" ? { image: { type: "string", format: "uri" }, last_frame: { type: "string", format: "uri" }, reference_images: { type: "array", ...(pictures ? { description: pictures } : {}) }, image_weights: { type: "array" }, ...(shape === "split" ? { style_reference_images: { type: "array", maxItems: 1 } } : {}) } : {}),
  } } } } };
  const inputs: Record<string, unknown>[] = [];
  let lists = 0;
  const client = { ...base, getModel: async (id: string) => { const m = await base.getModel(id); return { ...m, schema, caps: { ...m.caps, imageIn: shape === "single", imagesIn: shape === "many" || shape === "split", referenceImageMax: shape === "text" ? 0 : shape === "single" ? 1 : 8, promptMax: 4000, resolutions: ["480p", "1080p"] } }; }, listModels: async () => { lists++; throw new Error("A cover must not reroute"); }, submit: async (body: Parameters<typeof base.submit>[0], signal?: AbortSignal) => { inputs.push(body.input ?? {}); expect([pick.id, "fal-ai/kling-video/o3/standard/reference-to-video"]).toContain(body.model); return base.submit(body, signal); } };
  const deps = { queue: s.jobQueue, settings: s.settings, secrets: s.secrets, storage: s.getStorage(), artifacts: s.getArtifacts(), repository: s.repository, usage: s.usage, gates: s.gates, ledger: s.ledger, log: s.log, dataDir, clock: { now: () => Date.now() }, hash: nodeSha256, sleep: async () => undefined, clientFor: () => ({ client, pick }) };
  const handler = createVideoHandler(() => deps);
  async function run(job: Job, kind: "video" | "image" = "video") {
    const claimed = await s.jobQueue.claim({ kinds: [kind] }); expect(claimed?.id).toBe(job.id);
    const result = await (kind === "video" ? handler : createImageHandler(() => deps))(claimed!, { queue: s.jobQueue, heartbeat: update => s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update) }, new AbortController().signal);
    await s.jobQueue.complete(claimed!.id, claimed!.claimToken, result);
    return result as VideoResult;
  }
  const api = { ownerId: "local", queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, gates: s.gates, hash: nodeSha256 };
  async function draft(references: ReferenceUse[]) { const job = await s.jobQueue.enqueue({ ownerId: "local", kind: "video", payload: { ...emptyVideoPayload(), prompt: "Walk", references } }); return { job, result: await run(job) }; }
  async function project(sequenceRefs: ReferenceUse[], shotRefs: ReferenceUse[] = []) {
    await s.repository.saveProject({ id: "prj_test", ownerId: "local", title: "Short", aspectRatio: "16:9", world: { logline: "", story: "", scene: null, format: null, shots: [] }, createdAt: now, updatedAt: now });
    await s.repository.insertShot({ id: "sht_next", projectId: "prj_test", index: 0, title: "Next", prompt: "Keep walking", durationSec: 4, cameraPresetId: null, stylePresetId: null, startFrom: "blank", startImageAssetId: null, mood: "", lighting: "", framing: "", cut: "continue", references: shotRefs, latestGenerationId: null, trimInMs: 0, trimOutMs: null, createdAt: now, updatedAt: now });
    return { scene: null, references: sequenceRefs, stylePresetId: null, mood: "", lighting: "", seedPolicy: "fixed" as const, seed: 1 };
  }
  return { s, run, api, inputs, draft, project, lists: () => lists, close: () => s.db.close() };
}

for (const pack of STYLE_PACKS) for (const kind of ["video", "image"] as const) for (const shape of ["text", "single"] as const) it(`${kind}: ${pack.label} is optional on a ${shape === "text" ? "text-only model" : "single-image-field model with a character"}`, async () => {
  const h = await harness(shape);
  const refs = shape === "single" ? [a] : [];
  const payload = kind === "video" ? { ...emptyVideoPayload(), prompt: "Walk", stylePresetId: pack.id, references: refs } : { ...emptyImagePayload(), prompt: "Walk", stylePresetId: pack.id, references: refs };
  const job = await h.s.jobQueue.enqueue({ ownerId: "local", kind, payload });
  const out = await h.run(job, kind);
  expect(h.lists()).toBe(0);
  expect(h.inputs).toHaveLength(1);
  const imageFields = new Set(["image", "reference_images", "style_reference_images", "image_input", "input_images", "images", "image_urls", "subject_reference", "input_image", "init_image", "image_url", "media", "start_image", "first_frame", "last_frame"]);
  expect(Object.keys(h.inputs[0]!).filter(key => imageFields.has(key))).toEqual(shape === "single" ? ["image"] : []);
  expect(h.inputs[0]?.prompt).toContain(pack.phrase);
  expect(h.inputs[0]?.prompt).not.toContain("style only");
  expect(h.inputs[0]?.style_reference_images).toBeUndefined();
  if (shape === "single") expect(h.inputs[0]?.image).toBe("https://files.example/fake/assets/ast_a");
  expect((await h.s.log.list(job.id)).filter(row => (row.detail as { message?: string }).message === COVER_NOTE)).toHaveLength(1);
  expect(out.referenceSnapshot?.references).toEqual(refs);
  h.close();
}, 45000);

it("reshoot, chain and HD send one native legend with frozen characters", async () => {
  const h = await harness();
  const sequence = await h.project([a, b]);
  const first = await h.s.jobQueue.enqueue({ ownerId: "local", kind: "video", payload: JSON.parse(JSON.stringify({ ...emptyVideoPayload(), prompt: "Walk", references: [a, b], sequence })) });
  const result = await h.run(first);
  const snapshot = result.referenceSnapshot!;
  const reshoot = await enqueueVideoJob({ ...h.api, body: { prompt: snapshot.prompt, references: [a, b], reshoot: result.generationId, groupId: "reshoot" } });
  await h.run(reshoot);
  const generation = await h.s.repository.getGeneration(result.generationId);
  const chain = await enqueueChainedShot({ ...h.api, groupId: "chain", nextShotId: "sht_next", previousGenerationId: result.generationId, lastAssetId: (generation!.params as { lastAssetId: string }).lastAssetId });
  expect((chain!.payload as VideoPayload).referenceSnapshot).toEqual(snapshot);
  await h.run(chain!);
  const hd = await enqueueVideoJob({ ...h.api, body: { quality: "final", draftJobId: first.id, groupId: "hd" } });
  await h.run(hd);
  for (const input of h.inputs) if (typeof input.prompt === "string") {
    const legend = input.elements ? "@Element1: identity of this character, keep face and features. @image1: style only, use its look, not its content." : snapshot.legend;
    expect(input.prompt.split(legend), JSON.stringify(input)).toHaveLength(2);
    expect(input.prompt.match(/identity of this character/g)).toHaveLength(1);
    expect(JSON.stringify(input)).toContain("ast_a");
    expect(JSON.stringify(input)).toContain("ast_b");
  }
  h.close();
}, 45000);

for (const change of ["added", "removed"] as const) it(`rebuilds reshoot and chain bindings when a reference is ${change}`, async () => {
  const h = await harness();
  const before = change === "added" ? [a] : [a, b];
  const after = change === "added" ? [a, b] : [a];
  const sequence = await h.project(change === "added" ? [a] : after, change === "added" ? [b] : []);
  const first = await h.s.jobQueue.enqueue({ ownerId: "local", kind: "video", payload: JSON.parse(JSON.stringify({ ...emptyVideoPayload(), prompt: "Walk", references: before, sequence })) });
  const result = await h.run(first);
  const reshoot = await enqueueVideoJob({ ...h.api, body: { prompt: "Walk", references: after, reshoot: result.generationId, groupId: "reshoot" } });
  expect(reshoot.payload.referenceSnapshot).toBeUndefined();
  expect((await h.run(reshoot)).referenceSnapshot?.references).toEqual(after);
  const generation = await h.s.repository.getGeneration(result.generationId);
  const chain = await enqueueChainedShot({ ...h.api, groupId: "chain", nextShotId: "sht_next", previousGenerationId: result.generationId, lastAssetId: (generation!.params as { lastAssetId: string }).lastAssetId });
  expect((chain!.payload as VideoPayload).referenceSnapshot).toBeUndefined();
  expect((await h.run(chain!)).referenceSnapshot?.references).toEqual(after);
  h.close();
}, 45000);

it("refuses to drop a real Cel Library preview on a full single-image model", async () => {
  const h = await harness("single");
  await h.s.repository.saveReference({ id: "ref_cel", ownerId: "local", kind: "style", name: "Cel", notes: "Ink", assetIds: ["ast_b"], createdAt: now, updatedAt: now });
  const job = await h.s.jobQueue.enqueue({ ownerId: "local", kind: "video", payload: { ...emptyVideoPayload(), prompt: "Walk", references: [a], stylePresetId: "cel" } });
  await expect(h.run(job)).rejects.toThrow(/accepts 1 reference/);
  expect(h.inputs).toHaveLength(0);
  expect(h.lists()).toBe(0);
  expect((await h.s.log.list(job.id)).some(row => (row.detail as { message?: string }).message === COVER_NOTE)).toBe(false);
  h.close();
});

it("drops only the built-in cover when a separate style field is already full", async () => {
  const h = await harness("split");
  const job = await h.s.jobQueue.enqueue({ ownerId: "local", kind: "video", payload: { ...emptyVideoPayload(), prompt: "Walk", references: [b], stylePresetId: "cel" } });
  const out = await h.run(job);
  expect(h.inputs[0]?.style_reference_images).toEqual(["https://files.example/fake/assets/ast_b"]);
  expect(h.lists()).toBe(0);
  expect(out.referenceSnapshot?.references).toEqual([b]);
  expect((await h.s.log.list(job.id)).some(row => (row.detail as { message?: string }).message === COVER_NOTE)).toBe(true);
  h.close();
}, 45000);

describe("a style's built-in cover goes only where it adds a look", () => {
  const cover = (use: ReferenceUse) => use.source.type === "reference" && use.source.id.startsWith("builtin-style:");
  const notes = async (h: Awaited<ReturnType<typeof harness>>, id: string) => (await h.s.log.list(id)).map(row => (row.detail as { message?: string }).message);
  // Kling 3 Omni's own words for its reference pictures; Seedream 5 Pro's for its input pictures.
  const CONTENT = "Reference images for elements, scenes, or styles. Supports .jpg/.jpeg/.png. Max 7 without video, 4 with video.";
  const IMAGE_TO_IMAGE = "Input image(s). In standard mode, 1-10 reference images for image-to-image generation.";

  it("a take that starts from a picture gets the style as words only, even on a model that reads pictures as style", async () => {
    const h = await harness("many");
    const job = await h.s.jobQueue.enqueue({ ownerId: "local", kind: "video", payload: { ...emptyVideoPayload(), prompt: "The poster comes alive", stylePresetId: "comic", startImageAssetId: "ast_b", references: [] } });
    const out = await h.run(job);
    expect(h.inputs[0]?.start_image_url ?? h.inputs[0]?.image).toBe("https://files.example/fake/assets/ast_b");
    expect(h.inputs[0]?.reference_images).toBeUndefined();
    expect(h.inputs[0]?.prompt).toContain("printed comic");
    expect(h.inputs[0]?.prompt).not.toContain("style only");
    expect(out.referenceSnapshot?.references.some(cover) ?? false).toBe(false);
    expect(await notes(h, job.id)).toContain(COVER_START_NOTE);
    h.close();
  }, 45000);

  it("a take with no start picture on a model that takes a picture's content gets the style as words only", async () => {
    const h = await harness("many", CONTENT);
    const job = await h.s.jobQueue.enqueue({ ownerId: "local", kind: "video", payload: { ...emptyVideoPayload(), prompt: "Walk", stylePresetId: "comic", references: [a] } });
    const out = await h.run(job);
    expect(h.inputs[0]?.reference_images).toEqual(["https://files.example/fake/assets/ast_a"]);
    expect(h.inputs[0]?.prompt).toContain("printed comic");
    expect(out.referenceSnapshot?.references).toEqual([a]);
    expect(await notes(h, job.id)).toContain(COVER_CONTENT_NOTE);
    h.close();
  }, 45000);

  it("a take with no start picture on a model that reads pictures as style still gets the cover", async () => {
    const h = await harness("many");
    const job = await h.s.jobQueue.enqueue({ ownerId: "local", kind: "video", payload: { ...emptyVideoPayload(), prompt: "Walk", stylePresetId: "comic", references: [a] } });
    const out = await h.run(job);
    expect((h.inputs[0]?.reference_images as string[] | undefined)?.length).toBe(2);
    expect(out.referenceSnapshot?.references.filter(cover)).toHaveLength(1);
    const said = await notes(h, job.id);
    for (const note of [COVER_NOTE, COVER_START_NOTE, COVER_CONTENT_NOTE]) expect(said).not.toContain(note);
    h.close();
  }, 45000);

  it("a picture made by a model that builds it from the pictures it is given gets the style as words only", async () => {
    const h = await harness("many", IMAGE_TO_IMAGE);
    const job = await h.s.jobQueue.enqueue({ ownerId: "local", kind: "image", payload: { ...emptyImagePayload(), prompt: "A poster", stylePresetId: "comic", references: [a] } });
    const out = await h.run(job, "image");
    expect(out.referenceSnapshot?.references).toEqual([a]);
    expect(h.inputs[0]?.prompt).toContain("printed comic");
    expect(h.inputs[0]?.prompt).not.toContain("style only");
    expect(await notes(h, job.id)).toContain(COVER_CONTENT_NOTE);
    h.close();
  }, 45000);

  it("a picture made by a model that reads pictures as style still gets the cover", async () => {
    const h = await harness("many", "Pictures whose style to follow.");
    const job = await h.s.jobQueue.enqueue({ ownerId: "local", kind: "image", payload: { ...emptyImagePayload(), prompt: "A poster", stylePresetId: "comic", references: [a] } });
    const out = await h.run(job, "image");
    expect(out.referenceSnapshot?.references.filter(cover)).toHaveLength(1);
    expect(JSON.stringify(h.inputs[0])).toContain("comic");
    h.close();
  }, 45000);
});
