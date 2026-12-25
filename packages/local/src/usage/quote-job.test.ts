import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { clipsQuote, emptyRecastPayload, ONLINE, picksForTier, SAFETY_REFUSED, type Shot } from "@riff/core";
import { FAKE_LAYOUT_SCENE_JSON } from "../../../core/src/provider/fake/scenarios.js";
import { nodeSha256 } from "../hash.js";
import { createEmptyPlannerProject, enqueueReshootShot } from "../jobs/plan-api.js";
import { addPlannerShot } from "../jobs/shot-authoring.js";
import { openLocal } from "../runtime.js";
import { quoteJob, type JobQuoteQuery } from "./quote-job.js";
import { writeRatesCache } from "./rates-cache.js";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function setup(deployment?: typeof ONLINE) {
  const dataDir = mkdtempSync(join(tmpdir(), "riff-quote-")); dirs.push(dataDir);
  mkdirSync(join(dataDir, "files")); mkdirSync(join(dataDir, "tmp")); writeFileSync(join(dataDir, "secret.key"), randomBytes(32));
  const s = openLocal({ dataDir, start: false, deployment });
  s.settings.set("modelRoles", picksForTier("medium"));
  s.secrets.set("fal", Buffer.from("fake-token")); s.secrets.set("replicate", Buffer.from("fake-token"));
  const quote = async (query: Partial<JobQuoteQuery> & { kind: string }) => (await quoteJob({ ownerId: "local", repository: s.repository, queue: s.jobQueue, settings: s.settings, secrets: s.secrets, getStorage: s.getStorage, dataDir }, { durationSec: 4, shots: 1, count: 1, packs: 1, motionGuide: "fast", upscale: false, missing: false, ...query })).lines;
  return { s, dataDir, quote };
}

describe("a price before a job runs", () => {
  it("is asked of a recast at the size its draft is made at, on a model that lists no price for a smaller one", async () => {
    const { s, dataDir, quote } = setup();
    writeRatesCache(dataDir, { "minimax/h3-max/recast": { model: "minimax/h3-max/recast", unit: "second", microUsd: 170_000, tariffs: { usd_per_second_768p: "0.085", usd_per_second_1080p: "0.17", min_billed_seconds: "5", usd_per_input_second: "0.1485" } } });
    s.settings.set("recast", { videoModel: "fal-one-step" });
    // Six seconds made at the size asked for, and the six seconds of the clip that is sent.
    const draft = await quote({ kind: "recast", durationSec: 6, hasReferences: true });
    expect(draft.find((line) => line.label === "Draft")).toMatchObject({ microUsd: 510_000 + 891_000 });
    expect((await quote({ kind: "recast-hd", durationSec: 6 })).find((line) => line.label === "HD")).toMatchObject({ microUsd: 1_020_000 + 891_000 });
    // Nothing is left unsaid, since the clip goes whole, once. A model that lists no price for what it is sent still says so.
    expect(draft.filter((line) => !line.model)).toEqual([]);
    writeRatesCache(dataDir, { "minimax/h3-max/recast": { model: "minimax/h3-max/recast", unit: "second", microUsd: 85_000, tariffs: { usd_per_second: "0.085" } } });
    expect((await quote({ kind: "recast", durationSec: 6, hasReferences: true })).filter((line) => !line.model).map((line) => line.label)).toEqual([expect.stringMatching(/clip sent with this may be billed/)]);
    s.db.close();
  });

  it("is asked of the HD of a finished recast at its HD size, not at the size of the draft it is made from", async () => {
    const { s, dataDir, quote } = setup();
    writeRatesCache(dataDir, { "minimax/h3-max/recast": { model: "minimax/h3-max/recast", unit: "second", microUsd: 170_000, tariffs: { usd_per_second_768p: "0.085", usd_per_second_1080p: "0.17", min_billed_seconds: "5", usd_per_input_second: "0.1485" } } });
    s.settings.set("recast", { videoModel: "fal-one-step" });
    const draft = await s.jobQueue.enqueue({ ownerId: "local", kind: "recast", payload: { ...emptyRecastPayload(), quality: "draft", durationSec: 6, resolution: "768p", faceModel: { provider: "fal", id: "minimax/h3-max/recast", version: null } } });
    expect((await quote({ kind: "recast-hd", jobId: draft.id, durationSec: 6 })).find((line) => line.label === "HD")).toMatchObject({ microUsd: 1_020_000 + 891_000 });
    s.db.close();
  });

  it("is asked of HD as it will be made: again, again and enlarged, or the draft only enlarged", async () => {
    const { s, dataDir, quote } = setup(), roles = (videoFinal: string) => s.settings.set("modelRoles", { ...picksForTier("medium"), videoFinal, upscale: "replicate:topazlabs/video-upscale" });
    s.settings.set("autoTagNewItems", false);
    writeRatesCache(dataDir, { "topazlabs/video-upscale": { model: "topazlabs/video-upscale", unit: "second", microUsd: 149_400, tariffs: { usd_per_second_720p: "0.0106", usd_per_second_1080p: "0.0374", usd_per_second_4k: "0.1494" } } });
    const draft = async (id: string, height: number) => {
      await s.repository.saveAsset({ id: `ast_${id}`, ownerId: "local", kind: "video", source: "generated", storageKey: `assets/local/ast_${id}/original.mp4`, contentType: "video/mp4", bytes: 1, width: Math.round(height * 16 / 9), height, durationSec: 5, posterKey: null, createdAt: new Date().toISOString() });
      await s.jobQueue.enqueue({ ownerId: "local", kind: "video", payload: { prompt: "a boat", quality: "draft", durationSec: 5, aspectRatio: "16:9", references: [] } });
      const claimed = (await s.jobQueue.claim({ kinds: ["video"] }))!;
      return (await s.jobQueue.complete(claimed.id, claimed.claimToken, { assetId: `ast_${id}` } as never)).id;
    };
    const small = await draft("small", 480), large = await draft("large", 720), hd = async (jobId: string, more = {}) => (await quote({ kind: "hd", jobId, durationSec: 5, ...more })).map((line) => [line.label, line.label === "Upscale" ? line.microUsd : null]);
    // The screens ask with the enlarging step on or off; what will run decides, not how it was asked.
    for (const upscale of [true, false]) {
      roles("replicate:kwaivgi/kling-v3-omni-video");
      expect(await hd(small, { upscale })).toEqual([["HD", null]]);
      expect(await hd(large, { upscale })).toEqual([["Upscale", 187_000]]);
      expect(await hd(large, { upscale, hdMode: "rerender" })).toEqual([["HD", null]]);
      roles("fal:fal-ai/kling-video/o3/standard/reference-to-video");
      expect(await hd(small, { upscale })).toEqual([["HD", null], ["Upscale", 187_000]]);
    }
    s.db.close();
  });

  it("is asked of a film's HD at a length its model makes, as the shot is made", async () => {
    const { s, dataDir, quote } = setup(), project = await createEmptyPlannerProject({ ownerId: "local", repository: s.repository });
    s.settings.set("autoTagNewItems", false); s.settings.set("modelRoles", { ...picksForTier("medium"), videoPreview: "replicate:kwaivgi/kling-v3-omni-video", videoFinal: "replicate:google/veo-3.1" });
    writeRatesCache(dataDir, { "google/veo-3.1": { model: "google/veo-3.1", unit: "second", microUsd: 200_000, tariffs: { usd_per_second: "0.20" } } });
    const shot = await addPlannerShot({ ownerId: "local", projectId: project.id, prompt: "A boat.", repository: s.repository }); await s.repository.updateShot(shot.id, { durationSec: 5, cut: "hard" });
    const shots = (await s.repository.listShots(project.id, { limit: 10 })).items;
    // Veo makes 4, 6 or 8 seconds, so a shot of 5 is made at 6.
    expect((await quote(clipsQuote(shots, shots, { kind: "hd", hasAudio: false }) as never)).map((line) => [line.label, line.microUsd])).toEqual([["HD", 1_200_000]]);
    s.db.close();
  });

  /** A film of these shots. Nobody is in it, so only its models decide where a shot goes. */
  async function film(s: ReturnType<typeof openLocal>, rows: Array<Partial<Shot>>) {
    const project = await createEmptyPlannerProject({ ownerId: "local", repository: s.repository });
    for (const [i, row] of rows.entries()) { const shot = await addPlannerShot({ ownerId: "local", projectId: project.id, atIndex: i, prompt: "A boat.", repository: s.repository }); await s.repository.updateShot(shot.id, { cut: "hard", durationSec: 5, ...row }); }
    const shots = (await s.repository.listShots(project.id, { limit: 50 })).items;
    return { project, shots, clips: clipsQuote(shots, shots, { hasAudio: false }) as Partial<JobQuoteQuery> & { kind: string } };
  }
  const start = { startFrom: "image", startImageAssetId: "ast_start" } as const, OMNI = "replicate:kwaivgi/kling-v3-omni-video", O3 = "fal:fal-ai/kling-video/o3/standard/reference-to-video", H3 = "fal:minimax/h3-max/reference-to-video", id = (model: string) => model.slice(model.indexOf(":") + 1);
  const pick = (model: string) => ({ model: { provider: model.split(":")[0], id: id(model) } }) as never;
  const models = (quotes: Array<{ label: string; model: string }>) => quotes.filter((line) => line.label.startsWith("Draft")).map((line) => line.model);
  const picture = (s: ReturnType<typeof openLocal>) => s.repository.saveAsset({ id: "ast_start", ownerId: "local", kind: "image", source: "generated", storageKey: "assets/local/ast_start/original.png", contentType: "image/png", bytes: 1, width: 1280, height: 720, durationSec: null, posterKey: null, createdAt: "2027-01-01T10:00:00.000Z" });

  it("is asked of a shot that carries on from another on the model that one was given", async () => {
    const { s, quote } = setup(); await picture(s); s.settings.set("modelRoles", { ...picksForTier("medium"), videoPreview: O3 });
    const { shots } = await film(s, [{ ...start, spec: pick(OMNI) }, { cut: "continue" }, { ...start }]), of = async (n: number[], more = {}) => models(await quote({ ...clipsQuote(n.map((i) => shots[i]!), shots, { hasAudio: false }), ...more } as never));
    // One look along a run: the second is made on the model picked for the first. Made later, by itself, it is on the film's own.
    expect(await of([0, 1])).toEqual([id(OMNI)]); expect(await of([1])).toEqual([id(O3)]); expect(await of([2])).toEqual([id(O3)]);
    // Priced apart from the first, as one of the same run, it is still made on that one's model.
    expect(await of([1], { madeWith: [shots[0]!.id, shots[1]!.id] })).toEqual([id(OMNI)]);
    // Where Riff picks each shot's model, the run keeps the first one's too.
    s.settings.set("routingMode", "auto");
    expect(await of([2])).toEqual([id(H3)]); expect(await of([0, 1])).toEqual([id(OMNI)]);
    s.db.close();
  });

  it("is asked of a shot with no picture yet as it would be made now, where that is what is asked", async () => {
    const { s, quote } = setup(); s.settings.set("routingMode", "auto"); s.settings.set("modelRoles", { ...picksForTier("medium"), videoPreview: O3 });
    const { clips, shots } = await film(s, [{}, { cut: "continue" }]), said = async () => (await s.repository.listShots(shots[0]!.projectId, { limit: 5 })).items.map((shot) => shot.spec?.route?.model);
    // Read ahead, each clip starts from its picture. Sent now, the first is made from words, which no route picks a model for,
    // and the one that carries on from it is made on the same.
    expect(models(await quote(clips))).toEqual([id(H3)]);
    expect(models(await quote({ ...clips, asItIs: true }))).toEqual([id(O3)]);
    // The shots go on saying where they go once they are pictured.
    expect(await said()).toEqual([H3, H3]);
    s.db.close();
  });

  it("is asked of a shot whose model refused its faces on the model it goes to instead", async () => {
    const { s, quote } = setup(); await picture(s); s.settings.set("modelRoles", { ...picksForTier("medium"), videoPreview: O3 });
    const { clips, shots } = await film(s, [start]), before = models(await quote(clips));
    await s.jobQueue.enqueue({ ownerId: "local", kind: "video", payload: { shotId: shots[0]!.id, model: id(O3) } }); const job = (await s.jobQueue.claim({ kinds: ["video"] }))!;
    await s.jobQueue.fail(job.id, job.claimToken, { code: "likeness_rejected", message: "Refused.", hint: "" }, { retry: false });
    const after = models(await quote(clips)), made = await enqueueReshootShot({ ownerId: "local", groupId: "again", shotId: shots[0]!.id, queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, storage: s.getStorage(), dataDir: s.dataDir, gates: s.gates, hash: nodeSha256 });
    expect(before).toEqual([id(O3)]); expect(after).not.toEqual(before);
    expect(after[0]!.split(":")[0]).toBe(made.payload.faceModel?.id ?? made.payload.model);
    // Where Riff picks each shot's model, one that was refused goes by Settings.
    s.settings.set("routingMode", "auto"); s.settings.set("modelRoles", { ...picksForTier("medium"), videoPreview: OMNI });
    expect(models(await quote(clips))).toEqual([id(OMNI)]);
    s.db.close();
  });

  it("stays on the model the person chose after it refused the shot, as the reshoot does, however it refused", async () => {
    const K45 = "replicate:kwaivgi/kling-v4.5-preview", own = { provider: "replicate" as const, id: "kwaivgi/kling-v4.5-preview" };
    for (const chosen of ["film", "shot"] as const) for (const message of [SAFETY_REFUSED, "This model rejected a real-looking face."]) for (const routing of ["manual", "auto"] as const) {
      const { s, quote } = setup(); await picture(s); s.settings.set("modelRoles", { ...picksForTier("medium"), videoPreview: O3 }); s.settings.set("routingMode", routing);
      const { clips, shots } = await film(s, [{ ...start, ...(chosen === "shot" ? { spec: pick(K45) } : {}) }]), project = (await s.repository.getProject(shots[0]!.projectId))!;
      if (chosen === "film") await s.repository.saveProject({ ...project, world: { ...project.world, models: { clips: own } } });
      const again = () => enqueueReshootShot({ ownerId: "local", groupId: "again", shotId: shots[0]!.id, queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, storage: s.getStorage(), dataDir: s.dataDir, gates: s.gates, hash: nodeSha256 });
      // It refuses twice, and is asked a third time.
      for (let turn = 0; turn < 3; turn += 1) {
        const made = await again(), what = `${chosen} ${routing} ${turn} ${message}`;
        expect(made.payload.faceModel?.id ?? made.payload.model, what).toContain(own.id); expect(made.payload.rejectedFaceModels ?? [], what).toEqual([]);
        expect(models(await quote(clips)), what).toEqual([id(K45)]);
        const job = (await s.jobQueue.claim({ kinds: ["video"] }))!;
        await s.jobQueue.fail(job.id, job.claimToken, { code: "likeness_rejected", message, hint: "" }, { retry: false });
      }
      s.db.close();
    }
  }, 60_000);

  it("is asked of a shot made from a layout with what its model charges for one", async () => {
    const { s, quote } = setup(), scene = (durationSec: number, cuts: number[]) => ({ blocking: "model", setting: "pier", scene: { ...JSON.parse(FAKE_LAYOUT_SCENE_JSON), durationSec, cuts } }) as never;
    const { clips } = await film(s, [{ durationSec: 6, spec: scene(6, [2, 4]) }]), lines = await quote(clips);
    // Its three shots are billed as five seconds each at least, with a fee for the request and one for the picture it is given.
    expect(lines.find((line) => line.label === "Draft")).toMatchObject({ units: 15, microUsd: 750_000 });
    expect(lines.filter((line) => !line.later && /fee|picture/.test(line.label)).reduce((sum, line) => sum + (line.microUsd ?? 0), 0)).toBe(600_000);
    s.db.close();
  });

  it("counts the looks at who is in a recast made in one step, one at least", async () => {
    const { s, quote } = setup(); s.settings.set("recast", { videoModel: "fal-one-step" });
    const looks = async (more = {}) => (await quote({ kind: "recast", durationSec: 6, hasReferences: true, ...more })).find((line) => line.label === "Replacement checks")?.calls;
    expect(await looks()).toBe(1); expect(await looks({ looks: 4 })).toBe(4); expect(await looks({ hasReferences: false })).toBeUndefined();
    s.db.close();
  });

  it("counts the extra drafts of a shot once, on that shot", async () => {
    const { s, quote } = setup(), project = await createEmptyPlannerProject({ ownerId: "local", repository: s.repository }), ids: string[] = [];
    for (const [i, cut] of (["hard", "continue", "hard"] as const).entries()) { const shot = await addPlannerShot({ ownerId: "local", projectId: project.id, atIndex: i, prompt: "A boat.", repository: s.repository }); await s.repository.updateShot(shot.id, { cut, durationSec: 5 }); ids.push(shot.id); }
    s.settings.set("qa", { ...s.settings.getQa(), draftTakes: 2 });
    const shots = (await s.repository.listShots(project.id, { limit: 10 })).items, lines = await quote(clipsQuote(shots, shots, { hasAudio: false }) as never);
    const calls = (label: string) => lines.filter((line) => line.label.startsWith(label)).reduce((sum, line) => sum + (line.calls ?? 0), 0);
    // The first shot gets one draft, since the second carries on from it.
    expect(calls("Draft")).toBe(3); expect(calls("Extra takes")).toBe(2);
    // Asked for by themselves, only the end of a run that carries on is made more than once.
    const extras = async (...n: number[]) => (await quote(clipsQuote(n.map((i) => shots[i]!), shots, { hasAudio: false }) as never)).filter((line) => line.label.startsWith("Extra takes")).reduce((sum, line) => sum + (line.calls ?? 0), 0);
    expect(await extras(2)).toBe(0); expect(await extras(0, 1)).toBe(1);
    s.db.close();
  });

  it("is asked of a picture made again on the model its take was made on, as many as it made", async () => {
    const { s, quote } = setup();
    const take = await s.jobQueue.enqueue({ ownerId: "local", kind: "image", payload: { prompt: "a boat", n: 2, resolution: "2K", modelOverride: { provider: "replicate", id: "bytedance/seedream-5-pro" }, references: [] } });
    const theirs = await s.jobQueue.enqueue({ ownerId: "u2", kind: "image", payload: take.payload });
    expect((await quote({ kind: "image", jobId: take.id }))[0]).toMatchObject({ model: "bytedance/seedream-5-pro", microUsd: 90_000 });
    // Someone else's take says nothing here: the picture is priced as any other.
    expect((await quote({ kind: "image", jobId: theirs.id }))[0]).toMatchObject({ model: "bytedance/seedream-4.5", microUsd: 40_000 });
    s.db.close();
  });

  it("finds the listed price of a model that is picked with its version, or with which model reads", async () => {
    const { s, dataDir, quote } = setup(), one = (model: string, microUsd: number) => ({ [model]: { model, unit: "run" as const, microUsd } });
    writeRatesCache(dataDir, { ...one("fal-ai/any-llm/vision", 10_000), ...one("lucataco/qwen3-vl-8b-instruct", 5_800) });
    for (const [reads, price] of [["fal:fal-ai/any-llm/vision:google/gemini-2.5-flash", 10_000], [`replicate:lucataco/qwen3-vl-8b-instruct:${"a1".repeat(32)}`, 5_800]] as const) {
      s.settings.set("modelRoles", { ...picksForTier("medium"), describe: reads, qaVision: reads });
      const lines = Object.fromEntries((await quote({ kind: "image", count: 3, pictureCheck: true })).map((line) => [line.label, line.microUsd]));
      // A film's three pictures are three jobs, so each is looked at and each gets its tags.
      expect(lines, reads).toMatchObject({ "Checking the pictures": price * 3, Tags: price * 3 });
      expect((await quote({ kind: "image", count: 3 })).find((line) => line.label === "Tags")).toMatchObject({ microUsd: price });
    }
    s.db.close();
  });

  it("is asked of a background on the model a service takes it out with", async () => {
    const { s, dataDir, quote } = setup(ONLINE);
    writeRatesCache(dataDir, { "bria/rmbg-3": { model: "bria/rmbg-3", unit: "image", microUsd: 18_000, tariffs: { usd_per_image: "0.018" } } });
    s.settings.set("modelRoster", { roles: {}, cutout: { image: "fal:bria/rmbg-3" } });
    expect((await quote({ kind: "cutout" }))[0]).toMatchObject({ model: "bria/rmbg-3", microUsd: 18_000 });
    s.db.close();
  });
});
