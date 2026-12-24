import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { clipsQuote, emptyRecastPayload, ONLINE, picksForTier } from "@riff/core";
import { createEmptyPlannerProject } from "../jobs/plan-api.js";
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
    // Veo makes 4, 6 or 8 seconds, so a shot of 5 is made at 6 and the cut takes 5 of it.
    expect((await quote(clipsQuote(shots, shots, { kind: "hd", hasAudio: false }) as never)).map((line) => [line.label, line.microUsd])).toEqual([["HD", 1_200_000]]);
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
