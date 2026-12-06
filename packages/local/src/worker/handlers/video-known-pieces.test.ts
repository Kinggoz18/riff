import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { picksForTier, resolveRole } from "@riff/core";
import { createFakeProvider } from "@riff/core/testing";
import { openLocal } from "../../runtime.js";
import { mediaProcess } from "../../person-track/cuts.js";
import { probeMedia } from "../../ffmpeg/poster.js";
import { readFileChunks } from "../../ffmpeg/files.js";
import { nodeSha256 } from "../../hash.js";
import { reviewVideoPiecePlan } from "../../jobs/input-review.js";
import { estimateFromQuery } from "../../usage/estimate-job.js";
import { enqueueVideoJob } from "../../jobs/video-api.js";
import { enqueueRecastJob } from "../../jobs/recast-api.js";
import { createVideoHandler } from "./video.js";
import { createRecastHandler } from "./recast.js";
import { setFaceDetectorForTests } from "../../recast/track.js";
beforeEach(() => setFaceDetectorForTests(async () => []));
afterEach(() => setFaceDetectorForTests(null));
vi.mock("../../face-track/inputs.js", () => ({ mediaHaveFaces: async () => false, framesHaveFaces: async () => false }));
vi.mock("../../person-track/tracks.js", () => ({ trackPersons: async ({ path }: { path: string }) => ({ version: 1, durationSec: (await probeMedia(path)).durationSec, sampleFps: 8, modelHash: "recorded-empty", persons: [] }) }));
it.each(["video", "recast"] as const)("%s uses actual listed limits, complete fake clips and the sum of billed pieces", async kind => {
  const dataDir = await mkdtemp(join(tmpdir(), "riff-known-pieces-"));
  let local: ReturnType<typeof openLocal> | undefined;
  const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => { throw new Error("No provider HTTP in this check"); });
  try {
    await mkdir(join(dataDir, "files")); await writeFile(join(dataDir, "secret.key"), randomBytes(32));
    const source = join(dataDir, "source.mp4"); await mediaProcess(["-y", "-f", "lavfi", "-i", "color=red:s=1280x720:r=16:d=20", "-f", "lavfi", "-i", "sine=frequency=440:duration=20", "-c:v", "libx264", "-c:a", "aac", "-shortest", source]);
    local = openLocal({ dataDir, start: false }); const s = local;
    const roles = { ...picksForTier("medium"), videoPreview: "fal:alibaba/wan-3.0/reference-to-video" };
    s.settings.set("modelRoles", roles); s.settings.set("autoTagNewItems", false); s.secrets.set("fal", Buffer.from("fake-token")); s.secrets.set("replicate", Buffer.from("fake-token"));
    await s.getStorage().put("source.mp4", readFileChunks(source), { contentType: "video/mp4" });
    await s.repository.saveAsset({ id: "ast_source", ownerId: "local", kind: "video", source: "upload", storageKey: "source.mp4", contentType: "video/mp4", bytes: (await stat(source)).size, width: 1280, height: 720, durationSec: 20, posterKey: null, createdAt: new Date().toISOString() });
    if (kind === "video") {
      await expect(reviewVideoPiecePlan({ input: { durationSec: 20, sourceAssetId: "ast_source" }, roles, repository: s.repository, storage: s.getStorage(), dataDir, ownerId: "local", getKey: () => "fake-token" })).rejects.toThrow();
      expect(fetchSpy).not.toHaveBeenCalled();
      return;
    }
    const review = await reviewVideoPiecePlan({ input: { recast: true, durationSec: 20, sourceAssetId: "ast_source" }, roles, repository: s.repository, storage: s.getStorage(), dataDir, ownerId: "local", getKey: () => "fake-token" });
    expect(review.piecePlan?.pieces.map(piece => piece.callSec)).toEqual([10, 10]);
    const quote = await estimateFromQuery({ dataDir, settings: s.settings, roles, query: { kind, chunked: true, durationSec: 20, shots: 1, count: 1, packs: 1, motionGuide: "fast", upscale: false, missing: false, resolution: review.resolution, modelRates: { id: review.model, rates: review.rates }, pieceCalls: review.piecePlan!.pieces.map(piece => ({ durationSec: piece.callSec, inputDurationSec: piece.durationSec, billsInput: review.billsInput })) } });
    const options = { ownerId: "local", body: { groupId: "known", prompt: "Walk", durationSec: String(kind) === "video" ? 4 : 20, sourceAssetId: "ast_source", motionGuide: String(kind) === "video" ? { clipAssetId: "ast_source", mode: "fast" as const } : "fast" as const, mode: String(kind) === "video" ? "text" : "swap", replaceRole: "outfit" }, queue: s.jobQueue, repository: s.repository, storage: s.getStorage(), settings: s.settings, secrets: s.secrets, gates: s.gates, dataDir, hash: nodeSha256 };
    const queued = String(kind) === "video" ? await enqueueVideoJob({ ...options, body: { ...options.body, motionGuide: { clipAssetId: "ast_source", mode: "fast" } } }) : await enqueueRecastJob({ ...options, body: { ...options.body, motionGuide: "fast" } });
    const claimed = (await s.jobQueue.claim({ kinds: [kind] }))!;
    const deps = { queue: s.jobQueue, repository: s.repository, storage: s.getStorage(), artifacts: s.getArtifacts(), settings: s.settings, secrets: s.secrets, gates: s.gates, ledger: s.ledger, log: s.log, usage: s.usage, dataDir, clock: { now: () => Date.now() }, hash: nodeSha256, sleep: async () => {}, clientFor: ({ role, roles: effectiveRoles }: { role: import("@riff/core").ModelRole; roles: Record<import("@riff/core").ModelRole, string> }) => {
      const pick = resolveRole(effectiveRoles, role);
      const base = createFakeProvider({ kind: pick.provider });
      // The guide must cover the source; a short depth fixture changes billed input seconds.
      return { pick, client: role === "depth" ? { ...base, streamUrl: async () => ({ body: readFileChunks(source), contentType: "video/mp4" }) } : base };
    } };
    const handler = String(kind) === "video" ? createVideoHandler(() => deps) : createRecastHandler(() => deps);
    const result = await handler(claimed, { queue: s.jobQueue, heartbeat: update => s.jobQueue.heartbeat(queued.id, claimed.claimToken, update) }, new AbortController().signal) as { assetId: string };
    expect((await s.repository.getAsset(result.assetId))?.durationSec).toBeCloseTo(20, 1);
    const usage = (await s.usage.list("local", { jobId: queued.id })).items.filter((row) => row.kind === "video");
    expect(usage).toHaveLength(2); expect(quote.oneTake).toBe(usage.reduce((sum, row) => sum + row.estimateMicroUsd!, 0));
    expect(quote.oneTake).toBeGreaterThan(0); expect(quote.lines).toHaveLength(1);
    expect(fetchSpy).not.toHaveBeenCalled();
  } finally { fetchSpy.mockRestore(); local?.db.close(); await rm(dataDir, { recursive: true, force: true }); }
}, 120_000);

// Piece/audio recovery uses a recorded empty mesh; real landmarker sampling has its own contracts.
vi.mock("../../recast/track.js", async importOriginal => ({
  ...await importOriginal<typeof import("../../recast/track.js")>(),
  trackPrepared: async ({ tmp }: { tmp: string }) => {
    const landmarksPath = join(tmp, "landmarks.json");
    await writeFile(landmarksPath, JSON.stringify({ samples: [] }));
    return { faceCount: 0, lostAtSec: null, landmarksPath, samples: [] };
  },
}));
