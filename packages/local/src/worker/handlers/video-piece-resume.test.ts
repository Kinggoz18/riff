import { createHash, randomBytes } from "node:crypto";
import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { emptyVideoPayload, emptyRecastPayload, loadRoleModel, planVideoPieces, picksForTier, resolveRole, type ClaimedJob, type HeartbeatUpdate, type IdentityMap, type PersonAnalysis, type VideoPayload, type RecastPayload } from "@riff/core";
import { createFakeProvider } from "@riff/core/testing";
import { fileFakeJobStore } from "../../provider/fake-store.js";
import { openLocal } from "../../runtime.js";
import { nodeSha256 } from "../../hash.js";
import { readFileChunks } from "../../ffmpeg/files.js";
import { mediaProcess } from "../../person-track/cuts.js";
import { trackPersons } from "../../person-track/tracks.js";
import { createVideoHandler } from "./video.js";
import { createRecastHandler } from "./recast.js";
import { enqueueVideoJob } from "../../jobs/video-api.js";
import { enqueueRecastJob } from "../../jobs/recast-api.js";
import { clearHandlers } from "../registry.js";
import { setFaceDetectorForTests } from "../../recast/track.js";
vi.mock("../../person-track/tracks.js", () => ({ trackPersons: vi.fn() }));
const empty: PersonAnalysis = { version: 1, durationSec: 10, sampleFps: 1, modelHash: "fixture", persons: [] };
beforeEach(() => { vi.mocked(trackPersons).mockReset().mockResolvedValue(empty); setFaceDetectorForTests(async () => []); });
afterEach(() => { clearHandlers(); setFaceDetectorForTests(null); });
async function fixture(kind: "video" | "recast") {
  const dataDir = await mkdtemp(join(tmpdir(), "riff-piece-restart-"));
  await mkdir(join(dataDir, "files")); await writeFile(join(dataDir, "secret.key"), randomBytes(32));
  const source = join(dataDir, "source.mp4"), output = join(dataDir, "output.mp4"), bad = join(dataDir, "bad.mp4");
  for (const [path, color, seconds] of [[source, "red", 20], [output, "blue", 10], [bad, "purple", 7]] as const) await mediaProcess(["-y", "-f", "lavfi", "-i", `color=${color}:s=${kind === "recast" ? "1280x720" : "64x36"}:r=16:d=${seconds}`, "-f", "lavfi", "-i", `sine=frequency=440:duration=${seconds}`, "-c:v", "libx264", "-c:a", "aac", "-shortest", path]);
  let services = openLocal({ dataDir, start: false });
  services.secrets.set("fal", Buffer.from("fake-token")); services.settings.set("modelRoles", picksForTier("medium"));
  await services.getStorage().put("source.mp4", readFileChunks(source), { contentType: "video/mp4" });
  await services.repository.saveAsset({ id: "ast_source", ownerId: "local", kind: "video", source: "upload", storageKey: "source.mp4", bytes: (await stat(source)).size, contentType: "video/mp4", width: kind === "recast" ? 1280 : 64, height: kind === "recast" ? 720 : 36, durationSec: 20, posterKey: null, createdAt: new Date().toISOString() });
  const hash = createHash("sha256"); for await (const bytes of readFileChunks(source)) hash.update(bytes);
  const map: IdentityMap = { version: 1, sourceAssetId: "ast_source", sourceHash: hash.digest("hex"), analysisKey: "persons/frozen", margin: 0.08, analysis: { ...empty, durationSec: 20 }, characters: [], bindings: [] };
  const pick = kind === "recast" ? { provider: "replicate" as const, id: "kwaivgi/kling-v3-omni-video", version: null } : { provider: "fal" as const, id: "alibaba/wan-3.0/reference-to-video", version: null };
  const schema = structuredClone((await loadRoleModel(createFakeProvider({ kind: pick.provider }), pick)).schema!);
  // Explicit bounded input fixture exercises durable pieces without altering the real model fixture.
  schema.components!.schemas!.Input!.properties!.duration = { type: "integer", minimum: 3, maximum: 10 };
  const inputs: Record<string, unknown>[] = [], polls: string[] = [];
  let currentCall = 0, failSecond = false;
  const clientFor = ({ role = "videoPreview" }: { role?: import("@riff/core").ModelRole } = {}) => {
    if (role !== "videoPreview" && role !== "videoFinal") {
      const selected = resolveRole(services.settings.getModelRoles(), role);
      return { pick: selected, client: createFakeProvider({ kind: selected.provider }) };
    }
    const base = createFakeProvider({ kind: pick.provider, store: fileFakeJobStore(join(dataDir, "recorded-provider.json")), schemas: { [pick.id]: schema } });
    return { pick, client: { ...base, submit: async (body: Parameters<typeof base.submit>[0], signal?: AbortSignal) => { inputs.push(body.input); currentCall = inputs.length; return base.submit(body, signal); },
      getPrediction: async (...args: Parameters<typeof base.getPrediction>) => { polls.push(args[0]); const prediction = await base.getPrediction(...args); return prediction.status === "succeeded" ? { ...prediction, costUsd: 1 } : prediction; },
      streamUrl: async () => ({ contentType: "video/mp4", body: readFileChunks(failSecond && currentCall === 2 ? bad : output) }) } };
  };
  const model = await loadRoleModel(clientFor().client, pick);
  const plan = planVideoPieces({ durationSec: 20, hasSource: true, caps: model.caps });
  const common = { prompt: "Walk", durationSec: 20, resolution: "480p", seed: 42, faceModel: pick, identityMap: map, piecePlan: plan };
  const payload = kind === "video" ? { ...emptyVideoPayload(), ...common, motionGuide: { clipAssetId: "ast_source", mode: "fast" as const } } : { ...emptyRecastPayload(), ...common, sourceAssetId: "ast_source", mode: "swap" as const, replaceRole: "outfit" as const };
  const queued = await services.jobQueue.enqueue({ ownerId: "local", kind, payload, groupId: "restart", maxAttempts: 3 });
  const deps = () => ({ queue: services.jobQueue, repository: services.repository, storage: services.getStorage(), artifacts: services.getArtifacts(), settings: services.settings, secrets: services.secrets, gates: services.gates, ledger: services.ledger, log: services.log, usage: services.usage, dataDir, clock: { now: () => Date.now() }, hash: nodeSha256, sleep: async () => {}, clientFor });
  return { queued, inputs, polls, deps, get s() { return services; }, setBadOutput: () => { failSecond = true; }, reopen: () => { services.db.close(); services = openLocal({ dataDir, start: false }); }, close: async () => { services.db.close(); await rm(dataDir, { recursive: true, force: true }); } };
}
it.each([["video", false], ["recast", false], ["video", true], ["recast", true]] as const)("%s survives a closed database/restart with accepted call=%s", async (kind, accepted) => {
  const f = await fixture(kind);
  try {
    let crashed = false;
    const first = (await f.s.jobQueue.claim({ kinds: [kind] }))!;
    const ctx = { queue: f.s.jobQueue, heartbeat: async (update?: HeartbeatUpdate) => {
      const result = await f.s.jobQueue.heartbeat(first.id, first.claimToken, update);
      const state = (update?.checkpoint as { videoPieces?: { pieces: Record<string, { checked?: boolean; paid?: { predictionId: string } }> } } | undefined)?.videoPieces;
      if (!crashed && (accepted ? state?.pieces["0"]?.paid?.predictionId && !state.pieces["0"].checked : state?.pieces["0"]?.checked && !state.pieces["1"])) { crashed = true; throw new Error("Recorded crash"); }
      return result;
    } };
    const handler = kind === "video" ? createVideoHandler(f.deps) : createRecastHandler(f.deps);
    await expect(handler(first, ctx, new AbortController().signal)).rejects.toThrow(/Recorded crash/);
    expect(f.inputs).toHaveLength(1);
    await f.s.jobQueue.fail(first.id, first.claimToken, { code: "internal", message: "Recorded crash", hint: "" }, { retry: true });
    const beforePolls = f.polls.length;
    const oldPrediction = ((await f.s.jobQueue.get(first.id))?.checkpoint as { videoPieces: { pieces: Record<string, { paid: { predictionId: string } }> } }).videoPieces.pieces["0"]!.paid.predictionId;
    f.reopen();
    await rm(join(f.deps().dataDir, "tmp", first.id.toLowerCase()), { recursive: true, force: true });
    const next = (await f.s.jobQueue.claim({ kinds: [kind] }))!;
    const nextCtx = { queue: f.s.jobQueue, heartbeat: (update?: HeartbeatUpdate) => f.s.jobQueue.heartbeat(next.id, next.claimToken, update) };
    const restarted = kind === "video" ? createVideoHandler(f.deps) : createRecastHandler(f.deps);
    const result = await restarted(next, nextCtx, new AbortController().signal) as { assetId: string; generationId: string };
    expect(f.inputs).toHaveLength(2);
    expect(f.polls.slice(beforePolls).includes(oldPrediction)).toBe(accepted);
    expect((await f.s.usage.list("local", { jobId: first.id })).items.filter((row) => row.kind === "video")).toHaveLength(2);
    const again = await restarted((await f.s.jobQueue.get(next.id)) as ClaimedJob, nextCtx, new AbortController().signal) as typeof result;
    expect(again.assetId).toBe(result.assetId); expect(again.generationId).toBe(result.generationId);
    expect(f.inputs).toHaveLength(2); expect((await f.s.repository.listGenerations("local")).items).toHaveLength(1);
    const saved = (await f.s.jobQueue.get(next.id))?.checkpoint as { videoPieces: { map: IdentityMap } };
    expect(saved.videoPieces.map.sourceHash).toBe((first.payload as VideoPayload | RecastPayload).identityMap!.sourceHash);
  } finally { await f.close(); }
}, 120_000);
it.each(["video", "recast"] as const)("%s explicitly redoes only the failed piece and keeps completed billing keys", async kind => {
  const f = await fixture(kind);
  try {
    f.setBadOutput();
    const first = (await f.s.jobQueue.claim({ kinds: [kind] }))!;
    const handler = kind === "video" ? createVideoHandler(f.deps) : createRecastHandler(f.deps);
    const context = (job: ClaimedJob) => ({ queue: f.s.jobQueue, heartbeat: (update?: HeartbeatUpdate) => f.s.jobQueue.heartbeat(job.id, job.claimToken, update) });
    let failure: import("@riff/core").RiffError | undefined;
    try { await handler(first, context(first), new AbortController().signal); } catch (error) { failure = error as typeof failure; }
    expect(failure?.code).toBe("invalid_input"); expect(f.inputs).toHaveLength(2);
    await f.s.jobQueue.fail(first.id, first.claimToken, failure!.toJobError(), { retry: false });
    const options = { ownerId: "local", body: { reshoot: first.id, retry: true, groupId: "restart", prompt: "ignored current prompt" }, queue: f.s.jobQueue, repository: f.s.repository, storage: f.s.getStorage(), settings: f.s.settings, secrets: f.s.secrets, gates: f.s.gates, dataDir: f.deps().dataDir, hash: nodeSha256 };
    const child = kind === "video" ? await enqueueVideoJob(options) : await enqueueRecastJob(options);
    expect(child.id).not.toBe(first.id); expect(child.payload.seed).toBe(42); expect(child.payload.prompt).toBe("Walk");
    const next = (await f.s.jobQueue.claim({ kinds: [kind] }))!;
    await handler(next, context(next), new AbortController().signal);
    expect(f.inputs).toHaveLength(3);
    expect((await f.s.usage.list("local", { jobId: first.id })).items.filter((row) => row.kind === "video")).toHaveLength(2);
    expect((await f.s.usage.list("local", { jobId: child.id })).items.filter((row) => row.kind === "video")).toHaveLength(1);
    const saved = (await f.s.jobQueue.get(next.id))?.checkpoint as { videoPieces: { pieces: Record<string, { checked: boolean; history?: unknown[] }> } };
    expect(saved.videoPieces.pieces["0"]!.checked).toBe(true); expect(saved.videoPieces.pieces["1"]!.history).toHaveLength(1);
  } finally { await f.close(); }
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
