import {
  JSON_ONLY_LINE,
  applyReshootHint,
  assertQaPayload,
  assertRecastPayload,
  assertVideoPayload,
  parseScore,
  parseCritique,
  parseSceneScore,
  overallScore,
  qaFrameLabel,
  qaFrameTimes,
  qaPictureSplit,
  measureFindings,
  frozenTake,
  asksForPerformance,
  PERFORMANCE_LINE,
  pendingFixes,
  NO_PICTURES_LINE,
  WHOLE_CLIP_LINE,
  askedFields,
  criticChecklist,
  failedFields,
  applyFieldEdits,
  adherenceWhy,
  CRITIC_SYSTEM,
  QA_PAID_TIMEOUT_MS,
  QA_RECAST_SCORE_SYSTEM,
  QA_SCORE_SYSTEM,
  recastIdempotencyKey,
  reshootSeed,
  RECAST_JOB_TIMEOUT_MS,
  RiffError,
  videoIdempotencyKey,
  weakestAxis,
  wouldExceed,
  type ClaimedJob,
  type Clock,
  type HashFactory,
  type JobQueue,
  type QaResult,
  type RecastPayload,
  type Repository,
  type Storage,
  type UsageMeter,
  type VideoPayload,
  styleInAction,
  styleProfile,
  angleCuts,
  shotCraft,
  craftInStyle,
  hardlyMoves,
  LIVING,
  genreOf,
} from "@riff/core";
import { clientForRole as defaultClientForRole } from "../../provider/for-role.js";
import type { SecretBox } from "../../secrets/secrets.js";
import type { SettingsStore } from "../../settings/settings-store.js";
import type { Ledger } from "../../ledger/reservations.js";
import type { AgentLog } from "../../ledger/agent-log.js";
import type { JobHandler, WorkerCtx } from "../registry.js";
import { QaStore, qaScoreId } from "../../qa/store.js";
import { recordTakeVerdict } from "../../qa/verdict.js";
import { keepBestTake } from "../../qa/keeper.js";
import { trimDeadTime } from "../../qa/trim.js";
import { checkFraming } from "../../qa/framing.js";
import { takePromptCap } from "../../jobs/prompt-cap.js";
import { stoppedRun } from "../../jobs/stale-run.js";
import { describeVision, visionModelInfo } from "../../vision/describe.js";
import { extractFramesAt, extractPercentFrames, QA_FRAME_PERCENTS } from "../../ffmpeg/stills.js";
import { measureClip } from "../../ffmpeg/measures.js";
import { probeMedia } from "../../ffmpeg/poster.js";
import { jobTmpDir, removeDir, writeObjectFile } from "../../ffmpeg/files.js";
import { resolveReferenceSlots } from "./input-urls.js";
import { resolveStylePhrase } from "../../jobs/style-api.js";
import { join } from "node:path";

export type QaHandlerDeps = {
  queue: JobQueue;
  settings: SettingsStore;
  secrets: SecretBox;
  storage: Storage;
  repository: Repository;
  usage: UsageMeter;
  ledger: Ledger;
  log: AgentLog;
  qa: QaStore;
  dataDir: string;
  clock: Clock;
  hash: HashFactory;
  clientFor?: typeof defaultClientForRole;
  /** How the call waits between looks at the provider. Default: real time. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
};

const CANCELLED = () => new RiffError("cancelled", "This job was cancelled.", "Start a new one if you still want it.");

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(CANCELLED());
      return;
    }
    const t = setTimeout(resolve, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(CANCELLED());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}


/** Vision models that refused a whole clip in this session: they are given frames instead, without asking again. */
const clipRefused = new Set<string>();
/** Forget which models refused clips (tests). */
export function forgetClipRefusals(): void { clipRefused.clear(); }

/** Whether a failed vision call was the model refusing what it was sent, rather than a busy provider, a stop or a time-out. */
export function clipRefusal(error: unknown): boolean {
  const e = error as { code?: unknown; message?: unknown } | null;
  return e?.code === "provider_rejected" || (typeof e?.message === "string" && /ModelError|\bE\d{3,4}\b/.test(e.message));
}

export function createQaHandler(getDeps: () => QaHandlerDeps): JobHandler {
  return async (job: ClaimedJob, ctx: WorkerCtx, signal: AbortSignal) => {
    const deps = getDeps();
    const payload = assertQaPayload(job.payload);
    const generation = await deps.repository.getGeneration(payload.generationId);
    if (!generation || generation.ownerId !== job.ownerId) {
      throw new RiffError("not_found", "The clip was not found.", "Reshoot.");
    }
    const qaSettings = deps.settings.getQa();
    const hasPictures = generation.references.length > 0;
    if (!hasPictures && !qaSettings.checkEveryDraft) {
      throw new RiffError("invalid_input", "This shot has no references.", "QA skips shots with no photos.");
    }
    const asset = await deps.repository.getAsset(payload.assetId);
    if (!asset) throw new RiffError("not_found", "The clip was not found.", "Reshoot.");
    const tmp = jobTmpDir(deps.dataDir, job.id);
    const startedAt = job.startedAt ? Date.parse(job.startedAt) : deps.clock.now();
    const qa = deps.settings.getQa();

    async function beat(update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) {
      const hb = await ctx.heartbeat(update);
      if (hb.cancelRequested) throw CANCELLED();
      return hb;
    }

    try {
      const clipPath = join(tmp, "clip.mp4");
      await writeObjectFile(deps.storage, asset.storageKey, clipPath);
      const framesDir = join(tmp, "frames");
      const source = await deps.queue.get(payload.sourceJobId);
      // Recast keeps its own three frames and four pictures; it is out of this change.
      const videoTake = source?.kind === "video";
      // A shot cut between angles says its own cuts: one at the end of every angle but the last. How it is judged is its kind's.
      const planned = videoTake ? (source.payload as VideoPayload).compile?.check?.spec : undefined;
      const angles = planned?.angles ?? [], recorded = shotCraft(planned), madeIn = source?.kind === "video" ? (source.payload as VideoPayload).stylePresetId : null;
      const craft = recorded && craftInStyle(recorded, madeIn);
      // What moves far in footage hardly stirs in watercolour: a kind's floor is the style's too, except where its style has a way of its own to be fast.
      const leastTravel = craft ? (angles.length > 1 ? craft.leastTravel.run : craft.leastTravel.alone) * (craft.fast ? 1 : styleProfile(madeIn).stirs) : 0;
      const plannedCuts = videoTake ? (source.payload as VideoPayload).layout?.sceneSpec.cuts ?? angleCuts(angles, (source.payload as VideoPayload).durationSec) : [];
      // Free local measures first: they are saved with the score whatever the vision model says.
      const measured = videoTake ? await measureClip({ inputPath: clipPath, workDir: join(tmp, "measure") }).then((m) => ({ m }), () => ({ error: "The take could not be measured on this computer." })) : null;
      const vision = videoTake ? await visionModelInfo({ role: "qaVision", settings: deps.settings, secrets: deps.secrets, clientFor: deps.clientFor }) : null;
      // A model that refused a whole clip in this session is given frames from the start.
      let wholeClip = vision?.takesVideo === true && !clipRefused.has(vision.id);
      let frames: string[] = [];
      let frameLabels: string[] = [];
      let pictureCap = 4;
      /** The frames a vision model that takes pictures is shown, fitted to its picture room beside the references. */
      const takeFrames = async () => {
        const durationSec = measured && "m" in measured ? measured.m.durationSec : (await probeMedia(clipPath)).durationSec ?? 0;
        const split = qaPictureSplit({ pictureRoom: vision!.pictureRoom, references: generation.references.length, durationSec, cuts: plannedCuts.length });
        const times = qaFrameTimes({ durationSec, count: split.frames, cuts: plannedCuts });
        frames = await extractFramesAt({ inputPath: clipPath, outputDir: framesDir, times });
        frameLabels = times.map(qaFrameLabel);
        pictureCap = split.references;
      };
      try {
        if (vision && !wholeClip) {
          await takeFrames();
        } else if (vision) {
          pictureCap = vision.pictureRoom ?? generation.references.length;
        } else {
          frames = await extractPercentFrames({ inputPath: clipPath, outputDir: framesDir });
          frameLabels = QA_FRAME_PERCENTS.map((p) => `${Math.round(p * 100)} percent frame`);
        }
      } catch {
        throw new RiffError("internal", "The score could not be read.", "Score this take again.", { retryable: true });
      }
      if (!wholeClip && frames.length < (vision ? 1 : 3)) {
        throw new RiffError("internal", "The score could not be read.", "Score this take again.", { retryable: true });
      }
      let referenceSlots = hasPictures ? await resolveReferenceSlots({
        repository: deps.repository,
        storage: deps.storage,
        uses: generation.references,
        cap: pictureCap,
      }) : [];
      const check = source?.kind === "video" || source?.kind === "image" ? (source.payload as VideoPayload).compile?.check : undefined;
      const base = source?.kind === "recast" ? QA_RECAST_SCORE_SYSTEM : check ? `${CRITIC_SYSTEM}\n${criticChecklist(check.spec, check.rules, check.product)}` : QA_SCORE_SYSTEM;
      // A shot that asks for talking in place is meant to move little: it is judged on the face and hands.
      const performance = videoTake && !craft && asksForPerformance((source.payload as VideoPayload).prompt ?? generation.prompt, check?.spec.sound?.dialogue?.length ?? 0);
      // A drawn, painted, rendered or clay take is judged against its style: what the style is made of is not a fault.
      const takeStyle = source?.kind === "video" || source?.kind === "image" ? styleInAction((source.payload as VideoPayload).stylePresetId, craft) : null;
      const styleCheck = takeStyle?.checks ?? "";
      const systemFor = (clip: boolean) => [base, hasPictures ? "" : NO_PICTURES_LINE, clip ? WHOLE_CLIP_LINE : "", performance ? PERFORMANCE_LINE : "", styleCheck, craft?.checks ?? ""].filter(Boolean).join("\n");
      let prompt = `${systemFor(wholeClip)}\n${generation.prompt}`;
      const look = (words: string, checkpointKey?: string) => describeVision(
        {
          jobId: job.id,
          ownerId: job.ownerId,
          projectId: (generation.params.projectId as string | undefined) ?? null,
          role: "qaVision",
          prompt: words,
          ...(checkpointKey ? { checkpointKey } : {}),
          framePaths: frames,
          frameLabels,
          ...(wholeClip && checkpointKey !== "frames" ? { videoPaths: [clipPath] } : {}),
          // The frames and pictures were already fitted to the model's picture room.
          keepAllImages: Boolean(vision),
          referenceSlots,
          timeoutMs: Math.min(job.timeoutMs, QA_PAID_TIMEOUT_MS),
          startedAt,
          queue: deps.queue,
          settings: deps.settings,
          secrets: deps.secrets,
          storage: deps.storage,
          usage: deps.usage,
          ledger: deps.ledger,
          log: deps.log,
          clock: deps.clock,
          heartbeat: beat,
          sleep: deps.sleep ?? sleep,
          clientFor: deps.clientFor,
        },
        signal,
      );
      const read = (reply: string) => { const critique = check ? parseCritique(reply, { pictures: hasPictures, asked: askedFields(check.spec, check.rules, check.product) }) : null; return { critique, parsed: critique ?? (hasPictures ? parseScore(reply) : parseSceneScore(reply)) }; };
      let first: Awaited<ReturnType<typeof look>>;
      try {
        first = await look(prompt);
      } catch (error) {
        // A model that lists a field for clips may still refuse one (every Kling clip with sound came back "ModelError
        // E001" from the checking model). The same check is asked again on frames, which the model reads as pictures,
        // and the model is given frames for the rest of this session. A busy provider, a stop or a time-out is not a refusal.
        if (!wholeClip || signal.aborted || !clipRefusal(error)) throw error;
        clipRefused.add(vision!.id);
        deps.log.append({ jobId: job.id, projectId: (generation.params.projectId as string | undefined) ?? null, actor: "runner", action: "qa_clip_refused", detail: { model: vision!.id, reason: error instanceof Error ? error.message.slice(0, 300) : "" } });
        wholeClip = false;
        try { await takeFrames(); } catch { throw new RiffError("internal", "The score could not be read.", "Score this take again.", { retryable: true }); }
        if (!frames.length) throw new RiffError("internal", "The score could not be read.", "Score this take again.", { retryable: true });
        referenceSlots = hasPictures ? await resolveReferenceSlots({ repository: deps.repository, storage: deps.storage, uses: generation.references, cap: pictureCap }) : [];
        prompt = `${systemFor(false)}\n${generation.prompt}`;
        first = await look(prompt, "frames");
      }
      let { text, paid } = first;
      let { critique, parsed } = read(text);
      if ("error" in parsed) {
        // A reply that is not the score asked for is asked for again, once; what came back is kept for whoever looks.
        deps.log.append({ jobId: job.id, projectId: (generation.params.projectId as string | undefined) ?? null, actor: "runner", action: "qa_unread", detail: { reply: text.slice(0, 300) } });
        try {
          const again = await look(`${prompt}\n${JSON_ONLY_LINE}`, "again");
          const second = read(again.text);
          if (!("error" in second.parsed)) { text = again.text; paid = again.paid; critique = second.critique; parsed = second.parsed; }
        } catch (error) {
          if (signal.aborted) throw error;
        }
      }
      let identity: number | null = null;
      let style: number | null = null;
      let motion: number | null = null;
      let status: QaResult["status"] = "unreadable";
      // Motion gates when the setting says so, when the whole clip was seen, or when it is all a take without pictures is scored on.
      // An action film is judged on its movement too: its genre gates motion whatever Settings say.
      const takeProject = typeof generation.params.projectId === "string" ? await deps.repository.getProject(generation.params.projectId).catch(() => null) : null;
      const genreGates = genreOf((takeProject?.world as { genre?: string } | undefined)?.genre)?.motionGates === true || craft !== null;
      const gateMotion = qaSettings.gateMotion || wholeClip || !hasPictures || genreGates;
      if (!("error" in parsed)) {
        identity = parsed.identity;
        style = parsed.style;
        motion = parsed.motion;
        // The travel score never fails a talking take: with no pictures to compare there is then nothing left to fail on
        // but a frozen frame, which the free measure below catches.
        // A kind with a floor of its own for movement fails only a take where nothing happens; anything above that is as good as the floor.
        const moved = motion !== null && craft?.motionFloor !== undefined && motion >= craft.motionFloor ? Math.max(motion, qa.floor) : motion;
        const score = performance ? (hasPictures ? overallScore({ identity, style }) : 100) : videoTake && gateMotion ? overallScore({ identity, style, motion: moved }) : overallScore({ identity, style });
        if (score >= qa.floor) status = "pass";
        else if (payload.take > qa.maxReshoots) status = "held";
        else status = "fail";
      }
      // One frame held for the whole take is a failed take whatever the shot asked for and whatever the scores say.
      const frozen = Boolean(videoTake && measured && "m" in measured && frozenTake(measured.m));
      if (frozen && (status === "pass" || status === "unreadable")) status = payload.take > qa.maxReshoots ? "held" : "fail";
      // A clip that hardly moves for its kind has missed the shot, however well its people are drawn.
      if (craft && status === "pass" && measured && "m" in measured && (measured.m.travel ?? leastTravel) < leastTravel) status = payload.take > qa.maxReshoots ? "held" : "fail";
      // A field the shot asked for and the take missed is a failed take, even when the scores clear the floor.
      if (status === "pass" && critique && !("error" in critique) && failedFields(critique).length) status = payload.take > qa.maxReshoots ? "held" : "fail";
      const findings = measured && "m" in measured ? measureFindings(measured.m, plannedCuts.length, craft ? { leastTravel, of: craft.still, ...(craft.jumpCuts ? { jumpCuts: true } : {}), ...(craft.oneView ? { oneView: true } : {}) } : null) : [];
      // The self-checking loop (Settings, Quality): a blocked take is also checked for framing against its layout, and every
      // failed check gets its one fix, which fails the take so its reshoot carries the fix. A fix is tried once.
      const fixesOn = qaSettings.measureFixes && videoTake;
      const layoutScene = videoTake ? (source.payload as VideoPayload).layout?.sceneSpec : undefined;
      // Framing is checked by finding real faces; a drawn take has none to find, so it is not checked and says why.
      const framing = fixesOn && layoutScene && takeStyle && !takeStyle.realFaces ? { error: "Framing was not checked: this take is drawn, and the framing check looks for real faces." } : fixesOn && layoutScene && measured && "m" in measured ? await checkFraming({ scene: layoutScene, clipPath, durationSec: measured.m.durationSec, workDir: join(tmp, "framing"), dataDir: deps.dataDir }) : null;
      if (framing && "finding" in framing && framing.finding) findings.push(framing.finding);
      const fixes = fixesOn ? pendingFixes(findings, (source!.payload as VideoPayload).prompt, { cuts: plannedCuts }) : [];
      if (fixes.length && status === "pass") status = payload.take > qa.maxReshoots ? "held" : "fail";
      // Dead heads and tails come off the Planner cut (Settings, Quality), unless the person set a trim or a join needs the frames.
      const trim = measured && "m" in measured && payload.shotId ? await trimDeadTime({ ownerId: job.ownerId, shotId: payload.shotId, generationId: payload.generationId, qaJobId: job.id, measures: measured.m, enabled: qaSettings.trimDeadTime, repository: deps.repository, queue: deps.queue, log: deps.log }) : undefined;
      const decisions = (source?.checkpoint as { videoPieces?: { pieces?: Record<string, { replacementReview?: { state: string }; identityCheck?: { decision?: { status?: string } } }> } } | null)?.videoPieces?.pieces;
      const hasIdentityWarning = source?.kind === "recast" && Object.values(decisions ?? {}).some((piece) => piece.replacementReview?.state === "review" || (piece.identityCheck?.decision && piece.identityCheck.decision.status !== "pass"));
      if (hasIdentityWarning && status !== "unreadable") status = "held";
      const projectId = typeof generation.params.projectId === "string" ? generation.params.projectId : null;
      if (status === "fail" && qa.autoReshoot && payload.take <= qa.maxReshoots && !(source && await stoppedRun(source, deps.repository))) {
        const caps = deps.settings.getBudget();
        const jobUsed = await deps.ledger.openCount({ jobId: payload.sourceJobId, kind: "call" });
        const projectUsed = projectId ? await deps.ledger.openCount({ projectId, kind: "call" }) : 0;
        const over = wouldExceed({
          add: 1,
          jobUsed,
          projectUsed,
          jobCap: caps.perJobCalls,
          projectCap: caps.perProjectCalls,
        });
        if (over) {
          status = "capped";
        } else {
          const source = await deps.queue.get(payload.sourceJobId);
          if (source && source.kind === "video") {
            const nextTake = payload.take + 1;
            const prior = source.payload as VideoPayload;
            const failed = critique && !("error" in critique) ? failedFields(critique) : [];
            const hinted = failed.length && prior.compile?.check ? applyFieldEdits(prior.prompt, failed, prior.compile.check.spec, { cap: takePromptCap(prior, source.checkpoint), rules: prior.compile.check.rules }) : applyReshootHint(prior.prompt, weakestAxis({ identity: identity ?? 100, style: style ?? 100, motion: gateMotion ? motion ?? 0 : 100 }), {
              stylePhrase: await resolveStylePhrase({ id: prior.stylePresetId, repository: deps.repository }),
              cap: takePromptCap(prior, source.checkpoint),
              motion: craft?.livelier ?? (measured && "m" in measured && hardlyMoves(measured.m) ? LIVING : null),
            });
            // Each failed free check adds its one fix, within the take's own limit.
            const fixed = fixes.length && [hinted, ...fixes].join(" ").length <= takePromptCap(prior, source.checkpoint) ? [hinted, ...fixes].join(" ") : hinted;
            const src = assertVideoPayload({
              ...prior,
              prompt: fixed,
              seed: reshootSeed(prior.seed, nextTake, prior.sequence?.seedPolicy === "fixed"),
              referenceSnapshot: (source.result as import("@riff/core").VideoResult | null)?.referenceSnapshot,
              ...((source.payload as VideoPayload).sequenceClip ? { sequenceClip: { id: (source.payload as VideoPayload).sequenceClip!.id, generationId: payload.generationId } } : {}),
              quality: "draft",
              reshoot: payload.generationId,
              qaTake: nextTake,
              references: generation.references,
            });
            await recordTakeVerdict({ repository: deps.repository, queue: deps.queue, qa: deps.qa, ownerId: job.ownerId, jobId: source.id, verdict: "reshot", note: failed.length ? adherenceWhy(failed) ?? "" : "Automatic reshoot", promptHash: (t) => { const h = deps.hash(); h.update(new TextEncoder().encode(t)); return h.digestHex(); } });
            await deps.queue.enqueue<VideoPayload>({
              ownerId: job.ownerId,
              kind: "video",
              payload: src,
              groupId: job.groupId ?? undefined,
              idempotencyKey: `${videoIdempotencyKey(src, deps.hash())}:take:${nextTake}`,
              timeoutMs: 15 * 60 * 1000,
              maxAttempts: 3,
            });
          } else if (source && source.kind === "recast") {
            const nextTake = payload.take + 1;
            const src = assertRecastPayload({
              ...(source.payload as RecastPayload),
              referenceSnapshot: (source.result as import("@riff/core").RecastResult | null)?.referenceSnapshot ?? (source.checkpoint as { referenceSnapshot?: import("@riff/core").ReferenceSnapshot } | null)?.referenceSnapshot,
              quality: "draft",
              qaTake: nextTake,
              references: generation.references.length ? generation.references : (source.payload as RecastPayload).references,
            });
            await deps.queue.enqueue<RecastPayload>({
              ownerId: job.ownerId,
              kind: "recast",
              payload: src,
              groupId: job.groupId ?? undefined,
              idempotencyKey: `${recastIdempotencyKey(src, deps.hash())}:take:${nextTake}`,
              timeoutMs: RECAST_JOB_TIMEOUT_MS,
              maxAttempts: 1,
            });
          }
        }
      }
      await deps.qa.save({
        id: qaScoreId(payload.generationId, payload.take),
        generationId: payload.generationId,
        shotId: payload.shotId,
        take: payload.take,
        identity: identity ?? 0,
        style: style ?? 0,
        motion: motion ?? 0,
        status,
        jobId: job.id,
        createdAt: deps.qa.now(),
      });
      deps.log.append({
        jobId: job.id,
        projectId,
        actor: "qa",
        action: status,
        stage: "qa",
        detail: { take: payload.take, identity, style, motion },
      });

      const out: QaResult = {
        identity,
        style,
        motion,
        status,
        take: payload.take,
        costMicroUsd: paid.costMicroUsd,
        costSource: paid.costSource,
        providerJobId: paid.predictionId,
        ...(critique && !("error" in critique) ? { adherence: critique.adherence, realism: critique.realism } : {}),
        ...(measured ? ("m" in measured ? { measures: { ...measured.m, findings, plannedCuts: plannedCuts.length, ...(craft?.fast ? { action: true as const } : {}) } } : { measures: { error: measured.error } }) : {}),
        ...(vision ? { seen: wholeClip ? ("clip" as const) : ("frames" as const), framesSent: frames.length, ...(vision.takesVideo && !wholeClip ? { clipRefused: true } : {}) } : {}),
        ...(trim ? { trim } : {}),
        ...(fixes.length ? { fixes } : {}),
        ...(framing && "error" in framing ? { framingNote: framing.error } : {}),
      };
      // One of several takes: once the set is all checked, the best becomes the shot's clip.
      if (videoTake && (source.payload as VideoPayload).takeSet) await keepBestTake({ ownerId: job.ownerId, source: source!, current: { qaJobId: job.id, result: out }, trimEnabled: qaSettings.trimDeadTime, queue: deps.queue, repository: deps.repository, log: deps.log });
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
