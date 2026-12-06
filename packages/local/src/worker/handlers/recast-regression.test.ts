import type { ProviderClient } from "@riff/core";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { emptyRecastPayload, picksForTier, resolveRole, RiffError, type ClaimedJob, type PersonAnalysis, type PersonObservation, type RecastResult, type VideoPieces } from "@riff/core";
import { createFakeProvider, fakeStillBytes } from "@riff/core/testing";
import { openLocal } from "../../runtime.js";
import { nodeSha256 } from "../../hash.js";
import { mediaProcess } from "../../person-track/cuts.js";
import { freezeIdentityMap, queuedIdentityPayload } from "../../person-track/freeze.js";
import { trackPersons } from "../../person-track/tracks.js";
import { readFileChunks, writeObjectFile } from "../../ffmpeg/files.js";
import { probeMedia } from "../../ffmpeg/poster.js";
import { listLibraryGenerated } from "../../jobs/library-api.js";
import { setFaceDetectorForTests } from "../../recast/track.js";
import { createRecastHandler } from "./recast.js";
import type { PieceCheckpoint } from "./video-pieces.js";

vi.mock("../../person-track/tracks.js", () => ({ trackPersons: vi.fn() }));
vi.mock("../../face-track/detector.js", () => ({ loadLandmarker: async () => ({ detect: async () => [{ x: 0.2, y: 0.2, landmarks: [] }], close: async () => {} }) }));
vi.mock("../../person-track/vision.js", () => ({
  faceBox: () => [0.1, 0.1, 0.3, 0.3],
  openPersonVision: async () => ({ embed: async (path: string) => Array.from({ length: 3 }, () => path.includes("character-0") ? [1, 0] : [0, 1]), close: async () => {} }),
}));
afterEach(() => setFaceDetectorForTests(null));

const plan: VideoPieces = { version: 1, durationSec: 21.042, pieces: [
  { index: 0, startSec: 0, endSec: 6.35, durationSec: 6.35, callSec: 7, overlapSec: 0, shotCut: false },
  { index: 1, startSec: 5.85, endSec: 13.592, durationSec: 7.742, callSec: 8, overlapSec: 0.5, shotCut: false },
  { index: 2, startSec: 13.092, endSec: 21.042, durationSec: 7.95, callSec: 8, overlapSec: 0.5, shotCut: false },
] };
const observation = (tSec: number, x: number, embedding: number[]): PersonObservation => ({ tSec, box: [x, 0.1, x + 0.2, 0.8], faceBox: [x, 0.1, x + 0.2, 0.3], embedding, clothing: [], mask: "", faceArea: 0.04 });

it.each([false, true])("saves a portrait three-piece Recast with both bindings and the original mix; recovery=%s", async (recover) => {
  const dataDir = await mkdtemp(join(tmpdir(), "riff-recast-regression-"));
  let local: ReturnType<typeof openLocal> | undefined;
  try {
    await mkdir(join(dataDir, "files"));
    await writeFile(join(dataDir, "secret.key"), randomBytes(32));
    setFaceDetectorForTests(async () => []);
    const sourcePath = join(dataDir, "input.mp4");
    await mediaProcess(["-y", "-f", "lavfi", "-i", "color=red:s=90x160:r=24:d=21.042", "-f", "lavfi", "-i", "sine=frequency=440:duration=21.042", "-f", "lavfi", "-i", "sine=frequency=880:duration=21.042", "-filter_complex", "[1:a][2:a]amix=inputs=2[a]", "-map", "0:v", "-map", "[a]", "-c:v", "libx264", "-c:a", "aac", "-shortest", sourcePath]);
    for (const seconds of [7, 8]) await mediaProcess(["-y", "-f", "lavfi", "-i", `color=blue:s=90x160:r=24:d=${seconds}`, "-f", "lavfi", "-i", `sine=frequency=1200:duration=${seconds}`, "-c:v", "libx264", "-c:a", "aac", "-shortest", join(dataDir, `output-${seconds}.mp4`)]);
    local = openLocal({ dataDir, start: false });
    const s = local;
    s.settings.set("budget", { ...s.settings.getBudget(), perJobCalls: 30 });
    for (const provider of ["fal", "replicate"] as const) s.secrets.set(provider, Buffer.from("fake-token"));
    s.settings.set("modelRoles", { ...picksForTier("medium"), videoPreview: "replicate:kwaivgi/kling-v3-omni-video" });
    const storage = s.getStorage();
    await storage.put("input.mp4", readFileChunks(sourcePath), { contentType: "video/mp4" });
    await s.repository.saveAsset({ id: "ast_source", ownerId: "local", kind: "video", source: "upload", storageKey: "input.mp4", contentType: "video/mp4", bytes: (await stat(sourcePath)).size, width: 90, height: 160, durationSec: plan.durationSec, posterKey: null, createdAt: new Date().toISOString() });
    const references = ["a", "b"].map((id) => ({ source: { type: "asset" as const, id: `ast_${id}` }, role: "identity" as const, strength: 1 }));
    for (const ref of references) {
      await storage.put(`${ref.source.id}.png`, fakeStillBytes(), { contentType: "image/png" });
      await s.repository.saveAsset({ id: ref.source.id, ownerId: "local", kind: "image", source: "upload", storageKey: `${ref.source.id}.png`, contentType: "image/png", bytes: fakeStillBytes().length, width: 64, height: 36, durationSec: null, posterKey: null, createdAt: new Date().toISOString() });
    }
    const times = Array.from({ length: 169 }, (_, index) => index / 8);
    const source: PersonAnalysis = { version: 1, modelHash: "fixture", durationSec: plan.durationSec, sampleFps: 8, trackingRevision: "presence-2", persons: [
      { id: "P1", embeddings: [[0, 0, 1]], firstClearX: 0.8, clearFaceArea: 0.04, visibleSec: 21, observations: times.map((time) => ({ ...observation(time, time < 6.875 ? 0.7 : 0.1, [0, 0, 1]), presence: "observed" as const, kind: "face" as const })) },
      { id: "P4", embeddings: [[0, 0, 0, 1]], firstClearX: 0.2, clearFaceArea: 0.04, visibleSec: 21, observations: times.map((time) => time < 6.875
        ? { tSec: time, box: [0.15, 0.2, 0.45, 0.85] as [number, number, number, number], faceBox: null, embedding: null, clothing: [], mask: "", faceArea: 0, presence: "observed" as const, kind: "instance" as const }
        : { ...observation(time, 0.7, [0, 0, 0, 1]), presence: "observed" as const, kind: "face" as const }) },
    ] };
    // Stacked source detections collapse before the two stills bind.
    source.persons.push({ ...source.persons[0]!, id: "P2", observations: source.persons[0]!.observations.map((row) => ({ ...row })) });
    vi.mocked(trackPersons).mockResolvedValueOnce(source);
    const map = await freezeIdentityMap({ sourceAssetId: "ast_source", durationSec: plan.durationSec, references, repository: s.repository, storage, dataDir, ownerId: "local", recast: true });
    expect(map.bindings).toEqual([{ personId: "P1", characterKey: "asset:ast_b" }, { personId: "P4", characterKey: "asset:ast_a" }]);
    let interrupted = false;
    vi.mocked(trackPersons).mockImplementation(async (opts) => {
      const index = Number(/check-(\d+)/.exec(opts.path)![1]);
      if (recover && index === 1 && !interrupted) { interrupted = true; throw new RiffError("provider_unavailable", "The local check was interrupted.", "Resume."); }
      const piece = plan.pieces[index]!;
      return { ...map.analysis, durationSec: piece.durationSec, persons: map.analysis.persons.map((person) => ({ ...person, id: `output-${person.id}`, observations: person.observations.filter((row) => row.tSec >= piece.startSec + (index === 1 && person.id === "P1" ? 1.1 : 0) && row.tSec < piece.endSec).map((row) => ({ ...row, tSec: row.tSec - piece.startSec, embedding: person.id === "P1" ? [0, 1] : [1, 0] })) })) };
    });
    const submitted: Record<string, unknown>[] = [];
    const base = createFakeProvider({ kind: "replicate" });
    const client = { ...base, submit: async (body: Parameters<typeof base.submit>[0], signal?: AbortSignal) => { submitted.push(body.input); return base.submit(body, signal); }, streamUrl: async () => {
      const seconds = submitted.at(-1)!.duration as number;
      return { body: readFileChunks(join(dataDir, `output-${seconds}.mp4`)), contentType: "video/mp4" };
    } };
    const fakes = { fal: createFakeProvider({ kind: "fal" }), replicate: createFakeProvider({ kind: "replicate" }) };
    const payload = { ...emptyRecastPayload(), sourceAssetId: "ast_source", references, motionGuide: "advanced-face" as const, audioExport: "full" as const, prompt: "Replace the two bound subjects; keep action and timing.", durationSec: plan.durationSec, resolution: "480p", identityMap: map, piecePlan: plan, seed: 42, faceModel: { provider: "replicate" as const, id: "kwaivgi/kling-v3-omni-video", version: null } };
    const queued = await s.jobQueue.enqueue({ ownerId: "local", kind: "recast", payload: queuedIdentityPayload(payload), maxAttempts: 3 });
    const claimed = (await s.jobQueue.claim({ kinds: ["recast"], leaseMs: 120_000 }))!;
    const handler = createRecastHandler(() => ({ queue: s.jobQueue, repository: s.repository, storage, artifacts: s.getArtifacts(), settings: s.settings, secrets: s.secrets, ledger: s.ledger, log: s.log, usage: s.usage, gates: s.gates, dataDir, clock: { now: () => Date.now() }, hash: nodeSha256, sleep: async () => {}, clientFor: ({ role }) => {
      const pick = resolveRole(s.settings.getModelRoles(), role);
      return { pick, client: role === "videoPreview" ? client : (fakes as unknown as Record<string, ProviderClient>)[pick.provider]! };
    } }));
    const ctx = { queue: s.jobQueue, heartbeat: (update?: import("@riff/core").HeartbeatUpdate) => s.jobQueue.heartbeat(queued.id, claimed.claimToken, update) };
    const run = async () => handler({ ...claimed, checkpoint: (await s.jobQueue.get(queued.id))!.checkpoint } as ClaimedJob, ctx, new AbortController().signal) as Promise<RecastResult>;
    if (recover) {
      await expect(run()).rejects.toThrow(/interrupted/);
      expect(submitted).toHaveLength(2);
      expect((await listLibraryGenerated({ ownerId: "local", repository: s.repository })).items).toHaveLength(0);
    }
    let result = await run();
    expect(submitted).toHaveLength(3);
    for (const input of submitted) {
      expect(input.reference_images).toHaveLength(2);
      expect(input.reference_video).toEqual(expect.stringContaining("guide"));
      expect(String(input.prompt)).toMatch(/<<<image_1>>> = Character 1/);
      expect(String(input.prompt)).toMatch(/<<<image_2>>> = Character 2/);
      expect(String(input.prompt)).not.toMatch(/Character 1 is off screen/);
      expect(JSON.stringify(input)).not.toMatch(/prepared\.mp4|source\.mp4|extra cast/);
    }
    const checkpoint = (await s.jobQueue.get(queued.id))!.checkpoint as { videoPieces: PieceCheckpoint };
    expect(Object.values(checkpoint.videoPieces.pieces).map((row) => row.identityCheck?.seen)).toEqual([["P1", "P4"], ["P1", "P4"], ["P1", "P4"]]);
    if (recover) {
      checkpoint.videoPieces.pieces["0"]!.identityCheckVersion = 0;
      await ctx.heartbeat({ checkpoint });
      result = await run();
      expect(submitted).toHaveLength(3);
    }
    const finished = await s.jobQueue.complete(queued.id, claimed.claimToken, result);
    expect(finished.status).toBe("succeeded");
    expect(result.needsYou).toBe(false);
    const library = await listLibraryGenerated({ ownerId: "local", repository: s.repository, kind: "clip" });
    expect(library.items.map((row) => row.id)).toEqual([result.assetId]);
    const asset = (await s.repository.getAsset(result.assetId!))!;
    const saved = join(dataDir, "saved.mp4");
    await writeObjectFile(storage, asset.storageKey, saved);
    expect(await probeMedia(saved)).toMatchObject({ width: 90, height: 160, hasAudio: true });
    expect(asset.durationSec).toBeCloseTo(plan.durationSec, 0);
    await mediaProcess(["-v", "error", "-i", saved, "-f", "null", "-"]);
    for (const [name, path] of [["original", sourcePath], ["saved", saved]]) await mediaProcess(["-y", "-i", path!, "-map", "0:a:0", "-c", "copy", "-f", "hash", "-hash", "sha256", join(dataDir, `${name}.hash`)]);
    expect(await readFile(join(dataDir, "saved.hash"), "utf8")).toBe(await readFile(join(dataDir, "original.hash"), "utf8"));
    const generation = (await s.repository.listGenerations("local")).items.find((row) => row.outputAssetId === asset.id)!;
    expect(generation.jobId).toBe(queued.id);
    expect(generation.params.audioExport).toBe("full");
    const usage = (await s.usage.list("local", { jobId: queued.id })).items;
    expect(usage.filter((row) => row.kind === "video")).toHaveLength(3);
  } finally { local?.db.close(); await rm(dataDir, { recursive: true, force: true }); }
}, 180_000);

// Piece/audio recovery uses a recorded empty mesh; real landmarker sampling has its own contracts.
vi.mock("../../recast/track.js", async importOriginal => ({
  ...await importOriginal<typeof import("../../recast/track.js")>(),
  trackPrepared: async ({ tmp }: { tmp: string }) => {
    const landmarksPath = join(tmp, "landmarks.json");
    await writeFile(landmarksPath, JSON.stringify({ samples: [] }));
    return { faceCount: 0, lostAtSec: null, landmarksPath, samples: [] };
  },
}));
