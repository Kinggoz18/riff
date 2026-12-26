import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LOCAL, ONLINE, picksForTier, type Deployment, type EditPayload, type ImagePayload, type PlanPayload, shotPromptRoom } from "@riff/core";
import { openLocal } from "../runtime.js";
import { nodeSha256 } from "../hash.js";
import { enqueueImproveTake, enqueuePromptImprove, withImprovedTakes } from "./improve-api.js";
import { enqueuePlanJob } from "./plan-api.js";
import { enqueueImageJob } from "./image-api.js";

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

describe("an improved picture keeps its own shape", () => {
  const SHAPES = { portrait: [1080, 1920, "9:16"], square: [1024, 1024, "1:1"], odd: [1600, 1000, "16:9"] } as const;
  async function upload(s: Awaited<ReturnType<typeof setup>>["s"], id: string, width: number | null, height: number | null) {
    await s.repository.saveAsset({ id, ownerId: "local", kind: "image", source: "upload", storageKey: `assets/local/${id}/original`, contentType: "image/png", bytes: 1, width, height, durationSec: null, posterKey: null, createdAt: NOW });
  }

  it("an upload with no recorded aspect keeps its width and height, whatever shape it is, from Editor and Create; a Board shot keeps its film's", async () => {
    const { s, finished, deps } = await setup();
    // Takes are made first: a finished take is the oldest queued picture job when it is claimed.
    const takes: Record<string, string> = {};
    for (const name of Object.keys(SHAPES)) {
      const [width, height] = SHAPES[name as keyof typeof SHAPES];
      await upload(s, `ast_${name}`, width, height);
      // A Create take whose job recorded another shape.
      takes[name] = (await finished("image", { prompt: "a kitchen", aspectRatio: "16:9", references: [] }, { assetIds: [`ast_${name}`] })).id;
    }
    for (const [name, [width, height, nearest]] of Object.entries(SHAPES)) {
      // Editor and Assets: a picture with no take behind it.
      const loose = (await enqueueImproveTake({ ...deps, ownerId: "local", groupId: "group_editor", jobId: "", assetId: `ast_${name}`, change: "warmer light" })).payload as ImagePayload;
      expect(loose.keepShape, name).toEqual({ assetId: `ast_${name}`, width, height });
      expect(loose.aspectRatio, name).toBe(nearest);
      // Create: the picture's own shape is kept, not the one recorded with its take.
      const created = (await enqueueImproveTake({ ...deps, ownerId: "local", groupId: "group_create", jobId: takes[name]!, change: "warmer light" })).payload as ImagePayload;
      expect(created.keepShape, name).toEqual({ assetId: `ast_${name}`, width, height });
      // A Board shot's picture starts a clip of its film: it keeps the film's shape (the 9:16 the project was made at).
      const shot = (await enqueueImproveTake({ ...deps, ownerId: "local", groupId: "group_board", jobId: "", assetId: `ast_${name}`, shotId: "sht_a", change: "warmer light" })).payload as ImagePayload;
      expect(shot.keepShape, name).toBeUndefined();
      expect(shot.aspectRatio, name).toBe("9:16");
      expect(shot.shotId).toBe("sht_a");
    }
  });

  it("a picture whose size was never recorded is measured when it is sent", async () => {
    const { s, deps } = await setup();
    await upload(s, "ast_unknown", null, null);
    const payload = (await enqueueImproveTake({ ...deps, ownerId: "local", groupId: "group_editor", jobId: "", assetId: "ast_unknown", change: "warmer light" })).payload as ImagePayload;
    expect(payload.keepShape).toEqual({ assetId: "ast_unknown", width: null, height: null });
  });

  it("a shape the person picks wins, and a shape that is not offered is refused", async () => {
    const { s, deps } = await setup();
    await upload(s, "ast_portrait", 1080, 1920);
    const payload = (await enqueueImproveTake({ ...deps, ownerId: "local", groupId: "group_editor", jobId: "", assetId: "ast_portrait", change: "warmer light", aspectRatio: "16:9" })).payload as ImagePayload;
    expect(payload.keepShape).toBeUndefined();
    expect(payload.aspectRatio).toBe("16:9");
    await expect(enqueueImproveTake({ ...deps, ownerId: "local", groupId: "group_editor", jobId: "", assetId: "ast_portrait", change: "x", aspectRatio: "7:3" })).rejects.toThrow("That shape is not offered.");
  });

  it("the size asked is the size kept: the shape changes nothing about the size", async () => {
    const { s, deps } = await setup();
    await upload(s, "ast_portrait", 1080, 1920);
    const payload = (await enqueueImproveTake({ ...deps, ownerId: "local", groupId: "group_editor", jobId: "", assetId: "ast_portrait", change: "warmer light", resolution: "4K" })).payload as ImagePayload;
    expect(payload.resolution).toBe("4K");
    expect(payload.keepShape?.width).toBe(1080);
  });

  it("a reshoot of an improved picture changes the same picture again, in its own shape", async () => {
    const { s, deps } = await setup();
    await upload(s, "ast_portrait", 1080, 1920);
    const job = await enqueueImproveTake({ ...deps, ownerId: "local", groupId: "group_editor", jobId: "", assetId: "ast_portrait", change: "warmer light" });
    const improved = job.payload as ImagePayload;
    const claimed = (await s.jobQueue.claim({ kinds: ["image"] }))!;
    expect(claimed.id).toBe(job.id);
    await s.jobQueue.complete(claimed.id, claimed.claimToken, { assetIds: ["ast_pic"] });
    const done = job;
    // As Create's Reshoot sends it: the take's words, use and recorded shape, with no picture attached.
    const again = (await enqueueImageJob({ ...deps, ownerId: "local", body: { retry: true, reshoot: done.id, groupId: "group_editor", output: "still", mode: "text", useAs: "edit", aspectRatio: improved.aspectRatio, prompt: improved.prompt, references: [] } as never })).payload as ImagePayload;
    expect(again.editSource?.assetId).toBe("ast_portrait");
    expect(again.keepShape).toEqual({ assetId: "ast_portrait", width: 1080, height: 1920 });
    // Another shape picked for the reshoot wins.
    const square = (await enqueueImageJob({ ...deps, ownerId: "local", body: { retry: true, reshoot: done.id, groupId: "group_editor", output: "still", mode: "text", useAs: "edit", aspectRatio: "1:1", prompt: improved.prompt, references: [] } as never })).payload as ImagePayload;
    expect(square.keepShape).toBeUndefined();
    expect(square.aspectRatio).toBe("1:1");
  });

  it("a Create edit with no shape picked keeps the first attached picture's shape; a picked shape wins", async () => {
    const { s, deps } = await setup();
    await upload(s, "ast_portrait", 1080, 1920);
    const body = { groupId: "group_create", output: "still", mode: "text", useAs: "edit", prompt: "make the sky orange", references: [{ source: { type: "asset", id: "ast_portrait" }, role: "object", strength: 1 }] };
    const kept = (await enqueueImageJob({ ...deps, ownerId: "local", body: body as never })).payload as ImagePayload;
    expect(kept.keepShape).toEqual({ assetId: "ast_portrait", width: 1080, height: 1920 });
    expect(kept.aspectRatio).toBe("9:16");
    const picked = (await enqueueImageJob({ ...deps, ownerId: "local", body: { ...body, aspectRatio: "16:9" } as never })).payload as ImagePayload;
    expect(picked.keepShape).toBeUndefined();
    expect(picked.aspectRatio).toBe("16:9");
    // A new picture (not an edit) with no shape is made at the default shape, as before.
    const fresh = (await enqueueImageJob({ ...deps, ownerId: "local", body: { ...body, useAs: "keyframe" } as never })).payload as ImagePayload;
    expect(fresh.keepShape).toBeUndefined();
    expect(fresh.aspectRatio).toBe("16:9");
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
  it("a Planner shot is improved by its film's kind and style and by what the shot already says, as it stands now", async () => {
    const { s, deps } = await setup();
    const ask = async (prompt = "Maya holds up the phone Ends with: She smiles.") => enqueuePromptImprove({ ...deps, ownerId: "local", projectId: "prj_a", groupId: "group_create", prompt, modelId: null, media: "video", shotId: "sht_a" });
    const first = await ask();
    const told = (first.payload as PlanPayload).improve!.shot!;
    expect(told.id).toBe("sht_a");
    expect(told.film.join(" ")).toContain("Format: UGC ad. Vertical handheld footage");
    expect(told.facts).toEqual(expect.arrayContaining(["Camera: still.", "Last frame: She smiles."]));
    expect(told.facts.join(" ")).toMatch(/Length: 4 seconds, time for \d actions?\./);
    // The same shot asked again is the same job; a longer one is told it holds more, so it is a new one.
    expect((await ask()).id).toBe(first.id);
    await s.repository.updateShot("sht_a", { durationSec: 8 });
    const longer = await ask();
    expect(longer.id).not.toBe(first.id);
    expect((longer.payload as PlanPayload).improve!.shot!.facts.join(" ")).toContain("Length: 8 seconds");
    // A drawn film's shot is told how its style is staged; the ad's hand-held kit is not.
    const project = (await s.repository.getProject("prj_a"))!;
    await s.repository.saveProject({ ...project, world: { ...project.world, memory: { ...project.world.memory!, look: { ...project.world.memory!.look, stylePackId: "clay" } } } });
    const clay = (await ask("Maya waves the phone Ends with: She smiles.")).payload as PlanPayload;
    expect(clay.improve!.shot!.film.join(" ")).toMatch(/clay/i);
    expect(clay.improve!.shot!.film.join(" ")).not.toContain("handheld footage");
    // Create has no storyboard: its prompt is improved as it was.
    const create = (await enqueuePromptImprove({ ...deps, ownerId: "local", projectId: "prj_a", groupId: "group_create", prompt: "Maya in a park", modelId: null, media: "video" })).payload as PlanPayload;
    expect(create.improve!.shot).toBeUndefined();
  });
  it("a Planner shot is given the room of the model it goes to, whatever model is in Settings", async () => {
    const { s, deps } = await setup();
    const O3 = "fal-ai/kling-video/o3/standard/reference-to-video";
    const room = async (route: object | null, prompt: string) => {
      if (route) await s.repository.updateShot("sht_a", { specPart: { route } } as never);
      return ((await enqueuePromptImprove({ ...deps, ownerId: "local", projectId: "prj_a", groupId: "group_create", prompt, modelId: null, media: "video", shotId: "sht_a" })).payload as PlanPayload).improve!.maxChars;
    };
    const standing = await room(null, "Maya holds up the phone.");
    expect(await room({ model: `fal:${O3}`, name: "Kling O3 Standard", madeSec: 4 }, "Maya lifts the phone.")).toBe(shotPromptRoom(2_500, O3));
    expect(shotPromptRoom(2_500, O3)).not.toBe(standing);
    // One no model can make is written for the model in Settings, which is what it will be tried on.
    expect(await room({ model: "", name: "", madeSec: 4, problem: true }, "Maya turns the phone.")).toBe(standing);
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

// Every Improve a deployment shows starts in it. A service that leaves the Planner out refuses the Planner's own work at its
// queue, by what it is for; Create's Improve and a take's Improve are not the Planner's and must start there as in the free app.
const WITHOUT_PLANNER: Deployment = { ...ONLINE, tools: { ...ONLINE.tools, planner: "hidden" } };
describe("Improve in every deployment", () => {
  for (const [name, deployment] of [["the free app", LOCAL], ["the online service", ONLINE], ["a service without the Planner", WITHOUT_PLANNER]] as const) {
    const planner = deployment.tools.planner === "on";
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
    it(`${planner ? "runs" : "refuses"} the Planner's own work in ${name}`, async () => {
      const { s, deps } = await setup(deployment);
      try {
        const shotImprove = enqueuePromptImprove({ ...deps, ownerId: "local", projectId: "prj_a", groupId: "group_planner", prompt: "Maya holds up the phone Ends with: She smiles.", modelId: null, media: "video", shotId: "sht_a" });
        const plan = enqueuePlanJob({ ownerId: "local", body: { short: "A paper boat crosses a rainy city.", groupId: "group_planner", projectId: "prj_a", replace: true }, ...deps });
        if (planner) {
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
