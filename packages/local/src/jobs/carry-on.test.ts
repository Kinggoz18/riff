import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LOCAL, ONLINE, providerPresets, QUALITY_TIERS, type Deployment, type EditOp, type QualityTier } from "@riff/core";
import { nodeSha256 } from "../hash.js";
import { openLocal } from "../runtime.js";
import { quoteJob } from "../usage/quote-job.js";
import { resetWorkerForTests } from "../worker/loop.js";
import { clearHandlers } from "../worker/registry.js";
import { enqueueEditJob, readEditChoices } from "./edit-api.js";

/** Extend and Bridge where the edit model only changes the clip it is given: they go to a model clips are made on. */

const dirs: string[] = [], open: Array<() => void> = [];
afterEach(() => { for (const close of open.splice(0)) close(); resetWorkerForTests(); clearHandlers(); vi.unstubAllEnvs(); for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const LUMA = "luma/agent/ray/v3.2/video-to-video";
async function studio(provider: "fal" | "replicate", tier: QualityTier, deployment: Deployment = LOCAL) {
  if (deployment.credits === "prepaid") vi.stubEnv("RIFF_DEPLOYMENT", "online");
  const dataDir = mkdtempSync(join(tmpdir(), "riff-carry-on-")); dirs.push(dataDir);
  mkdirSync(join(dataDir, "files")); mkdirSync(join(dataDir, "tmp")); writeFileSync(join(dataDir, "secret.key"), randomBytes(32));
  const s = openLocal({ dataDir, start: false, deployment }); open.push(() => s.db.close());
  s.secrets.set("fal", Buffer.from("fake-token")); s.secrets.set("replicate", Buffer.from("fake-token"));
  // Every role on the one provider, at one level, as a service that runs on it has them.
  s.settings.set("modelRoles", Object.fromEntries(providerPresets().filter((row) => row.provider === provider && row.tier === tier && !/happy-wan|pixverse|seedance-2\.6|kling\/v4\//.test(row.id)).map((row) => [row.role, `${row.provider}:${row.id}`])));
  const now = new Date().toISOString();
  for (const id of ["ast_a", "ast_b"]) await s.repository.saveAsset({ id, ownerId: "local", kind: "video", source: "generated", storageKey: `assets/local/${id}/original.mp4`, contentType: "video/mp4", bytes: 10, width: 1280, height: 720, durationSec: 5, posterKey: null, createdAt: now });
  const env = { ownerId: "local", repository: s.repository, queue: s.jobQueue, settings: s.settings, secrets: s.secrets };
  const start = async (op: EditOp, more: object = {}) => (await enqueueEditJob({ ...env, body: { op, assetId: "ast_a", secondAssetId: "ast_b", seconds: 5, prompt: "they walk on", region: { x: 0, y: 0, w: 0.5, h: 1 }, ...more }, groupId: "edits", batch: true, hash: nodeSha256 })).payload;
  const price = (op: EditOp, more: object = {}) => quoteJob({ ...env, getStorage: s.getStorage, dataDir }, { kind: "edit", op, durationSec: 5, shots: 1, count: 1, packs: 1, motionGuide: "fast", upscale: false, missing: false, ...more });
  const quote = async (op: EditOp) => (await price(op)).lines[0]!;
  return { s, start, price, quote, choices: () => readEditChoices({ settings: s.settings, secrets: s.secrets }) };
}

describe.each(QUALITY_TIERS)("at the %s level, on a provider whose edit model only changes a clip", (tier) => {
  it("Extend and Bridge run on a model that starts from the clip's last frame, at its price, and the form says so", async () => {
    const { start, quote, choices } = await studio("fal", tier), told = await choices();
    for (const op of ["extend", "bridge"] as const) {
      const { provider, modelId } = await start(op);
      expect(provider).toBe("fal"); expect(modelId).toMatch(/^(?:fal-ai\/kling-video\/o3\/|kling\/v4\.5-preview\/image-to-video)/);
      expect((await quote(op)).model).toBe(modelId);
      expect(told.standing[op]).toBe(`fal:${modelId}`); expect(told.roles[op]).toMatch(/^video(?:Preview|Final)$/);
    }
    // Every length it is offered is one that model makes.
    expect(Math.min(...told.seconds!)).toBeGreaterThanOrEqual(3);
    // What the edit model is for stays with it.
    for (const op of ["fix", "reframe"] as const) { expect((await quote(op)).model).toBe(LUMA); expect(told.standing[op]).toBe(`fal:${LUMA}`); expect(told.roles).not.toHaveProperty(op); }
    expect((await start("fix")).modelId).toBe(LUMA);
  });

  it("nothing moves on a provider whose edit model can add to a clip", async () => {
    const { s, start, quote, choices } = await studio("replicate", tier), own = s.settings.getModelRoles().videoEdit!.replace(/^replicate:/, ""), told = await choices();
    for (const op of ["extend", "bridge", "fix"] as const) { expect((await start(op)).modelId).toBe(own); expect((await quote(op)).model).toBe(own); expect(told.standing[op]).toBe(`replicate:${own}`); }
    expect(told.roles).toEqual({});
  });
});

it("a bridge is priced as long as it is made, whatever the length of the clips it joins", async () => {
  const { price } = await studio("fal", "medium"), kling = { provider: "fal", id: "kling/v4.5-preview/image-to-video" };
  const of = async (durationSec: number, more: object = {}) => (await price("bridge", { durationSec, ...more })).lines[0]!.microUsd;
  expect(await of(2)).toBe(await of(40)); expect(await of(2, { modelOverride: kling })).toBe(await of(40, { modelOverride: kling }));
  expect(await of(2)).toBe((await price("extend", { durationSec: 5 })).lines[0]!.microUsd);
});

describe("a model picked for Extend", () => {
  it("is one that can do it: the edit model is refused before anything starts, and a clip model is run on its endpoint for pictures", async () => {
    const { s, start, price } = await studio("fal", "medium");
    await expect(start("extend", { modelOverride: { provider: "fal", id: LUMA } })).rejects.toThrow(/cannot carry one on/);
    // The price says it first, so the form can, and an app is refused with it.
    const told = await price("extend", { modelOverride: { provider: "fal", id: "alibaba/wan-3.0/reference-to-video" } });
    expect(told.lines).toEqual([]); expect(told.reviewError).toMatch(/cannot carry one on\. Choose another model for this step\.$/);
    expect((await s.jobQueue.list({ ownerId: "local", kind: ["edit"] })).items).toHaveLength(0);
    expect((await start("extend", { modelOverride: { provider: "fal", id: "kling/v4.5-preview/text-to-video" } })).modelId).toBe("kling/v4.5-preview/image-to-video");
  });

  it("follows the list a service offers for clips", async () => {
    const { s, start, quote } = await studio("fal", "medium", ONLINE);
    s.settings.set("activeProvider", "fal"); s.settings.set("modelRoster", { roles: { videoEdit: [`fal:${LUMA}`], videoPreview: ["fal:kling/v4.5-preview/image-to-video"], videoFinal: ["fal:kling/v4.5-preview/image-to-video"] } });
    s.settings.set("modelRoles", { ...s.settings.getModelRoles(), videoPreview: "fal:kling/v4.5-preview/image-to-video", videoFinal: "fal:kling/v4.5-preview/image-to-video" });
    expect((await start("extend")).modelId).toBe("kling/v4.5-preview/image-to-video"); expect((await quote("extend")).model).toBe("kling/v4.5-preview/image-to-video");
    await expect(start("extend", { modelOverride: { provider: "fal", id: "fal-ai/kling-video/o3/pro/reference-to-video" } })).rejects.toThrow(/isn't available here/);
  });
});
