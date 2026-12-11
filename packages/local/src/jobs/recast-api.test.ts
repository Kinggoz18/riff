import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { emptyRecastPayload, isRiffError, RECAST_CHECK_VERSION, RECAST_TRIM_IN_EDITOR_HINT } from "@riff/core";
import { nodeSha256 } from "../hash.js";
import { openLocal } from "../runtime.js";
import { enqueueRecastJob } from "./recast-api.js";
import { enqueueQaJob } from "./qa-api.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("recast enqueue", () => {
  it("a prompt edit queues a new draft", async () => {
    const dir = mkdtempSync(join(tmpdir(), "riff-recast-api-"));
    dirs.push(dir);
    mkdirSync(join(dir, "files"), { recursive: true });
    writeFileSync(join(dir, "secret.key"), randomBytes(32));
    const s = openLocal({ dataDir: dir, start: false });
    const refs = [{ source: { type: "reference" as const, id: "ref_1" }, role: "identity" as const, strength: 1 }];
    const a = await enqueueRecastJob({
      ownerId: "local",
      body: { sourceAssetId: "ast_1", references: refs, prompt: "first look" },
      queue: s.jobQueue,
      hash: nodeSha256,
    });
    const b = await enqueueRecastJob({
      ownerId: "local",
      body: { sourceAssetId: "ast_1", references: refs, prompt: "edited look" },
      queue: s.jobQueue,
      hash: nodeSha256,
    });
    expect(a.id).not.toBe(b.id);
    s.db.close();
  });

  it("unknown, mismatched, and source-changed hashes reject before any paid call", async () => {
    const dir = mkdtempSync(join(tmpdir(), "riff-recast-hd-"));
    dirs.push(dir);
    mkdirSync(join(dir, "files"), { recursive: true });
    writeFileSync(join(dir, "secret.key"), randomBytes(32));
    const s = openLocal({ dataDir: dir, start: false });
    const refs = [{ source: { type: "reference" as const, id: "ref_1" }, role: "identity" as const, strength: 1 }];
    const draft = await enqueueRecastJob({
      ownerId: "local",
      body: { sourceAssetId: "ast_1", references: refs, prompt: "cast" },
      queue: s.jobQueue,
      hash: nodeSha256,
    });
    const claimed = await s.jobQueue.claim({ kinds: ["recast"] });
    const hash = "ab".repeat(32);
    await s.jobQueue.complete(draft.id, claimed!.claimToken, {
      draftSha256: hash,
      finalSha256: null,
      preparedSha256: null,
      originalAudioSha256: null,
      vocalsSha256: null,
      generationId: null,
      assetId: null,
      resolution: "480p",
      needsYou: false,
      failFrame: null,
      fixes: [],
      prompt: "Keep the motion. Rebuild the cast. skipper",
    });
    const before = await s.usage.list("local", {});
    await expect(
      enqueueRecastJob({
        ownerId: "local",
        body: { sourceAssetId: "ast_1", references: refs, quality: "final", draftSha256: "0".repeat(64) },
        queue: s.jobQueue,
        hash: nodeSha256,
        gates: s.gates,
      }),
    ).rejects.toSatisfy((e) => isRiffError(e, "invalid_input"));
    await expect(
      enqueueRecastJob({
        ownerId: "local",
        body: { sourceAssetId: "ast_1", references: refs, quality: "final", draftSha256: "cd".repeat(32) },
        queue: s.jobQueue,
        hash: nodeSha256,
        gates: s.gates,
      }),
    ).rejects.toSatisfy((e) => isRiffError(e, "invalid_input"));
    await expect(
      enqueueRecastJob({
        ownerId: "local",
        body: { sourceAssetId: "ast_other", references: refs, quality: "final", draftSha256: hash },
        queue: s.jobQueue,
        hash: nodeSha256,
        gates: s.gates,
      }),
    ).rejects.toSatisfy((e) => isRiffError(e, "invalid_input"));
    const hd = await enqueueRecastJob({
      ownerId: "local",
      body: {
        sourceAssetId: "ast_1",
        references: [{ source: { type: "reference" as const, id: "ref_later" }, role: "identity" as const, strength: 1 }],
        prompt: "changed",
        quality: "final",
        draftSha256: hash,
      },
      queue: s.jobQueue,
      hash: nodeSha256,
      gates: s.gates,
    });
    expect(hd.payload.prompt).toBe("Keep the motion. Rebuild the cast. skipper");
    expect(hd.payload.sourceAssetId).toBe("ast_1");
    expect(hd.payload.references).toEqual(refs);
    expect(await s.gates.valid(hd.id, "hd", hash)).toBe(true);
    const after = await s.usage.list("local", {});
    expect(after.items.length).toBe(before.items.length);
    s.db.close();
  });

  it.each(["failed", "held"] as const)("a %s draft Let it rip starts a new freeze", async state => {
    const dir = mkdtempSync(join(tmpdir(), "riff-recast-fresh-"));
    dirs.push(dir);
    mkdirSync(join(dir, "files"), { recursive: true });
    writeFileSync(join(dir, "secret.key"), randomBytes(32));
    const s = openLocal({ dataDir: dir, start: false });
    const refs = [{ source: { type: "reference" as const, id: "ref_1" }, role: "identity" as const, strength: 1 }];
    const body = { sourceAssetId: "ast_1", references: refs, prompt: "same look", audioExport: "full" as const };
    const first = await enqueueRecastJob({ ownerId: "local", body, queue: s.jobQueue, hash: nodeSha256 });
    const claimed = await s.jobQueue.claim({ kinds: ["recast"] });
    if (state === "held") await s.jobQueue.complete(claimed!.id, claimed!.claimToken, { needsYou: true, qualityHold: { kind: "appearance" } });
    else await s.jobQueue.fail(claimed!.id, claimed!.claimToken, { code: "invalid_input", message: "A still was applied to more than one subject.", hint: "Reshoot this piece." }, { retry: false });
    const second = await enqueueRecastJob({ ownerId: "local", body, queue: s.jobQueue, hash: nodeSha256 });
    expect(second.id).not.toBe(first.id);
    expect(second.status).toBe("queued");
    expect(second.payload.identityMap).toBeUndefined();
    expect(second.payload.piecePlan).toBeUndefined();
    expect(second.payload.pieceResumeFrom).toBeUndefined();
    s.db.close();
  });

  it("an explicit Reshoot of a held take redoes the saved piece", async () => {
    const dir = mkdtempSync(join(tmpdir(), "riff-recast-hold-redo-"));
    dirs.push(dir);
    mkdirSync(join(dir, "files"), { recursive: true });
    writeFileSync(join(dir, "secret.key"), randomBytes(32));
    const s = openLocal({ dataDir: dir, start: false });
    const refs = [{ source: { type: "reference" as const, id: "ref_1" }, role: "identity" as const, strength: 1 }];
    const first = await enqueueRecastJob({ ownerId: "local", body: { sourceAssetId: "ast_1", references: refs, prompt: "held" }, queue: s.jobQueue, hash: nodeSha256 });
    const claimed = await s.jobQueue.claim({ kinds: ["recast"] });
    const piecePlan = { version: 1, durationSec: 21, pieces: [{ index: 0, startSec: 0, endSec: 7, durationSec: 7, callSec: 7, overlapSec: 0, shotCut: false }] };
    await s.jobQueue.heartbeat(first.id, claimed!.claimToken, { checkpoint: { videoPieces: { hash: "x", map: { version: 1 }, plan: JSON.parse(JSON.stringify(piecePlan)), pieces: { "0": { sha: "abc", checked: true } } }, piecePlan } });
    await s.jobQueue.complete(first.id, claimed!.claimToken, {
      draftSha256: null,
      finalSha256: null,
      preparedSha256: null,
      originalAudioSha256: null,
      vocalsSha256: null,
      generationId: "gen_1",
      assetId: "ast_out",
      resolution: "480p",
      needsYou: true,
      failFrame: null,
      fixes: [],
      prompt: "held",
      qualityHold: { kind: "identity_mismatch", message: "A mapped person does not match their still.", hint: "Reshoot this piece.", pieceIndex: 0, durationSec: 7, checkerVersion: RECAST_CHECK_VERSION },
    });
    const redone = await enqueueRecastJob({ ownerId: "local", body: { sourceAssetId: "ast_1", references: refs, prompt: "held", reshoot: first.id }, queue: s.jobQueue, hash: nodeSha256, settings: s.settings, secrets: s.secrets, repository: s.repository, storage: s.getStorage(), dataDir: dir });
    expect(redone.id).not.toBe(first.id);
    expect(redone.payload.pieceResumeFrom).toBe(first.id);
    s.db.close();
  });

  it("a failing or unreadable appearance score blocks HD until Use this take", async () => {
    const dir = mkdtempSync(join(tmpdir(), "riff-recast-qa-hd-"));
    dirs.push(dir);
    mkdirSync(join(dir, "files"), { recursive: true });
    writeFileSync(join(dir, "secret.key"), randomBytes(32));
    const s = openLocal({ dataDir: dir, start: false });
    const refs = [{ source: { type: "reference" as const, id: "ref_1" }, role: "identity" as const, strength: 1 }];
    const draft = await enqueueRecastJob({ ownerId: "local", body: { sourceAssetId: "ast_1", references: refs, prompt: "cast" }, queue: s.jobQueue, hash: nodeSha256 });
    const claimed = await s.jobQueue.claim({ kinds: ["recast"] });
    const hash = "ab".repeat(32);
    await s.jobQueue.complete(draft.id, claimed!.claimToken, {
      draftSha256: hash,
      finalSha256: null,
      preparedSha256: null,
      originalAudioSha256: null,
      vocalsSha256: null,
      generationId: "gen_recast",
      assetId: "ast_out",
      resolution: "480p",
      needsYou: false,
      failFrame: null,
      fixes: [],
      prompt: "Keep the motion. Rebuild the cast. skipper",
    });
    const hdBody = { sourceAssetId: "ast_1", references: refs, quality: "final" as const, draftSha256: hash };
    await s.qa.save({
      id: "gen_recast:1",
      generationId: "gen_recast",
      shotId: null,
      take: 1,
      identity: 69,
      style: 69,
      motion: 50,
      status: "fail",
      jobId: draft.id,
      createdAt: new Date().toISOString(),
    });
    await expect(enqueueRecastJob({ ownerId: "local", body: hdBody, queue: s.jobQueue, hash: nodeSha256, gates: s.gates, qa: s.qa })).rejects.toSatisfy((e) => isRiffError(e, "invalid_input") && (e as Error).message === "The appearance score is not accepted.");
    await s.qa.save({ ...(await s.qa.latestForGeneration("gen_recast"))!, status: "unreadable", identity: 0, style: 0, motion: 0 });
    await expect(enqueueRecastJob({ ownerId: "local", body: hdBody, queue: s.jobQueue, hash: nodeSha256, gates: s.gates, qa: s.qa })).rejects.toSatisfy((e) => isRiffError(e, "invalid_input"));
    await s.qa.approveTake(draft.id, hash);
    await s.qa.save({ ...(await s.qa.latestForGeneration("gen_recast"))!, status: "approved" });
    const hd = await enqueueRecastJob({ ownerId: "local", body: hdBody, queue: s.jobQueue, hash: nodeSha256, gates: s.gates, qa: s.qa });
    expect(hd.payload.quality).toBe("final");
    await s.qa.save({ ...(await s.qa.latestForGeneration("gen_recast"))!, id: "gen_recast:2", take: 2, status: "pass", identity: 86, style: 80, motion: 80 });
    const pass = await enqueueRecastJob({ ownerId: "local", body: hdBody, queue: s.jobQueue, hash: nodeSha256, gates: s.gates, qa: s.qa });
    expect(pass.payload.quality).toBe("final");
    s.db.close();
  });

  it("pending or failed-without-score appearance QA blocks HD", async () => {
    const dir = mkdtempSync(join(tmpdir(), "riff-recast-qa-pending-"));
    dirs.push(dir);
    mkdirSync(join(dir, "files"), { recursive: true });
    writeFileSync(join(dir, "secret.key"), randomBytes(32));
    const s = openLocal({ dataDir: dir, start: false });
    const refs = [{ source: { type: "reference" as const, id: "ref_1" }, role: "identity" as const, strength: 1 }];
    const draft = await enqueueRecastJob({ ownerId: "local", body: { sourceAssetId: "ast_1", references: refs, prompt: "cast" }, queue: s.jobQueue, hash: nodeSha256 });
    const claimed = await s.jobQueue.claim({ kinds: ["recast"] });
    const hash = "ab".repeat(32);
    await s.jobQueue.complete(draft.id, claimed!.claimToken, {
      draftSha256: hash,
      finalSha256: null,
      preparedSha256: null,
      originalAudioSha256: null,
      vocalsSha256: null,
      generationId: "gen_pending",
      assetId: "ast_out",
      resolution: "480p",
      needsYou: false,
      failFrame: null,
      fixes: [],
      prompt: "cast",
    });
    await enqueueQaJob({ ownerId: "local", queue: s.jobQueue, generationId: "gen_pending", assetId: "ast_out", shotId: null, take: 1, sourceJobId: draft.id });
    expect(await s.qa.latestForGeneration("gen_pending")).toBeNull();
    const hdBody = { sourceAssetId: "ast_1", references: refs, quality: "final" as const, draftSha256: hash };
    const before = await s.usage.list("local", {});
    await expect(enqueueRecastJob({ ownerId: "local", body: hdBody, queue: s.jobQueue, hash: nodeSha256, gates: s.gates, qa: s.qa })).rejects.toSatisfy((e) => isRiffError(e, "invalid_input") && (e as Error).message === "The appearance score is not ready.");
    expect((await s.usage.list("local", {})).items.length).toBe(before.items.length);
    expect((await s.jobQueue.list({ ownerId: "local", kind: ["recast"] }, { limit: 20 })).items.filter((row) => (row.payload as { quality?: string }).quality === "final")).toHaveLength(0);
    const qaClaimed = await s.jobQueue.claim({ kinds: ["qa"] });
    await s.jobQueue.fail(qaClaimed!.id, qaClaimed!.claimToken, { code: "internal", message: "The score could not be read.", hint: "Score this take again." }, { retry: false });
    expect(await s.qa.latestForGeneration("gen_pending")).toBeNull();
    await expect(enqueueRecastJob({ ownerId: "local", body: hdBody, queue: s.jobQueue, hash: nodeSha256, gates: s.gates, qa: s.qa })).rejects.toSatisfy((e) => isRiffError(e, "invalid_input") && (e as Error).message === "The appearance score is not ready.");
    expect((await s.jobQueue.list({ ownerId: "local", kind: ["recast"] }, { limit: 20 })).items.filter((row) => (row.payload as { quality?: string }).quality === "final")).toHaveLength(0);
    s.db.close();
  });

  it("HD copies occupancy from the piece checkpoint map", async () => {
    const dir = mkdtempSync(join(tmpdir(), "riff-recast-hd-occupancy-"));
    dirs.push(dir);
    mkdirSync(join(dir, "files"), { recursive: true });
    writeFileSync(join(dir, "secret.key"), randomBytes(32));
    const s = openLocal({ dataDir: dir, start: false });
    const refs = [{ source: { type: "reference" as const, id: "ref_1" }, role: "identity" as const, strength: 1 }];
    const draft = await enqueueRecastJob({ ownerId: "local", body: { sourceAssetId: "ast_1", references: refs, prompt: "cast" }, queue: s.jobQueue, hash: nodeSha256 });
    const claimed = await s.jobQueue.claim({ kinds: ["recast"] });
    const hash = "ab".repeat(32);
    const occupancyHash = "oc".repeat(32);
    const unbound = { version: 1, sourceAssetId: "ast_1", sourceHash: "hash", analysisKey: "persons/hash", margin: 0.08, analysis: { version: 1, durationSec: 10, sampleFps: 8, modelHash: "m", persons: [] }, characters: [], bindings: [] };
    const bound = { version: 1, occupancyHash, occupancyKey: `persons/hash/occupancy-${occupancyHash}.json`, sourceAssetId: "ast_1", sourceHash: "hash", analysisKey: "persons/hash", margin: 0.08, analysis: { version: 1, durationSec: 10, sampleFps: 8, modelHash: "m", persons: [] }, characters: [], bindings: [] };
    await s.jobQueue.heartbeat(draft.id, claimed!.claimToken, JSON.parse(JSON.stringify({ checkpoint: { identityMap: unbound, videoPieces: { map: bound, plan: { version: 1, durationSec: 10, pieces: [] }, pieces: {} } } })));
    await s.jobQueue.complete(draft.id, claimed!.claimToken, {
      draftSha256: hash,
      finalSha256: null,
      preparedSha256: null,
      originalAudioSha256: null,
      vocalsSha256: null,
      generationId: "gen_occ",
      assetId: "ast_out",
      resolution: "480p",
      needsYou: false,
      failFrame: null,
      fixes: [],
      prompt: "cast",
    });
    const hd = await enqueueRecastJob({ ownerId: "local", body: { sourceAssetId: "ast_1", references: refs, quality: "final", draftSha256: hash }, queue: s.jobQueue, hash: nodeSha256, gates: s.gates });
    expect(hd.payload.identityMap?.occupancyHash).toBe(occupancyHash);
    s.db.close();
  });

  it("HD is made by the family its draft was made on, whatever Settings say now", async () => {
    const refs = [{ source: { type: "reference" as const, id: "ref_1" }, role: "style" as const, strength: 1 }];
    const hash = "cd".repeat(32);
    for (const [drafted, setting, made] of [
      [{ provider: "fal", id: "fal-ai/kling-video/o3/standard/video-to-video/edit" }, "replicate-omni", { provider: "fal", id: "fal-ai/kling-video/o3/pro/video-to-video/edit" }],
      [{ provider: "replicate", id: "kwaivgi/kling-v3-omni-video" }, "fal-o3-edit", { provider: "replicate", id: "kwaivgi/kling-v3-omni-video" }],
    ] as const) {
      // Each case in its own data folder, so the job claimed is this case's draft.
      const dir = mkdtempSync(join(tmpdir(), "riff-recast-hd-family-"));
      dirs.push(dir);
      mkdirSync(join(dir, "files"), { recursive: true });
      writeFileSync(join(dir, "secret.key"), randomBytes(32));
      const s = openLocal({ dataDir: dir, start: false });
      const draft = await s.jobQueue.enqueue({ ownerId: "local", kind: "recast", payload: { ...emptyRecastPayload(), sourceAssetId: "ast_1", references: refs, prompt: `cast ${drafted.provider}`, faceModel: { ...drafted, version: null } }, groupId: "g" });
      const claimed = await s.jobQueue.claim({ kinds: ["recast"] });
      await s.jobQueue.complete(draft.id, claimed!.claimToken, { draftSha256: hash, finalSha256: null, preparedSha256: null, originalAudioSha256: null, vocalsSha256: null, generationId: `gen_${drafted.provider}`, assetId: "ast_out", resolution: "720p", needsYou: false, failFrame: null, fixes: [], prompt: `cast ${drafted.provider}` });
      s.settings.set("recast", { ...s.settings.getRecast(), videoModel: setting });
      const hd = await enqueueRecastJob({ ownerId: "local", body: { sourceAssetId: "ast_1", references: refs, quality: "final", draftSha256: hash, prompt: `cast ${drafted.provider}` }, queue: s.jobQueue, hash: nodeSha256, gates: s.gates, qa: s.qa, settings: s.settings });
      expect(hd.payload.faceModel).toMatchObject(made);
      s.db.close();
    }
  });

  it("HD without identity references does not wait for appearance QA", async () => {
    const dir = mkdtempSync(join(tmpdir(), "riff-recast-hd-noref-"));
    dirs.push(dir);
    mkdirSync(join(dir, "files"), { recursive: true });
    writeFileSync(join(dir, "secret.key"), randomBytes(32));
    const s = openLocal({ dataDir: dir, start: false });
    const refs = [{ source: { type: "reference" as const, id: "ref_1" }, role: "style" as const, strength: 1 }];
    const draft = await enqueueRecastJob({ ownerId: "local", body: { sourceAssetId: "ast_1", references: refs, prompt: "cast" }, queue: s.jobQueue, hash: nodeSha256 });
    const claimed = await s.jobQueue.claim({ kinds: ["recast"] });
    const hash = "ab".repeat(32);
    await s.jobQueue.complete(draft.id, claimed!.claimToken, {
      draftSha256: hash,
      finalSha256: null,
      preparedSha256: null,
      originalAudioSha256: null,
      vocalsSha256: null,
      generationId: "gen_noref",
      assetId: "ast_out",
      resolution: "480p",
      needsYou: false,
      failFrame: null,
      fixes: [],
      prompt: "cast",
    });
    const hd = await enqueueRecastJob({ ownerId: "local", body: { sourceAssetId: "ast_1", references: refs, quality: "final", draftSha256: hash }, queue: s.jobQueue, hash: nodeSha256, gates: s.gates, qa: s.qa });
    expect(hd.payload.quality).toBe("final");
    s.db.close();
  });
});

it("requires explicit acceptance of a completed draft with a placement warning even when vision QA passes", async () => {
  const dir = mkdtempSync(join(tmpdir(), "riff-recast-warning-hd-"));
  mkdirSync(join(dir, "files"), { recursive: true });
  writeFileSync(join(dir, "secret.key"), randomBytes(32));
  const s = openLocal({ dataDir: dir, start: false });
  try {
    const refs = [{ source: { type: "reference" as const, id: "ref_1" }, role: "identity" as const, strength: 1 }];
    const draft = await enqueueRecastJob({ ownerId: "local", body: { sourceAssetId: "ast_1", references: refs, prompt: "cast" }, queue: s.jobQueue, hash: nodeSha256 });
    const claimed = await s.jobQueue.claim({ kinds: ["recast"] });
    const sha = "ab".repeat(32);
    await s.jobQueue.complete(draft.id, claimed!.claimToken, { draftSha256: sha, generationId: "gen_warning", needsYou: false, qualityWarnings: [{ kind: "identity_mismatch", message: "Review the cast placement.", pieceIndex: 0 }], prompt: "cast" });
    await s.qa.save({ id: "qa_warning", generationId: "gen_warning", shotId: null, take: 1, identity: 90, style: 90, motion: 90, status: "pass", jobId: draft.id, createdAt: new Date().toISOString() });
    const opts = { ownerId: "local", body: { quality: "final", draftSha256: sha }, queue: s.jobQueue, hash: nodeSha256, gates: s.gates, qa: s.qa };
    await expect(enqueueRecastJob(opts)).rejects.toThrow(/appearance score is not accepted/);
    await s.qa.approveTake(draft.id, sha);
    expect((await enqueueRecastJob(opts)).payload.quality).toBe("final");
  } finally { s.db.close(); rmSync(dir, { recursive: true, force: true }); }
});

it("reads whether a saved clip has sound, only for its owner", async () => {
  const { spawnSync } = await import("node:child_process");
  const { readFile } = await import("node:fs/promises");
  const { resolveFfmpeg } = await import("../ffmpeg/bin.js");
  const { saveSourceClip, sourceClipFacts } = await import("./recast-api.js");
  const dir = mkdtempSync(join(tmpdir(), "riff-recast-api-"));
  dirs.push(dir);
  mkdirSync(join(dir, "files"), { recursive: true });
  writeFileSync(join(dir, "secret.key"), randomBytes(32));
  const s = openLocal({ dataDir: dir, start: false });
  try {
    const save = async (name: string, sound: boolean) => {
      const path = join(dir, name);
      const audio = sound ? ["-f", "lavfi", "-i", "sine=frequency=440:duration=1.5", "-shortest"] : ["-an"];
      expect(spawnSync(resolveFfmpeg(), ["-y", "-f", "lavfi", "-i", "testsrc=duration=1.5:size=160x90:rate=24", ...audio, "-pix_fmt", "yuv420p", path]).status).toBe(0);
      const bytes = await readFile(path);
      return saveSourceClip({ ownerId: "local", file: { type: "video/mp4", size: bytes.length, stream: async function* () { yield new Uint8Array(bytes); } }, repository: s.repository, storage: s.getStorage() });
    };
    const silent = await save("silent.mp4", false);
    const voiced = await save("voiced.mp4", true);
    const facts = (assetId: string, ownerId = "local") => sourceClipFacts({ ownerId, assetId, repository: s.repository, storage: s.getStorage() });
    expect(await facts(silent.assetId)).toMatchObject({ assetId: silent.assetId, hasAudio: false });
    expect(await facts(voiced.assetId)).toMatchObject({ assetId: voiced.assetId, hasAudio: true });
    expect((await facts(silent.assetId)).durationSec).toBeCloseTo(1.5, 1);
    for (const [assetId, ownerId] of [[silent.assetId, "someone-else"], ["ast_01MISSING0000000000000000", "local"]] as const) {
      const error = await facts(assetId, ownerId).catch((e: unknown) => e);
      expect(isRiffError(error) && error.code).toBe("not_found");
    }
  } finally { s.db.close(); }
}, 60_000);

describe("Recast's source length follows the Recast model", () => {
  const take = async (videoModel: string, durationSec: number) => {
    const dir = mkdtempSync(join(tmpdir(), "riff-recast-length-"));
    dirs.push(dir);
    mkdirSync(join(dir, "files"), { recursive: true });
    writeFileSync(join(dir, "secret.key"), randomBytes(32));
    const s = openLocal({ dataDir: dir, start: false });
    const refs = [{ source: { type: "reference" as const, id: "ref_1" }, role: "identity" as const, strength: 1 }];
    const repository = { getAsset: async () => ({ id: "ast_1", ownerId: "local", kind: "video", durationSec }) } as unknown as import("@riff/core").Repository;
    const settings = { getRecast: () => ({ videoModel }), getModelRoles: () => ({}) } as unknown as import("../settings/settings-store.js").SettingsStore;
    try {
      return await enqueueRecastJob({ ownerId: "local", body: { sourceAssetId: "ast_1", references: refs, prompt: "cast" }, queue: s.jobQueue, hash: nodeSha256, repository, settings });
    } finally { s.db.close(); }
  };

  it("refuses a clip outside the one-step model's 5 to 30 seconds before anything is queued, and names the Editor for a long one", async () => {
    const long = await take("fal-one-step", 42).catch((e: unknown) => e);
    expect(isRiffError(long, "invalid_input") && { message: long.message, hint: long.hint }).toEqual({ message: "Recast takes clips up to 30 seconds; this one is 42 seconds.", hint: RECAST_TRIM_IN_EDITOR_HINT });
    const short = await take("fal-one-step", 4).catch((e: unknown) => e);
    expect(isRiffError(short, "invalid_input") && short.message).toBe("Recast needs a clip of at least 5 seconds; this one is 4 seconds.");
    expect((await take("fal-one-step", 12)).status).toBe("queued");
  });

  it("holds the guided Recast to its model's shortest clip and Riff's fallback total, since it splits the clip into pieces", async () => {
    expect((await take("replicate-omni", 4)).status).toBe("queued");
    expect((await take("replicate-omni", 25)).status).toBe("queued");
    const short = await take("replicate-omni", 2).catch((e: unknown) => e);
    expect(isRiffError(short) && short.message).toBe("Recast needs a clip of at least 3 seconds; this one is 2 seconds.");
    const long = await take("replicate-omni", 31).catch((e: unknown) => e);
    expect(isRiffError(long) && long.message).toBe("Recast takes clips up to 30 seconds; this one is 31 seconds.");
  });
});
