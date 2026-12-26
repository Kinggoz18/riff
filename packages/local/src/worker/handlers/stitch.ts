import { access, mkdir } from "node:fs/promises";
import { join } from "node:path";
import {
  LOUDNESS_TOLERANCE,
  placeCaptions,
  placeEndCard,
  firstSpeechMs,
  soundChecks,
  finishIsOn,
  resolveFinish,
  assertStitchPayload,
  iso,
  newId,
  RiffError,
  stitchPlan,
  type ArtifactStore,
  type ClaimedJob,
  type Clock,
  type Repository,
  type Storage,
  type StitchCheckpoint,
  type StitchFrozenClip,
  type StitchPayload,
  type StitchResult,
} from "@riff/core";
import { jobTmpDir, putObjectFile, readFileChunks, removeDir, writeObjectFile } from "../../ffmpeg/files.js";
import { extractPoster, probeMedia } from "../../ffmpeg/poster.js";
import type { AgentLog } from "../../ledger/agent-log.js";
import { finishWithGuard, planClipFinish } from "../../ffmpeg/finish.js";
import { stitch } from "../../ffmpeg/stitch.js";
import { dropFirstFrame, flattenAlpha, stillToClip, stillToOverlay, trimAudio, trimClip } from "../../ffmpeg/trim.js";
import { measureJoin } from "../../ffmpeg/join-check.js";
import { applyGain, measureSound, speechSpans } from "../../ffmpeg/sound.js";
import { captionChunks, CAPTION_STYLE, MAX_CLIP_TEXTS } from "../../jobs/planner-sound.js";
import type { JobHandler, WorkerCtx } from "../registry.js";

export type StitchHandlerDeps = {
  storage: Storage;
  artifacts: ArtifactStore;
  repository: Repository;
  dataDir: string;
  clock: Clock;
  log?: AgentLog;
};

/** A stable grain seed per project, so the same edit finishes the same way every time. */
function finishSeed(projectId: string): number {
  let h = 2166136261;
  for (const ch of projectId) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  return h % 2_147_483_647;
}

const CANCELLED = () => new RiffError("cancelled", "This job was cancelled.", "Start a new one if you still want it.");

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

function asCheckpoint(raw: unknown): StitchCheckpoint {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return raw as StitchCheckpoint;
}

async function clipsForJob(opts: {
  payload: StitchPayload;
  repository: Repository;
}): Promise<StitchFrozenClip[]> {
  if (opts.payload.clips && opts.payload.clips.length > 0) return opts.payload.clips;
  const clips: StitchFrozenClip[] = [];
  for (let i = 0; i < opts.payload.shotIds.length; i++) {
    const shotId = opts.payload.shotIds[i]!;
    const shot = await opts.repository.getShot(shotId);
    if (!shot?.latestGenerationId) {
      throw new RiffError("invalid_input", `Shot ${i + 1} has no clip yet.`, "Let that shot finish, then stitch.");
    }
    const gen = await opts.repository.getGeneration(shot.latestGenerationId);
    const assetId = gen?.outputAssetId;
    if (!assetId) {
      throw new RiffError("invalid_input", `Shot ${i + 1} has no clip yet.`, "Let that shot finish, then stitch.");
    }
    clips.push({ shotId, assetId, inMs: shot.trimInMs, outMs: shot.trimOutMs });
  }
  return clips;
}

export function createStitchHandler(getDeps: () => StitchHandlerDeps): JobHandler {
  return async (job: ClaimedJob, ctx: WorkerCtx, signal: AbortSignal) => {
    const deps = getDeps();
    const payload = assertStitchPayload(job.payload);
    const tmp = jobTmpDir(deps.dataDir, job.id);
    await mkdir(tmp, { recursive: true });
    try {
      const prior = asCheckpoint(job.checkpoint);
      const frozen = await clipsForJob({ payload, repository: deps.repository });
      const clips: Array<{ id: string; path: string; assetId: string }> = [];
      for (let i = 0; i < frozen.length; i++) {
        const spec = frozen[i]!;
        const asset = await deps.repository.getAsset(spec.assetId);
        if ((!asset && !spec.storageKey) || (asset && asset.ownerId !== job.ownerId)) {
          throw new RiffError("invalid_input", `Shot ${i + 1} has no clip yet.`, "Let that shot finish, then stitch.");
        }
        const legacyStem = /^[a-z0-9_-]+$/i.test(spec.shotId) && frozen.filter(clip => clip.shotId === spec.shotId).length === 1 ? spec.shotId.toLowerCase() : null;
        const stem = spec.clipId || !legacyStem ? `input-${i}` : legacyStem;
        const dest = join(tmp, `${stem}.mp4`);
        if (!(prior.phase === "encode" && (await exists(dest)))) {
          const key = spec.storageKey ?? asset!.storageKey;
          if (spec.still) {
            // A photo on the timeline: made into a clip as long as it holds, over its background where it is transparent.
            const picture = join(tmp, `${stem}-still${/\.(png|jpe?g|webp)$/i.exec(key)?.[0] ?? ".png"}`);
            await writeObjectFile(deps.storage, key, picture);
            const size = await probeMedia(picture);
            await stillToClip(picture, dest, spec.sourceDurationMs ?? 3000, spec.background ?? "#000000", size.width ?? 1280, size.height ?? 720, signal);
          } else if (/\.webm$/i.test(key)) {
            // A transparent clip on the main track is laid over its background colour first (black unless set).
            const alpha = join(tmp, `${stem}-alpha.webm`);
            await writeObjectFile(deps.storage, key, alpha);
            const size = await probeMedia(alpha);
            await flattenAlpha(alpha, dest, spec.background ?? "#000000", size.width ?? 640, size.height ?? 360, signal);
          } else await writeObjectFile(deps.storage, key, dest);
        }
        let path = dest;
        // The end trim is in source time, so it moves back by the one frame the join drops.
        let droppedMs = 0;
        if (spec.joinIn === "continue" && spec.inMs === 0) {
          const probe = await probeMedia(dest);
          const joined = join(tmp, `${stem}-join.mp4`);
          await dropFirstFrame(dest, joined, probe.fps ?? 30, probe.hasAudio, signal);
          path = joined;
          droppedMs = Math.round(1000 / (probe.fps || 30));
        }
        if (spec.inMs > 0 || spec.outMs !== null) {
          const trimmed = join(tmp, `${stem}-trim.mp4`);
          await trimClip(path, trimmed, spec.inMs, spec.outMs === null ? null : Math.max(1, spec.outMs - droppedMs), signal);
          path = trimmed;
        }
        clips.push({ id: spec.clipId ?? spec.shotId, path, assetId: spec.assetId });
      }
      if (clips.length === 0) {
        throw new RiffError("invalid_input", "Shot 1 has no clip yet.", "Let that shot finish, then stitch.");
      }
      const track = async <T extends { id: string; assetId: string; storageKey: string; sourceDurationMs: number; trimInMs: number; trimOutMs: number | null }>(rows: T[] | undefined, prefix: string, cut: boolean) => {
        const out: Array<{ path: string; spec: T }> = [];
        for (const [i, spec] of (rows ?? []).entries()) {
          const asset = await deps.repository.getAsset(spec.assetId);
          if (asset && asset.ownerId !== job.ownerId) throw new RiffError("invalid_input", `A ${prefix} clip is not yours.`, "Remove it and export again.");
          const soundOnly = asset?.kind === "audio";
          // A photo overlay: made into a clip as long as it holds, its transparency kept, so it needs no trim.
          if ((spec as { media?: string }).media === "still") {
            const picture = join(tmp, `${prefix}-${i}-still${/\.(png|jpe?g|webp)$/i.exec(spec.storageKey)?.[0] ?? ".png"}`);
            await writeObjectFile(deps.storage, spec.storageKey, picture);
            const path = join(tmp, `${prefix}-${i}-still.webm`);
            const heldMs = (spec.trimOutMs ?? spec.sourceDurationMs) - spec.trimInMs;
            await stillToOverlay(picture, path, heldMs, signal);
            // Held for its length and silent: a photo has no sound to mix.
            out.push({ path, spec: { ...spec, sourceDurationMs: heldMs, trimInMs: 0, trimOutMs: null, volume: 0 } as typeof spec });
            continue;
          }
          const source = join(tmp, `${prefix}-${i}-source${soundOnly ? (/\.(wav|mp3|aac|m4a)$/i.exec(spec.storageKey)?.[0] ?? ".m4a") : /\.webm$/i.test(spec.storageKey) ? ".webm" : ".mp4"}`);
          await writeObjectFile(deps.storage, spec.storageKey, source);
          let path = source;
          if (cut && (spec.trimInMs > 0 || spec.trimOutMs !== null)) {
            path = join(tmp, `${prefix}-${i}${soundOnly ? ".m4a" : ".mp4"}`);
            await (soundOnly ? trimAudio : trimClip)(source, path, spec.trimInMs, spec.trimOutMs, signal);
          }
          out.push({ path, spec });
        }
        return out;
      };
      // A clip that carries its own speech gets its captions where that speech is: measured here, on the clip as it is cut.
      // The same measure says when the first word of the cut is heard, whatever made the speech.
      const ownSpeech: Array<{ startMs: number; speech: Array<[number, number]> }> = [];
      const playedMs = async (index: number) => Math.round((((await probeMedia(clips[index]!.path)).durationSec ?? 0) * 1000) / (frozen[index]?.speed || 1));
      for (const row of payload.mix?.spoken ?? []) {
        const clip = clips[row.clip], spec = frozen[row.clip];
        if (!clip || !spec) continue;
        const lengthMs = Math.round(((await probeMedia(clip.path)).durationSec ?? 0) * 1000);
        if (!(lengthMs > 0)) continue;
        const speech = await speechSpans(clip.path, signal).catch(() => []);
        let startMs = 0;
        for (let i = 0; i < row.clip; i += 1) startMs += await playedMs(i);
        ownSpeech.push({ startMs, speech: speech.map(([from, to]) => [from / (spec.speed || 1), to / (spec.speed || 1)]) });
        if (row.caption === false) continue;
        const pieces = row.lines.flatMap((line) => captionChunks(line));
        const times = placeCaptions(pieces, speech, lengthMs);
        const texts = [...(spec.texts ?? [])];
        pieces.forEach((text, i) => { if (texts.length < MAX_CLIP_TEXTS - 1) texts.push({ id: `caption-own-${i}`, text, startMs: times[i]![0], endMs: Math.min(lengthMs, times[i]![1]), ...CAPTION_STYLE }); });
        // The end card was timed before these captions existed: it is timed again against the final list.
        frozen[row.clip] = { ...spec, texts: placeEndCard(texts, lengthMs) };
      }
      const heardMs = firstSpeechMs(ownSpeech);
      const soundCheck = payload.mix?.check ? { ...payload.mix.check, firstVoiceMs: heardMs === null ? payload.mix.check.firstVoiceMs : payload.mix.check.firstVoiceMs === null ? heardMs : Math.min(heardMs, payload.mix.check.firstVoiceMs) } : undefined;
      const overlays = await track(payload.overlays, "overlay", false);
      const music = await track(payload.music, "sound", true);
      await ctx.heartbeat({
        progress: { fraction: 0.05, label: "Rendering", etaSec: null },
        checkpoint: { phase: "encode", tmpKey: tmp },
      });
      const probes = await Promise.all(clips.map((c) => probeMedia(c.path)));
      const plan = stitchPlan(
        clips.map((c, i) => ({
          id: c.id,
          assetId: c.assetId,
          width: probes[i]?.width ?? 0,
          height: probes[i]?.height ?? 0,
          codec: probes[i]?.codec ?? "",
          hasAudio: probes[i]?.hasAudio === true,
        })),
      );
      // Asked for its clips' own rate, a cut has it where they all share one.
      const fps = payload.ownRate ? [24, 25].find((rate) => probes.every((probe) => Math.abs((probe.fps ?? 0) - rate) < 0.15)) : undefined;
      const joinedPath = join(tmp, "joined.mp4");
      const finishSteps = resolveFinish(payload.finish);
      const clipPlan = await planClipFinish(clips.map((c) => c.path), finishSteps, { signal, grades: frozen.map(clip => clip.finish === "natural" && !finishSteps.grade) });
      await stitch(
        clips.map((c) => c.path),
        joinedPath,
        (fraction) => {
          void ctx.heartbeat({ progress: { fraction: Math.min(0.95, Math.max(0.05, fraction)), label: "Rendering", etaSec: null } });
        },
        signal,
        {
          canvas: payload.canvas, faststart: payload.faststart, padAspect: plan.padAspect, mixAudio: plan.mixAudio, plan,
          effects: frozen.map(spec => (spec.speed || spec.volume !== undefined || spec.crop || spec.fit || spec.texts || spec.transitionIn ? { speed: spec.speed, volume: spec.volume, crop: spec.crop, fit: spec.fit, texts: spec.texts, transitionIn: spec.transitionIn } : undefined)),
          overlays, music, clipFilters: clipPlan.filters, joins: frozen.map(spec => spec.joinIn), ...(payload.mix?.roomTone ? { roomTone: payload.mix.roomTone } : {}), ...(payload.mix ? { cutFades: true } : {}), ...(fps ? { fps } : {}),
          finishAfter: finishSteps.loudness || finishSteps.grade || finishSteps.grain,
        },
      );
      if (signal.aborted) throw CANCELLED();
      // Whole-edit finishing runs once, on the joined edit. Off leaves the export exactly as it was.
      let outPath = joinedPath;
      const heldBack = clipPlan.skipped.filter((row) => row.step.startsWith("clip "));
      let finishNote: string | undefined = heldBack.length ? `Left ${heldBack.map((row) => row.step).join(", ")} as made: finishing ${heldBack[0]!.reason.replace(/^it would /, "would ")}.` : undefined;
      const steps = finishSteps;
      if (clipPlan.applied.length || clipPlan.skipped.length) deps.log?.append({ jobId: job.id, projectId: payload.projectId, actor: "runner", action: "finish_clips", detail: { applied: clipPlan.applied, skipped: clipPlan.skipped.map((row) => `${row.step}: ${row.reason}`) } });
      if (steps.loudness || steps.grade || steps.grain) {
        const finishedPath = join(tmp, "finished.mp4");
        const guarded = await finishWithGuard(joinedPath, finishedPath, steps, { seed: finishSeed(payload.projectId), signal, faststart: payload.faststart, onProgress: (fraction) => { void ctx.heartbeat({ progress: { fraction: Math.min(0.97, 0.9 + fraction * 0.07), label: "Rendering", etaSec: null } }); } });
        const plan = guarded.plan;
        if (guarded.produced) outPath = finishedPath;
        finishNote = guarded.line ?? finishNote;
        deps.log?.append({ jobId: job.id, projectId: payload.projectId, actor: "runner", action: guarded.rolledBack ? "finish_rolled_back" : "finish", detail: { applied: guarded.produced ? plan.applied : [], skipped: plan.skipped.map((row) => `${row.step}: ${row.reason}`), guards: guarded.guards.map((row) => `${row.guard} ${row.ok ? "ok" : "failed"}`), ...(guarded.line ? { note: guarded.line } : {}) } });
      }
      // A Planner cut leaves at the loudness its platform plays at: the whole mix is moved by one gain, so nothing in it
      // changes against anything else, and held under the peak. Then its sound is measured, free, and checked.
      let sound: StitchResult["sound"];
      if (payload.mix) {
        try {
          let measured = await measureSound(outPath, signal);
          const target = payload.mix.loudness;
          if (target !== undefined && measured.lufs !== null && Math.abs(measured.lufs - target) > LOUDNESS_TOLERANCE / 3) {
            const levelled = join(tmp, "levelled.mp4");
            await applyGain(outPath, levelled, Math.max(-20, Math.min(30, target - measured.lufs)), { faststart: payload.faststart, signal });
            outPath = levelled;
            measured = await measureSound(outPath, signal);
          }
          const problems = soundCheck ? soundChecks(measured, soundCheck) : [];
          sound = { silenceShare: measured.silenceShare, longestSilenceSec: measured.longestSilenceSec, lufs: measured.lufs, problems };
          deps.log?.append({ jobId: job.id, projectId: payload.projectId, actor: "runner", action: "sound_check", detail: { lufs: measured.lufs, silenceShare: measured.silenceShare, longestSilenceSec: measured.longestSilenceSec, problems: problems.map((row) => row.id) } });
        } catch (error) {
          // A cut whose sound cannot be measured is still a cut; a cancelled job stops.
          if (signal.aborted) throw CANCELLED();
          void error;
        }
      }
      const probe = await probeMedia(outPath);
      if (payload.canvas && (probe.width !== payload.canvas.width || probe.height !== payload.canvas.height)) throw new RiffError("invalid_input", "The export did not match the output canvas.", "Export the edit again.");
      const artifact = await deps.artifacts.put(readFileChunks(outPath), {
        kind: "video",
        contentType: "video/mp4",
        inputs: { ...(payload.canvas ? { canvas: payload.canvas } : {}), ...(finishIsOn(payload.finish) ? { finish: payload.finish as unknown as import("@riff/core").Json } : {}), projectId: payload.projectId, shotIds: payload.shotIds, quality: payload.quality, ...(payload.sequenceRevision !== undefined ? { sequenceRevision: payload.sequenceRevision, clips: payload.clips as unknown as import("@riff/core").Json } : {}), ...(payload.overlays ? { overlays: payload.overlays as unknown as import("@riff/core").Json } : {}), ...(payload.music ? { music: payload.music as unknown as import("@riff/core").Json } : {}) },
        jobId: job.id,
        projectId: payload.projectId,
        quality: payload.quality,
      });
      const assetId = newId("asset", deps.clock);
      const assetKey = `assets/${job.ownerId.toLowerCase()}/${assetId.toLowerCase()}/original.mp4`;
      const stored = await putObjectFile(deps.storage, assetKey, outPath, "video/mp4");
      const posterPath = join(tmp, "poster.png");
      let posterKey: string | null = null;
      try {
        if (await extractPoster(outPath, posterPath)) {
          posterKey = `assets/${job.ownerId.toLowerCase()}/${assetId.toLowerCase()}/poster.png`;
          await putObjectFile(deps.storage, posterKey, posterPath, "image/png");
        }
      } catch {
        posterKey = null;
      }
      await deps.repository.saveAsset({
        id: assetId,
        ownerId: job.ownerId,
        kind: "video",
        source: "stitch",
        storageKey: stored.key,
        contentType: stored.contentType,
        bytes: stored.bytes,
        width: probe.width,
        height: probe.height,
        durationSec: probe.durationSec !== null && Number.isFinite(probe.durationSec) ? probe.durationSec : null,
        posterKey,
        createdAt: iso(deps.clock.now()),
      });
      await ctx.heartbeat({ progress: { fraction: 1, label: "Rendering", etaSec: null } });
      // Every continue join is checked once the edit is joined; a jump is the person's call to reshoot or keep.
      const joins: NonNullable<StitchResult["joins"]> = [];
      for (let i = 1; i < clips.length; i++) {
        if (frozen[i]?.joinIn !== "continue") continue;
        const jump = await measureJoin(clips[i - 1]!.path, clips[i]!.path, tmp, `join-${i}`).catch(() => null);
        if (jump !== null) joins.push({ shotId: frozen[i]!.shotId, fromShotId: frozen[i - 1]!.shotId, jump });
      }
      const out: StitchResult = { assetId, artifactSha256: artifact.sha256, ...(finishNote ? { finishNote } : {}), ...(joins.length ? { joins } : {}), ...(sound ? { sound } : {}) };
      return out;
    } catch (e) {
      if (signal.aborted || (e instanceof Error && (e.name === "AbortError" || e.message === "cancelled"))) {
        throw CANCELLED();
      }
      throw e;
    } finally {
      await removeDir(tmp);
    }
  };
}
