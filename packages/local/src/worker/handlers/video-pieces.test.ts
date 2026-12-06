import type { ProviderClient } from "@riff/core";
import { createHash, randomBytes } from "node:crypto";
import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { recastSent, emptyVideoPayload, emptyRecastPayload, planVideoPieces, loadRoleModel, picksForTier, resolveRole, type IdentityMap, type VideoPayload, type RecastPayload } from "@riff/core";
import { createFakeProvider, fakeStillBytes } from "@riff/core/testing";
import { openLocal } from "../../runtime.js";
import { nodeSha256 } from "../../hash.js";
import { mediaProcess } from "../../person-track/cuts.js";
import { readFileChunks, writeObjectFile } from "../../ffmpeg/files.js";
import { probeMedia } from "../../ffmpeg/poster.js";
import { renderVideoPieces } from "./video-pieces.js";
import { createVideoHandler } from "./video.js";
import { startWorker, resetWorkerForTests } from "../loop.js";
import { register, clearHandlers } from "../registry.js";
import { createRecastHandler } from "./recast.js";
vi.mock("../../person-track/tracks.js", () => ({ trackPersons: vi.fn() }));
import { queuedIdentityPayload } from "../../person-track/freeze.js";
import { enqueuePieceRedo } from "../../jobs/piece-redo.js";
import { trackPersons } from "../../person-track/tracks.js";
import { setFaceDetectorForTests } from "../../recast/track.js";
beforeEach(() => {
  setFaceDetectorForTests(async () => []);
  vi.mocked(trackPersons).mockResolvedValue({ version: 1, durationSec: 10, sampleFps: 8, modelHash: "fixture", persons: [] });
});
afterEach(() => setFaceDetectorForTests(null));
it.each([["video", false, 0, 0, false], ["recast", false, 0, 0, false], ["video", true, 0, 0, true], ["recast", true, 0, 0, true], ["video", false, 1, 0, false], ["video", false, 0, 1, false], ["video", false, 0, 0.5, false], ["video", false, 0, 0, true], ["recast", false, 0, 0, true], ["recast", true, 0, 0, true, true], ["recast", false, 0, 0, true, false, true], ["recast", false, 0, 0, true, false, false, true], ["recast", false, 0, 0, true, false, false, true, true], ["recast", false, 0, 0, true, false, false, true, false, true], ["recast", false, 0, 0, true, false, false, false, false, true]] as const)("%s renders or stops 20-second pieces with identity swap=%s source gap=%s output gap=%s people=%s", async (kind, forcedSwap, sourceGap, outputGap, twoPeople, replacementStop: boolean = false, replacementReview: boolean = false, onFal: boolean = false, oneStep: boolean = false, longDirection: boolean = false) => {
  const dataDir = await mkdtemp(join(tmpdir(), "riff-chunk-handler-"));
  let local: ReturnType<typeof openLocal> | undefined;
  try {
    await mkdir(join(dataDir, "files")); await writeFile(join(dataDir, "secret.key"), randomBytes(32));
    const source = join(dataDir, "source.mp4"), output = join(dataDir, "output.mp4");
    await mediaProcess(["-y", "-f", "lavfi", "-i", `color=red:s=64x36:r=16:d=${20 - sourceGap}`, "-f", "lavfi", "-i", `sine=frequency=440:duration=${20 - sourceGap}`, "-shortest", "-c:v", "libx264", "-c:a", "aac", source]);
    await mediaProcess(["-y", "-f", "lavfi", "-i", `color=blue:s=64x36:r=16:d=${10 - outputGap}`, "-c:v", "libx264", output]);
    local = openLocal({ dataDir, start: false }); const s = local;
    s.secrets.set("fal", Buffer.from("fake-token")); s.secrets.set("replicate", Buffer.from("fake-token")); s.settings.set("modelRoles", picksForTier("medium")); s.settings.set("budget", { ...s.settings.getBudget(), perJobCalls: 30 });
    const hash = createHash("sha256"); for await (const bytes of readFileChunks(source)) hash.update(bytes);
    await s.getStorage().put("source.mp4", readFileChunks(source), { contentType: "video/mp4" });
    await s.repository.saveAsset({ id: "ast_source", ownerId: "local", kind: "video", source: "upload", storageKey: "source.mp4", contentType: "video/mp4", bytes: (await stat(source)).size, width: 64, height: 36, durationSec: 20, posterKey: null, createdAt: new Date().toISOString() });
    const map: IdentityMap = { version: 1, sourceAssetId: "ast_source", sourceHash: hash.digest("hex"), analysisKey: "persons/frozen", margin: 0.08, analysis: { version: 1, durationSec: 20, sampleFps: 8, modelHash: "fixture", persons: [] }, characters: [], bindings: [] };
    if (forcedSwap || twoPeople) {
      await mkdir(join(dataDir, "persons/frozen"), { recursive: true }); await writeFile(join(dataDir, "persons/frozen/mask.png"), fakeStillBytes());
      map.analysis.sampleFps = 1;
      for (const [index, id] of ["A", "B"].entries()) {
        await s.getStorage().put(`cast-${id.toLowerCase()}.png`, fakeStillBytes(), { contentType: "image/png" });
        await s.repository.saveAsset({ id: `ast_${id.toLowerCase()}`, ownerId: "local", kind: "image", source: "upload", storageKey: `cast-${id.toLowerCase()}.png`, contentType: "image/png", bytes: fakeStillBytes().length, width: 64, height: 36, durationSec: null, posterKey: null, createdAt: new Date().toISOString() });
        const vector = index === 0 ? [1, 0] : [0, 1];
        map.characters.push({ key: id, name: id, references: [{ source: { type: "asset", id: `ast_${id.toLowerCase()}` }, role: "identity", strength: 1 }], embeddings: [vector, vector, vector] });
        map.bindings.push({ personId: `P${index + 1}`, characterKey: id });
        map.analysis.persons.push({ id: `P${index + 1}`, visibleSec: 20, firstClearX: index ? 0.8 : 0.2, clearFaceArea: 0.1, embeddings: [vector], observations: Array.from({ length: 20 }, (_, tSec) => ({ tSec, box: [index ? 0.62 : 0.08, 0.08, index ? 0.92 : 0.38, 0.92], faceBox: [index ? 0.68 : 0.14, 0.1, index ? 0.86 : 0.32, 0.32], faceArea: 0.03, embedding: vector, clothing: [], mask: "mask.png" })) });
      }
      vi.mocked(trackPersons).mockResolvedValue({ version: 1, durationSec: 10, sampleFps: 1, modelHash: "fixture", persons: map.analysis.persons.map((person, index) => ({ ...person, observations: person.observations.slice(0, 10).map(row => ({ ...row, embedding: forcedSwap ? index ? [1, 0] : [0, 1] : row.embedding })) })) });
    }
    // The Recast model chosen in Settings: Kling Omni on Replicate, or Kling O3 edit on fal.
    const pick = kind === "recast" ? (oneStep ? { provider: "fal" as const, id: "minimax/h3-max/recast", version: null } : onFal ? { provider: "fal" as const, id: "fal-ai/kling-video/o3/standard/video-to-video/edit", version: null } : { provider: "replicate" as const, id: "kwaivgi/kling-v3-omni-video", version: null }) : { provider: "fal" as const, id: "alibaba/wan-3.0/reference-to-video", version: null };
    const listed = await loadRoleModel(createFakeProvider({ kind: pick.provider }), pick);
    const schema = structuredClone(listed.schema!);
    // Explicit optional-frame schema exercises chaining without changing the real pin fixture.
    if (kind === "video") schema.components!.schemas!.Input!.properties!.start_image = { type: "string", format: "uri" };
    const base = createFakeProvider({ kind: pick.provider, schemas: { [pick.id]: schema } }); const inputs: Record<string, unknown>[] = [];
    const client = { ...base, submit: async (body: Parameters<typeof base.submit>[0], signal?: AbortSignal) => { inputs.push(body.input); return base.submit(body, signal); }, streamUrl: async () => ({ body: readFileChunks(output), contentType: "video/mp4" }) };
    const model = await loadRoleModel(client, pick);
    const piecePlan = planVideoPieces({ durationSec: 20, caps: { ...model.caps, sourceClip: { ...model.caps.sourceClip, max: 10, totalMax: 10 } }, hasSource: true });
    const common = { references: map.characters.flatMap(character => character.references), prompt: longDirection ? "Walk slowly. ".repeat(190).trim() : replacementStop ? "Walk [replacement-stop]" : replacementReview ? "Walk [qa-fail]" : "Walk", durationSec: 20, resolution: "480p", faceModel: pick, piecePlan, identityMap: map, seed: 42 };
    const payload: VideoPayload | RecastPayload = kind === "video" ? { ...emptyVideoPayload(), ...common, motionGuide: { clipAssetId: "ast_source", mode: "fast" } } : { ...emptyRecastPayload(), ...common, mode: "swap", replaceRole: "outfit", sourceAssetId: "ast_source", motionGuide: "advanced", keepAnyway: true, ...(replacementStop ? { audioExport: "full" as const } : {}) };
    if (forcedSwap || twoPeople) await writeFile(join(dataDir, "persons/frozen/persons.json"), JSON.stringify({ ...map.analysis, sourceHash: map.sourceHash }));
    const queued = await s.jobQueue.enqueue({ ownerId: "local", kind, payload: queuedIdentityPayload(payload) });
    const recastHold = kind === "recast" && replacementStop;
    const shouldFail = (forcedSwap && kind !== "recast") || sourceGap || outputGap > 0.5;
    const claimed = shouldFail ? null : (await s.jobQueue.claim({ kinds: [kind] }))!;
    const helpers = { fal: createFakeProvider({ kind: "fal" }), replicate: createFakeProvider({ kind: "replicate" }) };
    const deps = { queue: s.jobQueue, settings: s.settings, secrets: s.secrets, storage: s.getStorage(), artifacts: s.getArtifacts(), repository: s.repository, usage: s.usage, gates: s.gates, ledger: s.ledger, log: s.log, dataDir, clock: { now: () => Date.now() }, hash: nodeSha256, sleep: async () => {}, clientFor: ({ role }: { role: import("@riff/core").ModelRole }) => {
      const resolved = resolveRole(s.settings.getModelRoles(), role);
      if (role === "videoPreview" || role === "videoFinal") return { client, pick: resolved };
      return { client: (helpers as Record<string, ProviderClient>)[resolved.provider]!, pick: resolved };
    } };
    const ctx = { queue: s.jobQueue, heartbeat: (update?: import("@riff/core").HeartbeatUpdate) => s.jobQueue.heartbeat(queued.id, claimed!.claimToken, update) };
    const handler = kind === "video" ? createVideoHandler(() => deps) : createRecastHandler(() => deps);
    if (shouldFail) {
      register(kind, handler);
      let finish!: (job: import("@riff/core").Job) => void;
      const terminal = new Promise<import("@riff/core").Job>(resolve => { finish = resolve; });
      const worker = startWorker({ queue: s.jobQueue, handleSignals: false, log: () => {}, onJobTerminal: finish });
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const failed = await Promise.race([terminal, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("Worker did not finish")), 20_000); })]);
        expect(failed.status).toBe("failed"); expect(failed.error?.message).toMatch(forcedSwap ? /P1 crossed/ : sourceGap ? /source cannot cover/ : /0.5 s/);
        expect(inputs).toHaveLength(sourceGap ? 0 : 1);
        const usage = (await s.usage.list("local", { jobId: queued.id })).items;
        if (sourceGap) expect(usage).toHaveLength(0);
        else if (kind === "recast") expect(usage.filter((row) => row.kind === "video")).toHaveLength(1);
        else expect(usage).toHaveLength(1);
      } finally { clearTimeout(timer); await worker.stop(); resetWorkerForTests(); clearHandlers(); }
      return;
    }
    if (longDirection) {
      // Riff's own lines come first, so a direction with no room beside them is refused when the take starts: in the
      // person's terms, with the figure that does fit, before any paid step and before anything is sent.
      await expect(handler(claimed!, ctx, new AbortController().signal)).rejects.toMatchObject({ code: "invalid_input", message: expect.stringMatching(/^The direction is \d+ characters too long for this clip\.$/), hint: expect.stringMatching(/^Shorten it to \d+ characters or fewer\.$/) });
      expect(inputs).toHaveLength(0);
      expect((await s.usage.list("local", { jobId: queued.id })).items).toHaveLength(0);
      return;
    }
    const result = await handler(claimed!, ctx, new AbortController().signal) as { assetId: string; needsYou?: boolean; draftSha256?: string | null; qualityHold?: { kind: string } | null; qualityWarnings?: Array<{ kind: string }> };
    if (recastHold) {
      expect(result.needsYou).toBe(true);
      expect(result.draftSha256 ?? null).toBeNull();
      expect(result.qualityHold?.kind).toBe("appearance");
      expect(inputs.filter(input => input.duration === 10)).toHaveLength(1);
      const held = await s.repository.getAsset(result.assetId);
      expect(held?.durationSec).toBeLessThan(20);
      expect(held?.name).toMatch(/^Recast partial · source 0\.00–/);
      const preview = join(dataDir, "held-preview.mp4");
      await writeObjectFile(s.getStorage(), held!.storageKey, preview);
      expect((await probeMedia(preview)).hasAudio).toBe(true);
      // "Continue anyway": the held piece is kept as it is, the next piece is made, and the run does not stop on the
      // kept piece again. Here every piece scores under the minimum, so the run stops on the next one, which is kept too.
      let prior = await s.jobQueue.complete(queued.id, claimed!.claimToken, result);
      // The take keeps the words sent for the piece and each shot's score, and gives no link away.
      const sent = recastSent(prior.checkpoint)!;
      expect(sent.pieces[0]).toMatchObject({ piece: 1, check: { state: "stop" } });
      expect(sent.pieces[0]!.words).toBe(inputs.find(input => input.duration === 10)!.prompt);
      expect(sent.pieces[0]!.check!.shots.length).toBeGreaterThan(0);
      expect(sent.pieces[0]!.pictures).toBeGreaterThan(0);
      expect(JSON.stringify(sent)).not.toMatch(/https?:/);
      await expect(enqueuePieceRedo({ prior: { ...prior, result: { ...(prior.result as object), qualityHold: null } }, ownerId: "local", queue: s.jobQueue, accept: true })).resolves.toBeNull();
      const rounds: Array<{ hold: number | null; accepted: number[]; made: number }> = [];
      for (let round = 0; round < 2; round += 1) {
        const next = (await enqueuePieceRedo({ prior, ownerId: "local", queue: s.jobQueue, accept: true }))!;
        const taken = (await s.jobQueue.claim({ kinds: [kind] }))!;
        expect(taken.id).toBe(next.id);
        const again = await handler(taken, { queue: s.jobQueue, heartbeat: (update?: import("@riff/core").HeartbeatUpdate) => s.jobQueue.heartbeat(next.id, taken.claimToken, update) }, new AbortController().signal) as import("@riff/core").RecastResult;
        rounds.push({ hold: again.qualityHold?.pieceIndex ?? null, accepted: (again.qualityWarnings ?? []).filter(warning => warning.accepted).map(warning => warning.pieceIndex!), made: inputs.filter(input => input.duration === 10).length });
        prior = await s.jobQueue.complete(next.id, taken.claimToken, again);
        if (round === 1) { expect(again.needsYou).toBe(false); expect(again.draftSha256).toBeTruthy(); }
      }
      // Round one makes only piece two and stops on it; round two makes nothing, keeps both, and finishes the draft.
      expect(rounds).toEqual([{ hold: 1, accepted: [], made: 2 }, { hold: null, accepted: [0, 1], made: 2 }]);
      expect((prior.payload as RecastPayload).acceptedPieces).toEqual([0, 1]);
      return;
    }
    if (kind === "recast" && forcedSwap) {
      expect(result.needsYou).toBe(false);
      expect(result.draftSha256).toBeTruthy();
      expect(result.qualityWarnings?.some(warning => warning.kind === "identity_mismatch")).toBe(true);
    }
    if (replacementReview) {
      expect(result.needsYou).toBe(false);
      expect(result.draftSha256).toBeTruthy();
      expect(result.qualityWarnings?.some(warning => warning.kind === "appearance")).toBe(true);
    }
    if (oneStep) {
      // The one-step recast: the clip and one photo for each person go, with plain words on who becomes whom; no guide words,
      // no depth, mask or description call. The sound steps, the pieces and the check on every piece still run.
      const sent = inputs.filter(input => typeof input.video_url === "string" && Array.isArray(input.reference_image_urls));
      expect(sent).toHaveLength(2);
      for (const input of sent) {
        expect(input.reference_image_urls).toHaveLength(2);
        expect(input.resolution).toBe("768P");
        expect(String(input.prompt)).toMatch(/^Walk\nPhoto 1 is [AB]; Photo 2 is [AB]\./);
        expect(String(input.prompt)).toContain("Replace only these people; everyone else stays exactly as in the clip.");
        expect(String(input.prompt)).not.toMatch(/guide|depth|<<<|@Video|Timing:/i);
        expect(Object.keys(input).sort()).toEqual(["prompt", "reference_image_urls", "resolution", "seed", "video_url"]);
      }
      const kinds = (await s.usage.list("local", {})).items.map(row => row.kind);
      expect(kinds.filter(kind => kind === "video")).toHaveLength(2);
      for (const skipped of ["depth", "segment", "describe"]) expect(kinds, skipped).not.toContain(skipped);
      expect(kinds).toContain("stem");
      expect(result.needsYou).toBe(false);
      expect(result.draftSha256).toBeTruthy();
      return;
    }
    if (onFal) {
      // On fal's edit endpoint: two pieces, each sent its guide clip as the video to edit, the cast as elements named in the
      // words, the source's sound off and no sound input. The endpoint lists no length or shape, so none is sent.
      const sent = inputs.filter(input => typeof input.video_url === "string");
      expect(sent).toHaveLength(2);
      for (const input of sent) {
        expect(input.keep_audio).toBe(false);
        expect(String(input.video_url)).toContain("guide");
        expect(Object.keys(input).filter(key => /audio/i.test(key))).toEqual(["keep_audio"]);
        expect(input.duration).toBeUndefined();
        expect(String(input.prompt)).toMatch(/@Video1/);
        expect(String(input.prompt)).not.toMatch(/<<<(?:video|image)_/);
      }
      const usage = (await s.usage.list("local", {})).items.filter(row => row.kind === "video");
      expect(usage.map(row => row.model)).toEqual(["fal-ai/kling-video/o3/standard/video-to-video/edit", "fal-ai/kling-video/o3/standard/video-to-video/edit"]);
      return;
    }
    const pieceInputs = inputs.filter(input => input.duration === 10);
    expect(pieceInputs).toHaveLength(2); expect(pieceInputs.map(input => input.duration)).toEqual([10, 10]);
    expect(pieceInputs.map(input => input.seed)).toEqual([42, 42]);
    if (kind === "video") expect(pieceInputs[0]!.prompt).toBe(pieceInputs[1]!.prompt);
    else expect(String(pieceInputs[0]!.prompt).split("\n\n")[0]).toBe(String(pieceInputs[1]!.prompt).split("\n\n")[0]);
    if (kind === "video") { expect(pieceInputs[0]!.start_image).toBeUndefined(); expect(pieceInputs[1]!.start_image).toContain("last-0"); }
    expect(pieceInputs.every(input => kind === "recast" ? typeof input.reference_video === "string" : Array.isArray(input.reference_video_urls) && input.reference_video_urls.length === 1)).toBe(true);
    if (kind === "recast") {
      expect(JSON.stringify(pieceInputs)).not.toMatch(/source\.mp4|pieces-source|prepared\.mp4|vocals-pitched/);
      expect(pieceInputs.every(input => JSON.stringify(input.reference_video).includes("guide"))).toBe(true);
    }
    const asset = await s.repository.getAsset(result.assetId);
    expect(asset?.durationSec).toBeCloseTo(20, 1);
    if (kind === "recast") expect(asset?.posterKey).toBeTruthy();
    const usage = (await s.usage.list("local", { jobId: queued.id })).items;
    expect(usage.filter(row => row.kind === "video")).toHaveLength(2);
    if (kind === "recast") {
      expect(usage.some(row => row.kind === "stem")).toBe(true);
      expect(usage.some(row => row.kind === "depth")).toBe(true);
    } else {
      expect(usage).toHaveLength(2);
    }
    expect((await probeMedia(output)).durationSec).toBe(10 - outputGap);
    if (replacementReview) {
      await s.jobQueue.complete(claimed!.id, claimed!.claimToken, result);
      const frozen = await s.jobQueue.get(claimed!.id);
      await s.jobQueue.enqueue({ ownerId: "local", kind: "recast", payload: queuedIdentityPayload({ ...frozen!.payload as RecastPayload, pieceResumeFrom: claimed!.id }), idempotencyKey: "explicit-review-reshoot" });
      const redo = await s.jobQueue.claim({ kinds: ["recast"] });
      await handler(redo!, { queue: s.jobQueue, heartbeat: update => s.jobQueue.heartbeat(redo!.id, redo!.claimToken, update) }, new AbortController().signal);
      expect(inputs.filter(input => input.duration === 10)).toHaveLength(4);
    }
  } finally { local?.db.close(); await rm(dataDir, { recursive: true, force: true }); }
}, 300_000);

it("rejects a seedless piece model before any reservation or submit", async () => {
  const reserve = vi.fn(), submit = vi.fn();
  const opts = { deps: { ledger: { reserve } }, job: {}, ctx: {}, signal: new AbortController().signal, seed: 42, quality: "draft", recast: false, model: { schema: { components: { schemas: { Input: { properties: { prompt: { type: "string" } } } } } } }, client: { submit } } as unknown as Parameters<typeof renderVideoPieces>[0];
  await expect(renderVideoPieces(opts)).rejects.toMatchObject({ code: "invalid_input", message: expect.stringMatching(/fixed seed/) });
  expect(reserve).not.toHaveBeenCalled(); expect(submit).not.toHaveBeenCalled();
});

it("lets Recast start seedless pieces and only stops on a missing guide", async () => {
  const reserve = vi.fn(), submit = vi.fn();
  const map = { version: 1, sourceAssetId: "", sourceHash: "", analysisKey: "", margin: 0, analysis: { version: 1, durationSec: 4, sampleFps: 1, modelHash: "", persons: [] }, characters: [], bindings: [] };
  const opts = {
    recast: true, seed: null, quality: "draft", map, plan: { pieces: [{}] }, references: [], prompt: "Walk", resolution: "480p",
    model: { schema: { components: { schemas: { Input: { properties: { prompt: { type: "string" } } } } } } }, client: { submit },
    job: { id: "job_1" }, tmp: "/tmp/riff-seedless-recast",
    deps: { ledger: { reserve }, dataDir: "/tmp", queue: { get: async () => ({ checkpoint: {} }) } },
    ctx: { heartbeat: async () => ({ cancelRequested: false }) },
    signal: new AbortController().signal,
  } as unknown as Parameters<typeof renderVideoPieces>[0];
  await expect(renderVideoPieces(opts)).rejects.toMatchObject({ code: "invalid_input", message: expect.stringMatching(/motion guide was not found/) });
  expect(submit).not.toHaveBeenCalled();
});

// Piece/audio recovery uses a recorded empty mesh; real landmarker sampling has its own contracts.
vi.mock("../../recast/track.js", async importOriginal => ({
  ...await importOriginal<typeof import("../../recast/track.js")>(),
  trackPrepared: async ({ tmp }: { tmp: string }) => {
    const landmarksPath = join(tmp, "landmarks.json");
    await writeFile(landmarksPath, JSON.stringify({ samples: [] }));
    return { faceCount: 0, lostAtSec: null, landmarksPath, samples: [] };
  },
}));
