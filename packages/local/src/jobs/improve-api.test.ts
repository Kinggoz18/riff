import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LOCAL, ONLINE, picksForTier, type Deployment, type EditPayload, type ImagePayload, type PlanPayload } from "@riff/core";
import { openLocal } from "../runtime.js";
import { nodeSha256 } from "../hash.js";
import { enqueueImproveTake, enqueuePromptImprove, withImprovedTakes } from "./improve-api.js";
import { enqueuePlanJob } from "./plan-api.js";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
const NOW = "2026-11-09T00:00:00.000Z";

async function setup(deployment: Deployment = LOCAL) {
  const dataDir = mkdtempSync(join(tmpdir(), "riff-improve-")); dirs.push(dataDir);
  mkdirSync(join(dataDir, "files")); mkdirSync(join(dataDir, "tmp")); writeFileSync(join(dataDir, "secret.key"), randomBytes(32));
  const s = openLocal({ dataDir, start: false, deployment });
  s.secrets.set("replicate", Buffer.from("fake-token")); s.secrets.set("fal", Buffer.from("fake-token"));
  s.settings.set("modelRoles", picksForTier("medium"));
  const memory = { revision: 1, cast: [
    { id: "cast_maya", name: "Maya", kind: "person", sourceId: null, references: [], sheetAssetId: null, viewAssetIds: [], description: "green bomber jacket", pin: "named", identityAssets: [] },
    { id: "cast_phone", name: "the light blue smartphone", kind: "product", sourceId: null, references: [], sheetAssetId: null, viewAssetIds: [], description: "three rear cameras", pin: "named", identityAssets: [] },
  ], look: { photoreal: false, stylePackId: null, lookPresetId: null, notes: "" }, rules: [], scene: { setting: "a sunny kitchen", lighting: "", props: "", colours: "", camera: "" }, sceneReferences: [], sceneNotes: {} };
  await s.repository.saveProject({ id: "prj_a", ownerId: "local", title: "Ad", aspectRatio: "9:16", world: { logline: "", story: "", scene: null, format: "ugc-ad", shots: [], memory }, createdAt: NOW, updatedAt: NOW } as never);
  await s.repository.insertShot({ id: "sht_a", projectId: "prj_a", index: 0, title: "Shot 1", prompt: "Maya holds up the phone Ends with: She smiles.", durationSec: 4, cameraPresetId: "static", stylePresetId: null, startFrom: "blank", startImageAssetId: "ast_pic", mood: "", lighting: "", framing: "", cut: "hard", references: [], latestGenerationId: null, trimInMs: 0, trimOutMs: null, spec: { subjects: [{ castId: "cast_phone", label: "the light blue smartphone", action: "" }] }, createdAt: NOW, updatedAt: NOW } as never);
  for (const [id, kind] of [["ast_pic", "image"], ["ast_clip", "video"]] as const) await s.repository.saveAsset({ id, ownerId: "local", kind, source: "generated", storageKey: `assets/local/${id}/original`, contentType: kind === "image" ? "image/png" : "video/mp4", bytes: 1, width: 64, height: 64, durationSec: kind === "video" ? 4 : null, posterKey: null, createdAt: NOW });
  async function finished(kind: "image" | "video", payload: Record<string, unknown>, result: Record<string, unknown>) {
    const job = await s.jobQueue.enqueue({ ownerId: "local", kind, groupId: "group_create", payload });
    const claimed = (await s.jobQueue.claim({ kinds: [kind] }))!;
    await s.jobQueue.complete(claimed.id, claimed.claimToken, result);
    return job;
  }
  const deps = { queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, hash: nodeSha256 };
  return { s, finished, deps };
}

describe("improve a take", () => {
  it("a picture goes alone to the picture edit, with who and what is in it as words, as a new picture take of its shot", async () => {
    const { finished, deps } = await setup();
    const take = await finished("image", { prompt: "Maya holds up the phone", projectId: "prj_a", shotId: "sht_a", aspectRatio: "9:16", references: [] }, { assetIds: ["ast_pic"] });
    const job = await enqueueImproveTake({ ...deps, ownerId: "local", groupId: "group_create", jobId: take.id, change: "make her smile", region: { x: 0.2, y: 0.1, w: 0.3, h: 0.3 } });
    const payload = job.payload as ImagePayload;
    expect(job.kind).toBe("image");
    expect(payload.editSource).toEqual({ assetId: "ast_pic", sourceJobId: take.id, change: "make her smile" });
    expect(payload.references).toEqual([]);
    expect(payload.useAs).toBe("edit");
    expect(payload.shotId).toBe("sht_a");
    expect(payload.prompt).toContain("Change only this in the area from 20% across and 10% down, 30% wide and 30% tall: make her smile.");
    expect(payload.prompt).toContain("Keep the light blue smartphone exactly as it is");
    expect(payload.prompt).toContain("Setting: a sunny kitchen.");
  });

  it("a picture from Assets with no take behind it goes alone, as a new picture outside any shot", async () => {
    const { deps } = await setup();
    const job = await enqueueImproveTake({ ...deps, ownerId: "local", groupId: "group_editor", jobId: "", assetId: "ast_pic", change: "make the sky orange", region: { x: 0, y: 0, w: 1, h: 0.4 } });
    const payload = job.payload as ImagePayload;
    expect(job.kind).toBe("image");
    expect(payload.editSource).toEqual({ assetId: "ast_pic", sourceJobId: "", change: "make the sky orange" });
    expect(payload.useAs).toBe("edit");
    expect(payload.shotId ?? null).toBeNull();
    expect(payload.projectId ?? null).toBeNull();
    await expect(enqueueImproveTake({ ...deps, ownerId: "local", groupId: "group_editor", jobId: "", assetId: "ast_clip", change: "sky" })).rejects.toThrow("That picture was not found.");
    await expect(enqueueImproveTake({ ...deps, ownerId: "someone", groupId: "group_editor", jobId: "", assetId: "ast_pic", change: "sky" })).rejects.toThrow("That picture was not found.");
  });

  it("a clip goes to the video edit with its span, its context and the shot it belongs to", async () => {
    const { finished, deps } = await setup();
    const take = await finished("video", { prompt: "Maya holds up the phone", userText: "Maya holds up the phone", projectId: "prj_a", shotId: "sht_a", aspectRatio: "9:16", references: [] }, { assetId: "ast_clip", generationId: "gen_a" });
    const job = await enqueueImproveTake({ ...deps, ownerId: "local", groupId: "group_create", jobId: take.id, change: "keep the phone screen lit", startSec: 1, endSec: 2.5 });
    const payload = job.payload as EditPayload;
    expect(job.kind).toBe("edit");
    expect(payload).toMatchObject({ op: "fix", assetId: "ast_clip", prompt: "keep the phone screen lit", startMs: 1000, endMs: 2500, region: null, take: { sourceJobId: take.id, shotId: "sht_a", projectId: "prj_a" } });
    expect(payload.context).toContain("Maya: green bomber jacket.");
    await expect(enqueueImproveTake({ ...deps, ownerId: "local", groupId: "group_create", jobId: take.id, change: "" })).rejects.toThrow("Say what should change.");
    await expect(enqueueImproveTake({ ...deps, ownerId: "local", groupId: "group_create", jobId: take.id, change: "x", startSec: 1, endSec: 1.2 })).rejects.toThrow("half a second");
  });

  it("a span that is the whole clip is no span at all", async () => {
    const { finished, deps } = await setup();
    const take = await finished("video", { prompt: "Maya holds up the phone", projectId: "prj_a", shotId: "sht_a", references: [] }, { assetId: "ast_clip" });
    const whole = await enqueueImproveTake({ ...deps, ownerId: "local", groupId: "group_create", jobId: take.id, change: "warmer light", startSec: 0, endSec: 4 });
    expect((whole.payload as EditPayload).startMs).toBeNull();
  });

  it("a finished clip improvement is listed as a take of its shot; other edits are not takes", async () => {
    const { s, finished } = await setup();
    const take = await finished("video", { prompt: "Maya holds up the phone", projectId: "prj_a", shotId: "sht_a", quality: "draft" }, { assetId: "ast_clip" });
    const improved = { id: "job_edit", kind: "edit", payload: { op: "fix", prompt: "smile", take: { sourceJobId: take.id, shotId: "sht_a", projectId: "prj_a" } }, result: { assetId: "ast_new" } };
    const other = { id: "job_sfx", kind: "edit", payload: { op: "sfx", prompt: "rain" } };
    const listed = await withImprovedTakes([improved, other, { id: take.id, kind: "video", payload: take.payload }], (id) => s.jobQueue.get(id));
    expect(listed.map((row) => [row.id, row.kind])).toEqual([["job_edit", "video"], [take.id, "video"]]);
    expect(listed[0]!.payload).toMatchObject({ shotId: "sht_a", projectId: "prj_a", quality: "draft", improvedFrom: { jobId: take.id, change: "smile" } });
    // The Planner keeps its voice lines and lip syncs in the same list.
    const planner = await withImprovedTakes([improved, other], (id) => s.jobQueue.get(id), { keepOtherEdits: true });
    expect(planner.map((row) => [row.id, row.kind])).toEqual([["job_edit", "video"], ["job_sfx", "edit"]]);
  });
});

describe("improve a prompt", () => {
  it("a Planner shot's Improve knows its people, product and place, starts from its picture, and keeps its labelled lines", async () => {
    const { deps } = await setup();
    const job = await enqueuePromptImprove({ ...deps, ownerId: "local", projectId: "prj_a", groupId: "group_create", prompt: "Maya holds up the phone Ends with: She smiles.", modelId: null, media: "video", shotId: "sht_a" });
    const improve = (job.payload as PlanPayload).improve!;
    expect(improve).toMatchObject({ imageToVideo: true, planner: true });
    expect(improve.castNames).toEqual(expect.arrayContaining(["Maya", "the light blue smartphone"]));
    expect(improve.context).toContain("Keep the light blue smartphone exactly as it is");
  });
  it("a Create picture prompt is improved as a picture", async () => {
    const { deps } = await setup();
    const job = await enqueuePromptImprove({ ...deps, ownerId: "local", projectId: "prj_a", groupId: "group_create", prompt: "Maya in a park", modelId: null, media: "image" });
    expect((job.payload as PlanPayload).improve).toMatchObject({ media: "image" });
    expect((job.payload as PlanPayload).improve!.planner).toBeUndefined();
    // The project's place is the plan's: a prompt made in Create is not improved toward it; the plan's own shot is.
    expect((job.payload as PlanPayload).improve!.context).not.toContain("sunny kitchen");
    const shot = await enqueuePromptImprove({ ...deps, ownerId: "local", projectId: "prj_a", groupId: "group_create", prompt: "Maya holds up the phone Ends with: She smiles.", modelId: null, media: "video", shotId: "sht_a" });
    expect((shot.payload as PlanPayload).improve!.context).toContain("sunny kitchen");
  });
});

describe("versions of a shot", () => {
  it("any finished clip version of the shot can be used, and nothing else", async () => {
    const { s, finished } = await setup();
    const first = await finished("video", { prompt: "Maya", projectId: "prj_a", shotId: "sht_a" }, { assetId: "ast_clip", generationId: "gen_one" });
    const { useShotClip } = await import("./shot-pictures.js");
    const shot = await useShotClip({ ownerId: "local", shotId: "sht_a", jobId: first.id, queue: s.jobQueue, repository: s.repository });
    expect(shot.latestGenerationId).toBe("gen_one");
    const other = await finished("video", { prompt: "Other", projectId: "prj_a", shotId: "sht_other" }, { assetId: "ast_clip", generationId: "gen_two" });
    await expect(useShotClip({ ownerId: "local", shotId: "sht_a", jobId: other.id, queue: s.jobQueue, repository: s.repository })).rejects.toThrow("That version was not found.");
  });
});

// Every Improve a deployment shows starts in it. The online service hides the Planner, and its queue refuses the Planner's own
// work by what it is for; Create's Improve and a take's Improve are not the Planner's and must start there as in the free app.
describe("Improve in both deployments", () => {
  for (const deployment of [LOCAL, ONLINE]) {
    const name = deployment === LOCAL ? "the free app" : "the online service";
    it(`starts Create's Improve and a take's Improve in ${name}`, async () => {
      const { s, finished, deps } = await setup(deployment);
      try {
        const clip = await enqueuePromptImprove({ ...deps, ownerId: "local", projectId: "prj_a", groupId: "group_create", prompt: "Maya holds up the phone", modelId: "kwaivgi/kling-v4.0", media: "video" });
        expect([clip.kind, (clip.payload as PlanPayload).mode]).toEqual(["plan", "improve"]);
        const still = await enqueuePromptImprove({ ...deps, ownerId: "local", projectId: "prj_a", groupId: "group_create", prompt: "A phone on a desk", modelId: null, media: "image" });
        expect((still.payload as PlanPayload).improve?.media).toBe("image");
        const picture = await finished("image", { prompt: "Maya holds up the phone", projectId: "prj_a", aspectRatio: "9:16", references: [] }, { assetIds: ["ast_pic"] });
        expect((await enqueueImproveTake({ ...deps, ownerId: "local", groupId: "group_create", jobId: picture.id, change: "make her smile" })).kind).toBe("image");
        const take = await finished("video", { prompt: "Maya holds up the phone", projectId: "prj_a", aspectRatio: "9:16", references: [] }, { assetId: "ast_clip" });
        expect((await enqueueImproveTake({ ...deps, ownerId: "local", groupId: "group_create", jobId: take.id, change: "warmer light" })).kind).toBe("edit");
      } finally { s.db.close(); }
    });
    it(`${deployment === LOCAL ? "runs" : "refuses"} the Planner's own work in ${name}`, async () => {
      const { s, deps } = await setup(deployment);
      try {
        const shotImprove = enqueuePromptImprove({ ...deps, ownerId: "local", projectId: "prj_a", groupId: "group_planner", prompt: "Maya holds up the phone Ends with: She smiles.", modelId: null, media: "video", shotId: "sht_a" });
        const plan = enqueuePlanJob({ ownerId: "local", body: { short: "A paper boat crosses a rainy city.", groupId: "group_planner", projectId: "prj_a", replace: true }, ...deps });
        if (deployment === LOCAL) {
          expect((await shotImprove).kind).toBe("plan");
          expect((await plan).kind).toBe("plan");
        } else {
          await expect(shotImprove).rejects.toMatchObject({ code: "unsupported", message: "Planner is not part of this version of Riff." });
          await expect(plan).rejects.toMatchObject({ code: "unsupported", message: "Planner is not part of this version of Riff." });
        }
      } finally { s.db.close(); }
    });
  }
});
