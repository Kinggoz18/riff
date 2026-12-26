import { framedLines } from "./framed-lines.js";
import { endsUnclear, conflict, looksShown, shotClipModel, arrivingOf,
  CAMERA_PRESETS,
  framedInputs,
  chainIdempotencyKey,
  continuityLine,
  invalidInput,
  iso,
  isChainKeyFor,
  isRiffError,
  nextPayload,
  mergeReferences,
  type HdRun,
  type VideoPayload,
  systemClock,
  type HashFactory,
  type Job,
  type JobQueue,
  type Storage,
  type Repository,
  type Shot,
  turnsIn,
} from "@riff/core";
import type { SecretBox } from "../secrets/secrets.js";
import type { SettingsStore } from "../settings/settings-store.js";
import type { GateStore } from "../ledger/gates.js";
import type { AgentLog } from "../ledger/agent-log.js";
import { enqueueVideoJob } from "./video-api.js";
import { leftOutFor, listPlannerProjects, shotRefusals, sentSpec, sequenceForShot, shotWithContext } from "./plan-api.js";

async function allShots(repository: Repository, projectId: string): Promise<Shot[]> {
  const items: Shot[] = [];
  let cursor: string | undefined;
  for (;;) {
    const page = await repository.listShots(projectId, cursor ? { cursor, limit: 200 } : { limit: 200 });
    items.push(...page.items);
    if (!page.nextCursor) break;
    cursor = page.nextCursor;
  }
  return items;
}

async function allVideoJobs(queue: JobQueue, ownerId: string): Promise<Job[]> {
  const items: Job[] = [];
  let cursor: string | undefined;
  for (;;) {
    const page = await queue.list({ ownerId, kind: ["video"] }, cursor ? { cursor, limit: 200 } : { limit: 200 });
    items.push(...page.items);
    if (!page.nextCursor) break;
    cursor = page.nextCursor;
  }
  return items;
}

function shotIdOf(job: Job): string | null {
  const shotId = (job.payload as { shotId?: unknown }).shotId;
  return typeof shotId === "string" ? shotId : null;
}

export async function enqueueChainedShot(opts: {
  ownerId: string;
  groupId: string;
  nextShotId: string;
  previousGenerationId: string;
  lastAssetId: string | null;
  generateAudio?: boolean;
  quality?: "draft" | "final";
  hdRun?: HdRun;
  queue: JobQueue;
  settings: SettingsStore;
  storage?: Storage;
  dataDir?: string;
  secrets: SecretBox;
  repository: Repository;
  gates: GateStore;
  hash: HashFactory;
  log?: AgentLog;
}): Promise<Job | null> {
  const shot = await opts.repository.getShot(opts.nextShotId);
  if (!shot) return null;
  const project = await opts.repository.getProject(shot.projectId);
  if (!project || project.ownerId !== opts.ownerId) return null;
  if (!shot.prompt.trim()) return null;
  const previous = await opts.repository.getGeneration(opts.previousGenerationId);
  const previousJob = previous?.jobId ? await opts.queue.get(previous.jobId) : null;
  const source = previousJob?.payload as VideoPayload | undefined;
  const hdRun = opts.hdRun ?? source?.hdRun;
  const draftId = hdRun?.shots.find(row => row.shotId === shot.id)?.draftJobId;
  const frozenDraft = draftId ? (await opts.queue.get(draftId))?.payload as VideoPayload | undefined : undefined;
  const continuityShot = frozenDraft ? { ...shot, cut: frozenDraft.shotCut ?? shot.cut, startImageAssetId: frozenDraft.startImageAssetId } : shot;
  const sequence = sequenceForShot(shot, source?.sequence, project.world.scene);
  const references = mergeReferences(sequence.references, shot.references);
  const priorSnapshot = (previousJob?.result as import("@riff/core").VideoResult | null)?.referenceSnapshot ?? (previousJob?.checkpoint as { referenceSnapshot?: import("@riff/core").ReferenceSnapshot } | null)?.referenceSnapshot;
  const startAsset = continuityShot.startImageAssetId ? await opts.repository.getAsset(continuityShot.startImageAssetId) : null;
  const shots = await allShots(opts.repository, project.id);
  const previousShot = shots.find((row) => row.index === shot.index - 1) ?? null;
  // An HD run leaves out the shots already in HD, and those it was not asked for, so it can come here from further back: this
  // shot still carries on from the clip right before it.
  const kept = previousShot?.latestGenerationId && hdRun?.shots.some(row => row.shotId === previousShot.id && (row.kept || row.left)) ? await opts.repository.getGeneration(previousShot.latestGenerationId) : null;
  const before = kept ?? previous;
  const lastAssetId = kept ? (kept.params as { lastAssetId?: string | null } | undefined)?.lastAssetId ?? null : opts.lastAssetId;
  const start = nextPayload({ generationId: before?.id ?? opts.previousGenerationId, lastAssetId }, continuityShot, startAsset ? { id: startAsset.id, source: startAsset.source } : null);
  // A draft that carries on needs the frame it starts from. HD is made from its draft as that was sent, so a shot that started
  // from its words alone starts from them again, and the run goes on.
  if (!start && opts.quality !== "final") return null;
  const inputs = framedInputs(references, start?.startImageAssetId ?? null, shot.stylePresetId ?? sequence.stylePresetId);
  const order = hdRun?.shots.filter(row => !row.kept && !row.within && !row.left).map(row => row.shotId) ?? shots.map(row => row.id);
  const followingId = order[order.indexOf(shot.id) + 1] ?? null;
  // Drafts carry on only into a shot that continues from this one; a hard cut was started with the render.
  const followingShot = followingId ? shots.find(row => row.id === followingId) : undefined;
  const thenShotId = opts.quality === "final" || followingShot?.cut === "continue" ? followingId : null;
  if (start?.startFrom === "previous") {
    await opts.repository.updateShot(shot.id, { startFrom: "previous", updatedAt: iso(systemClock.now()) });
    // The chain frame may sit a few frames before the end (a sharper one than the last). The shot before is cut there, so the
    // join shows the very frame this shot starts from. A trim the person set is left alone.
    const offsetMs = (before?.params as { lastFrameOffsetMs?: unknown } | undefined)?.lastFrameOffsetMs;
    const clip = before?.outputAssetId ? await opts.repository.getAsset(before.outputAssetId) : null;
    if (previousShot && previousShot.trimOutMs === null && typeof offsetMs === "number" && offsetMs > 0 && clip?.durationSec) {
      await opts.repository.updateShot(previousShot.id, { trimOutMs: Math.max(1, Math.round(clip.durationSec * 1000 - offsetMs)), updatedAt: iso(systemClock.now()) });
    }
  }
  const quality = opts.quality === "final" ? "final" : "draft";
  const jobs = await allVideoJobs(opts.queue, opts.ownerId);
  let draftJobId: string | undefined;
  if (quality === "final") {
    const draft = jobs.find((job) => {
      const p = job.payload as { shotId?: string; quality?: string };
      return p.shotId === shot.id && p.quality !== "final" && job.status === "succeeded";
    });
    if (!draft) return null;
    draftJobId = hdRun?.shots.find(row => row.shotId === shot.id)?.draftJobId ?? draft.id;
  }
  const matches = jobs.filter((job) => isChainKeyFor(job.idempotencyKey ?? "", shot.id, opts.previousGenerationId));
  const live = matches.find((job) => job.status === "queued" || job.status === "running" || job.status === "succeeded");
  if (live) return live;
  const chainKey = chainIdempotencyKey(shot.id, opts.previousGenerationId, matches.length);
  const refused = quality === "draft" ? leftOutFor(await shotRefusals(opts.queue, opts.ownerId), shot, project.world) : [];
  opts.log?.append({
    jobId: null,
    projectId: project.id,
    actor: "chain",
    action: "enqueue",
    stage: quality === "final" ? "hd" : "draft",
    detail: { shotId: shot.id, previousGenerationId: opts.previousGenerationId },
  });
  try {
    return await enqueueVideoJob({ storage: opts.storage, dataDir: opts.dataDir, log: opts.log,
      ownerId: opts.ownerId,
      body: {
        ...(quality !== "final" && shotClipModel(shot, project.world) ? { modelOverride: shotClipModel(shot, project.world) } : {}),
        // A shot that picks up from the last frame also carries on the motion: where the shot before ended and how its camera moved.
        prompt: [start?.startFrom === "previous" && previousShot ? `${continuityLine(previousShot, CAMERA_PRESETS)} ${shotWithContext(shot, sequence, project.world.format)}` : shotWithContext(shot, sequence, project.world.format), ...(await framedLines(opts.repository, references, start?.startImageAssetId ?? null, shot.stylePresetId ?? sequence.stylePresetId, shot.spec?.angles?.length ? "in-angles" : arrivingOf(shot.spec?.subjects), turnsIn(shot.spec)))].join(" "),
        shotCut: shot.cut,
        // The shot's own spec (speakers, setting, camera, what the critic checks), as for the first shot of a run. Its cast list
        // stays out: the frame already carries the people, and naming them would attach their pictures beside the frame.
        // Only how somebody looks who has changed is told, by name alone: their picture shows them as they no longer are.
        spec: { ...sentSpec(shot, project.aspectRatio, project.world.memory?.cast), subjects: (start?.startFrom === "previous" ? looksShown(shots, shots.findIndex((row) => row.id === shot.id)) : shot.spec?.subjects ?? []).filter((row) => row.changed || row.turns).map(({ castId: _picture, ...row }) => row) },
        durationSec: shot.durationSec,
        aspectRatio: project.aspectRatio,
        ...(project.aspectSource === "user" ? { strictOutput: true } : {}),
        cameraPresetId: shot.cameraPresetId,
        references: inputs.references,
        faceAnchors: references.filter((use) => use.source.type === "avatar" && use.role === "identity").map((use) => use.source.id),
        stylePresetId: inputs.stylePresetId,
        seed: sequence.seedPolicy === "fixed" ? sequence.seed : undefined,
        startImageAssetId: start?.startImageAssetId ?? null,
        mode: "image",
        generateAudio: opts.generateAudio === true,
        groupId: opts.groupId,
        projectId: project.id,
        shotId: shot.id,
        thenShotId,
        joinAfter: source?.joinAfter,
        quality,
        draftJobId,
        chainKey,
        // One look along a continue run: the draft keeps the model the run started on.
        ...(quality === "draft" && start?.startFrom === "previous" && source?.modelOverride ? { modelOverride: source.modelOverride } : {}),
        ...(refused.length ? { rejectedFaceModels: refused } : {}),
        // Retakes are counted along the run: a shot carried on from a second take is on its own second one, so a run in which
        // every check fails ends, where each shot counting afresh made several times more clips with every shot it carries on.
        ...(quality === "draft" && source?.qaTake ? { qaTake: source.qaTake } : {}),
      },
      sequence,
      referenceSnapshot: priorSnapshot,
      hdRun,
      continuationStartAssetId: quality === "final" ? start?.startImageAssetId : undefined,
      queue: opts.queue,
      settings: opts.settings,
      secrets: opts.secrets,
      repository: opts.repository,
      gates: opts.gates,
      hash: opts.hash,
    });
  } catch (e) {
    if (isRiffError(e, "budget")) {
      opts.log?.append({
        jobId: null,
        projectId: project.id,
        actor: "chain",
        action: "cap",
        detail: { shotId: shot.id, message: e.message },
      });
      return null;
    }
    if (isRiffError(e, "invalid_input")) {
      opts.log?.append({
        jobId: null,
        projectId: project.id,
        actor: "chain",
        action: "skip",
        detail: { shotId: shot.id, message: e.message },
      });
      return null;
    }
    throw e;
  }
}

export async function enqueueResumeShot(opts: {
  ownerId: string;
  projectId?: string;
  groupId: string;
  shotId: string;
  queue: JobQueue;
  settings: SettingsStore;
  storage?: Storage;
  dataDir?: string;
  secrets: SecretBox;
  repository: Repository;
  gates: GateStore;
  hash: HashFactory;
  log?: AgentLog;
}): Promise<Job> {
  const shot = await opts.repository.getShot(opts.shotId);
  if (!shot) throw invalidInput("That shot was not found.", "Reload the page.");
  const project = await opts.repository.getProject(shot.projectId);
  if (!project || project.ownerId !== opts.ownerId) throw invalidInput("That shot was not found.", "Reload the page.");
  const shots = await allShots(opts.repository, project.id);
  const idx = shots.findIndex((row) => row.id === shot.id);
  if (idx <= 0) {
    const jobs = await allVideoJobs(opts.queue, opts.ownerId);
    const failed = jobs.find(job => shotIdOf(job) === shot.id && job.status === "failed");
    if (!failed) throw invalidInput("Let it rip starts this shot.", "");
    const frozen = failed.payload as VideoPayload;
    const draftJobId = frozen.hdRun?.shots.find(row => row.shotId === shot.id)?.draftJobId ?? jobs.find(job => (job.payload as VideoPayload).shotId === shot.id && (job.payload as VideoPayload).quality === "draft" && job.status === "succeeded")?.id;
    return enqueueVideoJob({ storage: opts.storage, dataDir: opts.dataDir, ownerId: opts.ownerId, body: { ...frozen, draftSha256: frozen.draftSha256 ?? undefined, groupId: opts.groupId, draftJobId, chainKey: `resume:${failed.id}`, retry: true }, sequence: frozen.sequence, hdRun: frozen.hdRun,
      queue: opts.queue, settings: opts.settings, secrets: opts.secrets, repository: opts.repository, gates: opts.gates, hash: opts.hash });
  }
  const prev = shots[idx - 1];
  // A join the person set themselves is made as they ask.
  if (prev && endsUnclear(prev) && !shot.spec?.join?.kept) throw conflict(`Shot ${prev.index + 1} ends without a clear view of everyone in shot ${shot.index + 1}.`, `Change shot ${shot.index + 1} to a cut, so a picture of its own shows who is in it.`);
  let lastAssetId: string | null = null;
  let previousGenerationId = "none";
  if (prev?.latestGenerationId) {
    previousGenerationId = prev.latestGenerationId;
    const gen = await opts.repository.getGeneration(prev.latestGenerationId);
    const params = gen?.params as { lastAssetId?: unknown } | undefined;
    lastAssetId = typeof params?.lastAssetId === "string" ? params.lastAssetId : null;
  }
  const jobs = await allVideoJobs(opts.queue, opts.ownerId);
  const prevJob = jobs.find(job => (job.result as { generationId?: string } | null)?.generationId === previousGenerationId) ?? jobs.find(job => shotIdOf(job) === prev?.id);
  const generateAudio = (prevJob?.payload as { generateAudio?: boolean } | undefined)?.generateAudio === true;
  const job = await enqueueChainedShot({ storage: opts.storage, dataDir: opts.dataDir,
    ...opts,
    nextShotId: shot.id,
    previousGenerationId,
    lastAssetId,
    generateAudio,
    quality: (prevJob?.payload as VideoPayload | undefined)?.quality,
    hdRun: (prevJob?.payload as VideoPayload | undefined)?.hdRun,
  });
  if (!job) throw invalidInput("The previous shot has no frame yet.", "Add a first frame, or wait for the last frame.");
  return job;
}

/** A shot a cut-short run would have made next: its project, its place in the project, and the shot itself. */
export type WaitingShot = { projectId: string; projectTitle: string; shotId: string; index: number };

/**
 * The shots a Planner run named as its next one but never made, because the run was cut short (the app closed, the worker
 * restarted). Nothing is queued here: money moves only on a person's request, so each of these waits for the person, who
 * carries it on with Resume in the Planner (`enqueueResumeShot`). A hard cut, or a shot the take before it did not name as
 * its next one, was never asked for and is not listed.
 */
export async function cutShortChains(opts: { ownerId: string; queue: JobQueue; repository: Repository }): Promise<WaitingShot[]> {
  const projects = await listPlannerProjects(opts.repository, opts.ownerId);
  const jobs = await allVideoJobs(opts.queue, opts.ownerId);
  const waiting: WaitingShot[] = [];
  for (const project of projects) {
    const shots = await allShots(opts.repository, project.id);
    for (let i = 1; i < shots.length; i++) {
      const prev = shots[i - 1];
      const shot = shots[i];
      if (!prev?.latestGenerationId || !shot) continue;
      // It was not cut short: it waits for a picture of its own.
      if (endsUnclear(prev) && !shot.spec?.join?.kept) continue;
      const previousJob = jobs.find(job => job.result && (job.result as { generationId?: string }).generationId === prev.latestGenerationId);
      const previousPayload = previousJob?.payload as VideoPayload | undefined;
      if (previousPayload?.quality !== "final" && shot.cut !== "continue") continue;
      if (previousPayload && previousPayload.thenShotId !== shot.id) continue;
      if (jobs.some(job => shotIdOf(job) === shot.id && (job.payload as VideoPayload).quality === (previousPayload?.quality ?? "draft"))) continue;
      if (!(await opts.repository.getGeneration(prev.latestGenerationId))) continue;
      waiting.push({ projectId: project.id, projectTitle: project.title, shotId: shot.id, index: i });
    }
  }
  return waiting;
}
