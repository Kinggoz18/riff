import { createHash } from "node:crypto";
import { mkdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { assertInputFits, estimateVideoCall, listedRateFromRaw, inputVideoRateListed, videoInputSecondsBilled, compactIdentityMap, checkPieceIdentities, checkRecastPieceIdentities, recastCheckMap, recastIdentityHold, RECAST_CHECK_VERSION, assignStartImage, inputProps, readPaidCheckpoint, RiffError, runPaid, type Artifact, type ArtifactStore, type CatalogModel, type ClaimedJob, type Clock, type IdentityMap, type JobQueue, type Json, type ModelRole, type PaidCheckpoint, type PaidResult, type ProviderClient, type RecastQualityHold, type ReferenceUse, type Repository, type RolePick, type Storage, type UsageMeter, type VideoPieces } from "@riff/core";
import type { SettingsStore } from "../../settings/settings-store.js";
import type { Ledger } from "../../ledger/reservations.js";
import type { AgentLog } from "../../ledger/agent-log.js";
import type { WorkerCtx } from "../registry.js";
import { assetLink } from "./input-urls.js";
import { preparePiecePacket, buildPieceInput, type PiecePacket } from "../../person-track/requests.js";
import { cutVideoPiece, mediaProcess } from "../../person-track/cuts.js";
import { putObjectFile, readFileChunks, writeObjectFile } from "../../ffmpeg/files.js";
import { extractContinuationFrame, probeMedia } from "../../ffmpeg/poster.js";
import { hydrateIdentityMap } from "../../person-track/freeze.js";
import { trackPersons } from "../../person-track/tracks.js";
import { prepareGeneratedPiece } from "../../ffmpeg/stitch.js";
import { stitchGeneratedPieces } from "../../jobs/stitch-api.js";
import { paidWithEstimate, recordCharge } from "../../usage/record.js";
export type PieceState = { replacementReview?: import("@riff/core").RecastReplacementReview; billingJobId?: string; retryMode?: "redo" | "collect"; history?: Array<Omit<PieceState, "history">>; paid?: PaidCheckpoint; sha?: string; checked?: boolean; identityCheckVersion?: number; costMicroUsd?: number; costSource?: "reported" | "not_reported"; input?: Json; identityCheck?: import("@riff/core").IdentityCheck; analysisKey?: string; failure?: string };
export type PieceCheckpoint = { hash: string; map: IdentityMap; plan: VideoPieces; pieces: Record<string, PieceState>; joinedSha?: string };
export type PieceDeps = { queue: JobQueue; storage: Storage; artifacts: ArtifactStore; repository: Repository; settings: SettingsStore; ledger: Ledger; log: AgentLog; usage: UsageMeter; dataDir: string; clock: Clock; sleep?: (ms: number, signal?: AbortSignal) => Promise<void> };
export type PieceRenderResult = { art: Artifact; costMicroUsd: number; costSource: "reported" | "not_reported"; qualityHold?: RecastQualityHold | null; pieceIndex?: number; durationSec?: number; pieceStartSec?: number; previewPath?: string; qualityWarnings?: RecastQualityHold[] };
function holdFromCheck(check: import("@riff/core").IdentityCheck | undefined, piece: { index: number; durationSec: number }): RecastQualityHold | null {
  const decision = recastIdentityHold(check ?? { seen: [], tails: [], originals: [] });
  if (!decision) return null;
  const kind = decision.status === "mismatch" ? "identity_mismatch" : decision.status === "uncertain" ? "identity_uncertain" : decision.status === "duplicate" ? "identity_duplicate" : "partial";
  return { kind, message: decision.message, hint: decision.hint, pieceIndex: piece.index, durationSec: piece.durationSec, checkerVersion: decision.checkerVersion };
}
export async function renderVideoPieces(opts: { /** Pieces kept under the minimum on the person's word: no stop on them, and nothing made so far is made again. */ acceptedPieces?: readonly number[]; deps: PieceDeps; job: ClaimedJob; ctx: WorkerCtx; signal: AbortSignal; map: IdentityMap; plan: VideoPieces; references: ReferenceUse[]; prompt: string; seed: number | null; resolution: string; aspectRatio: string; quality: "draft" | "final"; recast: boolean; motionGuide?: import("@riff/core").RecastMotionGuide; guidePath?: string; model: CatalogModel; pick: RolePick; client: ProviderClient; projectId: string | null; tmp: string; reviewReplacement?: (path: string, piece: import("@riff/core").VideoPiece, sha: string) => Promise<import("@riff/core").RecastReplacementReview>; start?: string; end?: string; resumeFrom?: string; lookLines?: readonly string[]; sceneIsRiffs?: boolean; mode?: import("@riff/core").RecastMode; replaceRole?: import("@riff/core").RecastReplaceRole }): Promise<PieceRenderResult> {
  const { deps, job, ctx, signal } = opts;
  const role: ModelRole = opts.quality === "final" ? "videoFinal" : "videoPreview";
  if (!opts.recast && (opts.seed === null || !("seed" in inputProps(opts.model.schema)))) throw new RiffError("invalid_input", "This model cannot keep a fixed seed across pieces.", "Choose another model.");
  opts = { ...opts, map: await hydrateIdentityMap(opts.map, deps.dataDir) };

  const hash = createHash("sha256").update(JSON.stringify({ map: compactIdentityMap(opts.map), plan: opts.plan, references: opts.references, prompt: opts.prompt, seed: opts.seed, pick: opts.pick, resolution: opts.resolution, quality: opts.quality })).digest("hex");
  const read = async () => (await deps.queue.get(job.id))?.checkpoint as Record<string, unknown> | null;
  let checkpoint = (await read())?.videoPieces as PieceCheckpoint | undefined;
  if (checkpoint && checkpoint.hash !== hash) throw new RiffError("invalid_input", "The frozen video inputs changed.", "Start a new take.");
  if (!checkpoint && opts.resumeFrom) {
    const prior = await deps.queue.get(opts.resumeFrom);
    const inherited = (prior?.checkpoint as { videoPieces?: PieceCheckpoint } | null)?.videoPieces;
    if (!prior || prior.ownerId !== job.ownerId || prior.kind !== job.kind || !inherited || inherited.hash !== hash) throw new RiffError("invalid_input", "The saved pieces do not match these frozen inputs.", "Start a new take.");
    checkpoint = JSON.parse(JSON.stringify(inherited)) as PieceCheckpoint;
    for (const [index, row] of Object.entries(checkpoint.pieces)) {
      row.billingJobId ??= prior.id;
      const held = opts.recast && row.identityCheck?.decision && row.identityCheck.decision.status !== "pass";
      // "Continue anyway" keeps every piece made so far as it is; only a piece that never finished is made.
      if ((!opts.acceptedPieces?.length && (held || (row.replacementReview && row.replacementReview.state !== "pass"))) || (!row.checked && (row.retryMode === "redo" || (row.sha && prior.error?.hint === "Reshoot this piece.")))) {
        const { history = [], ...attempt } = row;
        checkpoint.pieces[index] = { history: [...history, attempt] };
        delete checkpoint.joinedSha;
      }
    }
  }
  checkpoint ??= { hash, map: compactIdentityMap(opts.map), plan: opts.plan, pieces: {} };
  if (opts.recast) for (const row of Object.values(checkpoint.pieces)) {
    if (row.identityCheckVersion !== RECAST_CHECK_VERSION || (opts.reviewReplacement && !row.replacementReview)) {
      row.checked = false;
      delete checkpoint.joinedSha;
    }
  }
  const save = async () => {
    const hb = await ctx.heartbeat({ checkpoint: JSON.parse(JSON.stringify({ ...await read(), videoPieces: checkpoint })), progress: { fraction: Object.values(checkpoint!.pieces).filter(piece => piece.checked).length / opts.plan.pieces.length * 0.9, label: "Rendering", etaSec: null } });
    if (hb.cancelRequested) throw new RiffError("cancelled", "This job was cancelled.", "Start a new take.");
  };
  await save();
  if (checkpoint.joinedSha) {
    const art = await deps.artifacts.get(checkpoint.joinedSha);
    if (art) return { art, qualityWarnings: opts.plan.pieces.flatMap(piece => { const row = checkpoint!.pieces[String(piece.index)]; const hold = holdFromCheck(row?.identityCheck, piece); const review = row?.replacementReview; return [...(hold ? [hold] : []), ...(review?.state === "review" ? [{ kind: "appearance" as const, message: review.message, hint: "Review this take or reshoot.", pieceIndex: piece.index, durationSec: piece.durationSec, checkerVersion: RECAST_CHECK_VERSION }] : []), ...(review?.state === "stop" && opts.acceptedPieces?.includes(piece.index) ? [{ kind: "appearance" as const, message: review.message, hint: "You kept this piece below the minimum. Reshoot it if it shows the wrong person or look.", pieceIndex: piece.index, durationSec: piece.durationSec, checkerVersion: RECAST_CHECK_VERSION, accepted: true as const }] : [])]; }), ...pieceTotals(checkpoint) };
  }
  await mkdir(opts.tmp, { recursive: true });
  let sourcePath: string | undefined;
  let originalPath: string | undefined;
  let cutPath: string | undefined;
  if (opts.recast) {
    if (!opts.guidePath) throw new RiffError("invalid_input", "The motion guide was not found.", "Run a new draft.");
    cutPath = opts.guidePath;
  }
  if (opts.map.sourceAssetId) {
    const source = await deps.repository.getAsset(opts.map.sourceAssetId);
    if (!source || source.ownerId !== job.ownerId) throw new RiffError("invalid_input", "The frozen source was not found.", "Start a new take.");
    sourcePath = join(opts.tmp, "pieces-source.mp4"); await writeObjectFile(deps.storage, source.storageKey, sourcePath);
    const sourceHash = createHash("sha256"); for await (const bytes of readFileChunks(sourcePath)) sourceHash.update(bytes);
    if (sourceHash.digest("hex") !== opts.map.sourceHash) throw new RiffError("invalid_input", "The frozen source changed.", "Start a new take.");
    if (!opts.recast) {
      const sourceProbe = await probeMedia(sourcePath);
      const sourceDuration = sourceProbe.videoDurationSec ?? sourceProbe.durationSec;
      if (sourceDuration === null || opts.plan.durationSec - sourceDuration > 0.5 + 0.000001) throw new RiffError("invalid_input", `The source cannot cover ${opts.plan.durationSec} s; it has ${sourceDuration ?? 0} s of picture.`, "Use a longer source clip.");
      originalPath = sourcePath;
      const gap = Math.max(0, opts.plan.durationSec - sourceDuration);
      if (gap) {
        const heldPath = join(opts.tmp, "pieces-source-held.mp4");
        await mediaProcess(["-y", "-i", sourcePath, "-map", "0:v:0", "-map", "0:a?", "-vf", `tpad=stop_mode=clone:stop_duration=${gap}`, "-t", String(opts.plan.durationSec), "-c:v", "libx264", "-c:a", "aac", heldPath], signal);
        sourcePath = heldPath;
        const step = 1 / opts.map.analysis.sampleFps;
        opts.map = { ...opts.map, analysis: { ...opts.map.analysis, persons: opts.map.analysis.persons.map(person => {
          const last = person.observations.at(-1);
          const observations = [...person.observations];
          if (last && last.tSec >= sourceDuration - step * 1.5) for (let time = last.tSec + step; time < opts.plan.durationSec; time += step) observations.push({ ...last, tSec: time });
          return { ...person, observations };
        }) } };
      }
      cutPath = sourcePath;
    }
  }
  const prepared: Array<{ packet: PiecePacket; source?: import("@riff/core").VideoSource }> = [];
  // Check every piece's input shape and actual source bytes before the first paid call.
  for (const piece of opts.plan.pieces) {
    const sourcePiecePath = cutPath ? join(opts.tmp, `${opts.recast ? "guide" : "source"}-${piece.index}.mp4`) : undefined;
    if (sourcePiecePath) await cutVideoPiece(cutPath!, sourcePiecePath, piece.startSec, piece.durationSec, signal);
    const probe = sourcePiecePath ? await probeMedia(sourcePiecePath) : undefined;
    const source = probe ? { durationSec: probe.durationSec ?? piece.durationSec, bytes: (await stat(sourcePiecePath!)).size, width: probe.width, height: probe.height, fps: probe.fps } : undefined;
    const packet = await preparePiecePacket({ ...opts, piece, sourcePath, sourcePiecePath, repository: deps.repository, storage: deps.storage, dataDir: deps.dataDir, jobId: job.id, recast: opts.recast });
    buildPieceInput({ ...opts, packet, source, start: piece.index === 0 ? opts.start : undefined, end: piece.index === opts.plan.pieces.length - 1 ? opts.end : undefined });
    prepared.push({ packet, source });
  }
  const qualityWarnings: RecastQualityHold[] = [];
  let previousLast: string | undefined;
  const outputs: string[] = [];
  for (const preparedPiece of prepared) {
    let packet = preparedPiece.packet;
    const source = preparedPiece.source;
    signal.throwIfAborted();
    const index = String(packet.piece.index);
    const row = checkpoint.pieces[index] ??= {};
    const path = join(opts.tmp, `output-${index}.mp4`);
    const analysisPath = join(opts.tmp, `check-${index}.mp4`);
    let art = row.sha ? await deps.artifacts.get(row.sha) : null;
    if (!art) {
      packet = await preparePiecePacket({ ...opts, piece: packet.piece, sourcePath, sourcePiecePath: cutPath ? join(opts.tmp, `${opts.recast ? "guide" : "source"}-${packet.piece.index}.mp4`) : undefined, repository: deps.repository, storage: deps.storage, dataDir: deps.dataDir, jobId: job.id, recast: opts.recast });
      row.billingJobId ??= job.id;
      const hasStart = assignStartImage({}, inputProps(opts.model.schema), "probe") !== null;
      const input = buildPieceInput({ ...opts, packet, source, start: packet.piece.index === 0 ? opts.start : hasStart ? previousLast : undefined, end: packet.piece.index === opts.plan.pieces.length - 1 ? opts.end : undefined });
      assertInputFits(opts.model.schema, input);
      row.input = input; await save();
      const billing = videoInputSecondsBilled(opts.model.schema);
      const upToMicroUsd = estimateVideoCall(opts.model, { durationSec: packet.piece.callSec, inputDurationSec: source?.durationSec ?? 0, billsInput: billing, resolution: opts.resolution, generateAudio: false, mode: "reference", referenceImages: packet.slots.length });
      let result: PaidResult;
      try { result = await runPaid({ jobId: job.id, projectId: opts.projectId, role, inputs: input }, {
        startedAt: deps.clock.now(), timeoutMs: job.timeoutMs, now: () => deps.clock.now(), sleep: deps.sleep ?? ((ms, signal) => delay(ms, undefined, { signal })),
        submit: requestId => opts.client.submit({ model: opts.pick.id, version: opts.model.versionId ?? opts.pick.id, input: input as Record<string, unknown>, route: packet.slots.length || packet.sourceUrl || packet.guideUrl ? "visual" : "standard", idempotencyKey: requestId, outputShape: { durationSec: packet.piece.callSec } }, signal),
        get: (id, urls, getSignal) => opts.client.getPrediction(id, getSignal ?? signal, urls), cancel: (id, urls, cancelSignal) => opts.client.cancelPrediction(id, cancelSignal ?? AbortSignal.timeout(15_000), urls),
        checkpoint: async () => readPaidCheckpoint(row.paid), saveCheckpoint: async paid => { row.paid = paid; await save(); },
        reserve: async () => ({ id: (await deps.ledger.reserve({ jobId: job.id, projectId: opts.projectId, caps: deps.settings.getBudget(), provider: opts.pick.provider, upToMicroUsd })).id }),
        settle: async (id, cost, predictionId) => { await deps.ledger.settle(id, cost, predictionId); }, release: async id => { await deps.ledger.release(id); },
        log: async entry => { deps.log.append({ jobId: job.id, projectId: opts.projectId, actor: "runner", action: entry.action, stage: role, detail: entry.detail ?? {} }); },
        streamOutputs: async urls => {
          const url = urls[0]; if (!url) throw new RiffError("invalid_input", "The model returned no clip.", "Reshoot this take.");
          const got = await opts.client.streamUrl(url, signal);
          art = await deps.artifacts.put(got.body, { kind: "video", contentType: got.contentType || "video/mp4", inputs: input, jobId: job.id, projectId: opts.projectId, quality: opts.quality });
          row.sha = art.sha256; await save();
          return [{ key: art.storageKey, bytes: art.bytes, contentType: art.contentType }];
        },
      }, signal); }
      catch (error) { row.failure = error instanceof Error ? error.message : "The piece did not finish."; row.retryMode = error instanceof RiffError && ["provider_rejected", "likeness_rejected"].includes(error.code) ? "redo" : "collect"; await save(); throw error; }
      row.costMicroUsd = result.costMicroUsd; row.costSource = result.costSource;
      const listed = listedRateFromRaw(opts.pick.id, opts.model.rates, opts.resolution);
      const entry = paidWithEstimate({ userId: job.ownerId, jobId: row.billingJobId, role, pick: opts.pick, result, modelRates: opts.model.rates, units: packet.piece.callSec, unit: "second" });
      entry.estimateMicroUsd = upToMicroUsd;
      if (listed.unit === "second") { entry.unit = "second"; entry.units = packet.piece.callSec + ((billing || inputVideoRateListed(opts.model.rates)) ? source?.durationSec ?? 0 : 0); }
      await recordCharge(deps.usage, entry);
      await save();
    }
    if (!art) throw new RiffError("internal", "The clip could not be saved.", "Reshoot this take.");
    await writeObjectFile(deps.storage, art.storageKey, path);
    if (!row.checked) {
      try {
      await prepareGeneratedPiece(path, analysisPath, packet.piece.durationSec, signal);
      const analysisKey = `persons/output-${art.sha256}-${packet.piece.durationSec.toFixed(6)}`;
      const analysis = await trackPersons({ path: analysisPath, directory: join(deps.dataDir, analysisKey), dataDir: deps.dataDir, sourceHash: `${art.sha256}:${packet.piece.durationSec}`, signal, recast: opts.recast });
      row.analysisKey = analysisKey; await save();
      row.identityCheck = opts.recast
        ? checkRecastPieceIdentities(recastCheckMap(opts.map, opts.mode, opts.replaceRole), packet.piece, analysis, checkpoint.pieces[String(packet.piece.index - 1)]?.identityCheck)
        : checkPieceIdentities(opts.map, packet.piece, analysis, checkpoint.pieces[String(packet.piece.index - 1)]?.identityCheck);
      if (opts.recast && recastCheckMap(opts.map, opts.mode, opts.replaceRole) !== opts.map && row.identityCheck.decision?.status === "mismatch") row.identityCheck.decision.message = "An original subject changed identity unexpectedly.";
      } catch (error) { row.failure = error instanceof Error ? error.message : "A person could not be matched."; row.retryMode = error instanceof RiffError && error.code === "invalid_input" ? "redo" : "collect"; await save(); throw error; }
      delete row.failure; delete row.retryMode;
      if (opts.recast) row.identityCheckVersion = RECAST_CHECK_VERSION;
      row.checked = true; await save();
    } else { await prepareGeneratedPiece(path, analysisPath, packet.piece.durationSec, signal); }
    if (opts.recast) {
      const hold = holdFromCheck(row.identityCheck, packet.piece);
      if (opts.quality === "draft" && opts.reviewReplacement) {
        if (!row.replacementReview) { row.replacementReview = await opts.reviewReplacement(analysisPath, packet.piece, art.sha256); await save(); }
        const review = row.replacementReview;
        const warning: RecastQualityHold = { kind: "appearance", message: review.message, hint: "Review this take or reshoot.", pieceIndex: packet.piece.index, durationSec: packet.piece.durationSec, checkerVersion: RECAST_CHECK_VERSION };
        const accepted = review.state === "stop" && opts.acceptedPieces?.includes(packet.piece.index) === true;
        if (accepted) qualityWarnings.push({ ...warning, hint: "You kept this piece below the minimum. Reshoot it if it shows the wrong person or look.", accepted: true });
        else if (review.state === "stop") return { art, previewPath: analysisPath, qualityHold: warning, pieceIndex: packet.piece.index, durationSec: packet.piece.durationSec, pieceStartSec: packet.piece.startSec, ...pieceTotals(checkpoint) };
        if (review.state === "review") qualityWarnings.push(warning);
      }
      if (hold && opts.quality === "draft") qualityWarnings.push(hold);
      if (hold && opts.quality !== "draft") return { art, previewPath: analysisPath, qualityHold: hold, pieceIndex: packet.piece.index, durationSec: packet.piece.durationSec, pieceStartSec: packet.piece.startSec, ...pieceTotals(checkpoint) };
    }
    const last = join(opts.tmp, `last-${index}.png`);
    const next = opts.plan.pieces.find(piece => piece.index === packet.piece.index + 1);
    previousLast = undefined;
    if (next && !qualityWarnings.some((warning) => warning.pieceIndex === packet.piece.index) && await extractContinuationFrame(analysisPath, last, packet.piece, next)) {
      const key = `tmp/${job.id.toLowerCase()}/last-${index}.png`; await putObjectFile(deps.storage, key, last, "image/png");
      previousLast = await assetLink({ storage: deps.storage, storageKey: key, assetId: `last-${index}` });
    }
    outputs.push(analysisPath);
  }
  const joined = join(opts.tmp, "pieces-joined.mp4");
  await stitchGeneratedPieces({ inputs: outputs, pieces: opts.plan.pieces, output: joined, originalPath: opts.recast ? undefined : originalPath, signal });
  const art = await deps.artifacts.put(readFileChunks(joined), { kind: "video", contentType: "video/mp4", inputs: { pieces: opts.plan as unknown as Json, mapHash: hash }, jobId: job.id, projectId: opts.projectId, quality: opts.quality, parents: Object.values(checkpoint.pieces).map(piece => piece.sha!).filter(Boolean) });
  checkpoint.joinedSha = art.sha256; await save();
  return { art, qualityWarnings, ...pieceTotals(checkpoint) };
}

export function pieceTotals(checkpoint: PieceCheckpoint): { costMicroUsd: number; costSource: "reported" | "not_reported" } {
  const attempts = Object.values(checkpoint.pieces).flatMap(piece => [...piece.history ?? [], piece]);
  return { costMicroUsd: attempts.reduce((sum, row) => sum + (row.costMicroUsd ?? 0), 0), costSource: attempts.some(row => row.costSource === "reported") ? "reported" : "not_reported" };
}
