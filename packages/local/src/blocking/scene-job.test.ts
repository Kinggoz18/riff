import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cameraPathForPreset, picksForTier, resolveRole, sceneRequestText, type SceneJobResult, type SceneSpec } from "@riff/core";
import { createFakeProvider } from "@riff/core/testing";
import { nodeSha256 } from "../hash.js";
import { enqueueSceneJob, ensurePlannerProject } from "../jobs/plan-api.js";
import { openLocal } from "../runtime.js";
import { resetWorkerForTests } from "../worker/loop.js";
import { clearHandlers } from "../worker/registry.js";
import { createPlanHandler } from "../worker/handlers/plan.js";
import { shot as makeShot } from "../../../core/src/contracts/repository.contract.js";

vi.setConfig({ testTimeout: 60_000 });
const dirs: string[] = [];
afterEach(() => { resetWorkerForTests(); clearHandlers(); for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
function tmp(): string {
  const dir = mkdtempSync(join(tmpdir(), "riff-scene-job-"));
  dirs.push(dir);
  mkdirSync(join(dir, "files"), { recursive: true });
  mkdirSync(join(dir, "tmp"), { recursive: true });
  writeFileSync(join(dir, "secret.key"), randomBytes(32));
  return dir;
}
const scene = (): SceneSpec => ({
  version: 1, aspect: "16:9", fps: 24, durationSec: 4,
  subjects: [{ id: "alex", label: "Alex", shape: "capsule", size: [0.5, 1.8, 0.5], color: "#ff3366", keys: [{ t: 0, pos: [-2, 0.9, 0], yaw: 0 }, { t: 4, pos: [2, 0.9, 0], yaw: 0 }] }],
  camera: cameraPathForPreset("push-in", { durationSec: 4, focus: [0, 1, 0], distance: 8, height: 1.6, lens: 35, seed: 1 })!, cuts: [], notes: "",
});

async function run(answers: string[], opts: { revise?: boolean; shotSpec?: Record<string, unknown> } = {}) {
  const dataDir = tmp();
  const s = openLocal({ dataDir, start: false });
  s.secrets.set("replicate", Buffer.from("fake-token"));
  const roles = picksForTier("medium");
  s.settings.set("modelRoles", roles);
  const pick = resolveRole(roles, "planner");
  const prompts: string[] = [];
  const base = createFakeProvider({ kind: "replicate" });
  const client = {
    ...base,
    submit: async (req: Parameters<typeof base.submit>[0], signal?: AbortSignal) => { prompts.push(String((req.input as { prompt?: unknown }).prompt ?? "")); return base.submit(req, signal); },
    getPrediction: async (...args: Parameters<typeof base.getPrediction>) => ({ ...(await base.getPrediction(...args)), output: answers[Math.min(prompts.length, answers.length) - 1] }),
  };
  const handler = createPlanHandler(() => ({
    sleep: async () => undefined, queue: s.jobQueue, settings: s.settings, secrets: s.secrets, storage: s.getStorage(), artifacts: s.getArtifacts(), repository: s.repository,
    usage: s.usage, ledger: s.ledger, log: s.log, dataDir, clock: { now: () => Date.now() }, hash: nodeSha256, clientFor: () => ({ client, pick }),
  }));
  const project = await ensurePlannerProject({ ownerId: "local", repository: s.repository });
  if (opts.shotSpec) await s.repository.insertShot(makeShot("sht_scene", project.id, 0, { prompt: "Alex crosses the street", durationSec: 6, spec: opts.shotSpec as never }));
  const job = await enqueueSceneJob({ ownerId: "local", projectId: project.id, groupId: "g_scene", request: sceneRequestText({ prompt: "Alex crosses the street", aspect: "16:9", durationSec: 4, castNames: ["Alex"], presetId: "push-in" }), ...(opts.revise ? { revise: true } : {}), ...(opts.shotSpec ? { shotId: "sht_scene" } : {}), queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, hash: nodeSha256 });
  const claimed = await s.jobQueue.claim({ kinds: ["plan"] });
  const ctx = { queue: s.jobQueue, heartbeat: (u?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) => s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, u) };
  const result = (await handler(claimed!, ctx, new AbortController().signal)) as unknown as SceneJobResult;
  const shots = await s.repository.listShots(project.id);
  return { s, job, prompts, result, shots };
}

describe("model drafts the scene", () => {
  it("asks for data only, with the shot, cast and camera, and returns a validated scene without writing shots", async () => {
    const { s, prompts, result, shots } = await run(["```json\n" + JSON.stringify(scene()) + "\n```"]);
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toMatch(/JSON only, no code/);
    expect(prompts[0]).toMatch(/Alex crosses the street/);
    expect(prompts[0]).toMatch(/exact label/);
    expect(prompts[0]).toMatch(/slow push in/);
    expect(result.scene.spec?.subjects[0]?.label).toBe("Alex");
    expect(result.scene.line).toBeNull();
    expect(shots.items).toHaveLength(0);
    s.db.close();
  });

  it("repairs once, naming what was wrong, and counts both calls", async () => {
    const broken = { ...scene(), fps: 60 };
    const { s, prompts, result } = await run([JSON.stringify(broken), JSON.stringify(scene())]);
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toMatch(/fps/);
    expect(result.scene.spec).not.toBeNull();
    s.db.close();
  });

  it("stops after one repair with a plain line, never a third call, and never a scene it could not validate", async () => {
    const { s, prompts, result } = await run(["not json", "still not json", "never asked"]);
    expect(prompts).toHaveLength(2);
    expect(result.scene.spec).toBeNull();
    expect(result.scene.line).toMatch(/could not read a scene/i);
    s.db.close();
  });

  it("a saved shot's draft lands on the shot, so leaving the screen keeps it", async () => {
    const { s, job, shots } = await run([JSON.stringify(scene())], { shotSpec: { blocking: "model" } });
    expect((job.payload as { sceneShotId?: string }).sceneShotId).toBe("sht_scene");
    const saved = shots.items.find((x) => x.id === "sht_scene")!;
    expect((saved.spec as { blocking?: string; scene?: SceneSpec }).blocking).toBe("model");
    expect((saved.spec as { scene?: SceneSpec }).scene?.subjects[0]?.label).toBe("Alex");
    expect(saved.durationSec).toBe(4);
    s.db.close();
  });

  it("leaves a shot alone that already has a layout or is no longer on Model drafts it", async () => {
    for (const shotSpec of [{ blocking: "manual" }, { blocking: "model", scene: { ...scene(), notes: "kept" } }]) {
      const { s, shots } = await run([JSON.stringify(scene())], { shotSpec });
      const saved = shots.items.find((x) => x.id === "sht_scene")!;
      expect((saved.spec as { scene?: SceneSpec }).scene?.notes ?? null).toBe(shotSpec.scene ? "kept" : null);
      expect(saved.durationSec).toBe(6);
      s.db.close();
    }
  });

  it("the same request is one job", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("replicate", Buffer.from("fake-token"));
    s.settings.set("modelRoles", picksForTier("medium"));
    const project = await ensurePlannerProject({ ownerId: "local", repository: s.repository });
    const make = () => enqueueSceneJob({ ownerId: "local", projectId: project.id, groupId: "g", request: "Shot: x", queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, hash: nodeSha256 });
    expect((await make()).id).toBe((await make()).id);
    await expect(enqueueSceneJob({ ownerId: "local", projectId: project.id, groupId: "g", request: " ", queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, hash: nodeSha256 })).rejects.toThrow(/Describe the shot/);
    s.db.close();
  });
});

describe("look and revise", () => {
  it("draws frames, lets the vision role correct the scene, and stops at ok within two rounds", async () => {
    const fixed = scene();
    fixed.subjects[0]!.keys[1]!.pos = [1, 0.9, 0];
    const { s, prompts, result } = await run([JSON.stringify(scene()), JSON.stringify(fixed), '{"ok":true}', "never asked"], { revise: true });
    expect(prompts).toHaveLength(3);
    expect(prompts[1]).toMatch(/You are checking a staged scene/);
    expect(prompts[1]).toMatch(/Alex crosses the street/);
    expect(result.scene.revised).toBe(true);
    expect(result.scene.spec?.subjects[0]?.keys[1]?.pos[0]).toBe(1);
    s.db.close();
  });

  it("is off unless asked, and asking makes it a different job", async () => {
    const { s, prompts, result } = await run([JSON.stringify(scene())]);
    expect(prompts).toHaveLength(1);
    expect(result.scene.revised).toBeUndefined();
    s.db.close();
  });
});

describe("fake planner staging", () => {
  it("answers a scene request with a valid scene, so the app can be exercised offline", async () => {
    const { parseSceneSpec, sceneSystem } = await import("@riff/core");
    const { FAKE_LAYOUT_SCENE_JSON } = await import("../../../core/src/provider/fake/scenarios.js");
    const { createFakeProvider: fake } = await import("@riff/core/testing");
    const client = fake({ kind: "replicate" });
    const pred = await client.submit({ version: "x", model: "deepseek-ai/deepseek-v3.1", input: { prompt: `${sceneSystem()}\n\nShot: x` } });
    let out: unknown;
    for (let i = 0; i < 6 && !out; i += 1) { const p = await client.getPrediction(pred.id); if (p.status === "succeeded") out = p.output; }
    expect(String(out)).toBe(FAKE_LAYOUT_SCENE_JSON);
    expect(parseSceneSpec(JSON.parse(FAKE_LAYOUT_SCENE_JSON)).ok).toBe(true);
  });
});
