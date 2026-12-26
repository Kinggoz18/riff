import {
  defaultCanvasFor,
  recastLengthLimits,
  type RecastLengthLimits,
  parseFinish,
  assertTrimPayload,
  conflict,
  invalidInput,
  iso,
  markupAsJson,
  newId,
  parseMarkup,
  shotName,
  systemClock,
  trimIdempotencyKey,
  type Asset,
  type ClipEffects,
  type MusicClip,
  type OverlayClip,
  type DeliveryCanvas,
  type BudgetCaps,
  type Clock,
  type Generation,
  type HashFactory,
  type Job,
  type JobQueue,
  type MarkupItem,
  type Project,
  type Repository,
  type SequenceClip,
  type Shot,
  type StitchFrozenClip,
  type TrimPayload,
  type VideoPayload,
} from "@riff/core";
import type { SecretBox } from "../secrets/secrets.js";
import type { SettingsStore } from "../settings/settings-store.js";
import type { GateStore } from "../ledger/gates.js";
import type { QaStore } from "../qa/store.js";
import { ensureEditorSequence, includeEditorShot } from "./sequence-api.js";
import { attachQa, type PublicQa } from "../qa/view.js";
import { clientForRole } from "../provider/for-role.js";
import { hasFilter } from "../ffmpeg/bin.js";
import { canFinish } from "../ffmpeg/finish.js";
import { ensurePlannerProject, findPlannerProject, enqueueReshootShot, patchPlannerShot } from "./plan-api.js";
import { enqueueStitchJob } from "./stitch-api.js";

export type EditorBlock = "queued" | "generating" | "failed" | "done" | "missing";

export type EditorTake = { generationId: string; assetId: string; jobId: string };

export type EditorShot = Shot & {
  authoredDurationSec: number;
  sourceShotId: string | null;
  rangeAdjusted: boolean;
  assetId: string | null;
  posterAssetId: string | null;
  durationMs: number;
  missing: boolean;
  block: EditorBlock;
  quality: "draft" | "final" | null;
  markup: MarkupItem[];
  takes: EditorTake[];
  effects: ClipEffects;
  /** A photo on the timeline (`SequenceClip.media`); absent for video. */
  media?: "still";
};

const clipEffectsOf = (clip: ClipEffects): ClipEffects => ({
  ...(clip.speed ? { speed: clip.speed } : {}), ...(clip.volume !== undefined ? { volume: clip.volume } : {}), ...(clip.crop ? { crop: clip.crop } : {}), ...(clip.fit ? { fit: clip.fit } : {}), ...(clip.background ? { background: clip.background } : {}),
  ...(clip.texts ? { texts: clip.texts } : {}), ...(clip.transitionIn ? { transitionIn: clip.transitionIn } : {}),
  ...(clip.finish ? { finish: clip.finish } : {}),
});

export type EditorJob = Job & { qa: PublicQa | null };

export type EditorMedia = { hasPoster: boolean; assetId: string; generationId: string | null; shotId: string | null; title: string; durationMs: number };

export type EditorView = {
  /** Uploaded sounds the sound track can use. */
  sounds: EditorMedia[];
  canvas: DeliveryCanvas | null;
  overlays: OverlayClip[];
  music: MusicClip[];
  media: EditorMedia[];
  sequenceRevision: number;
  canUndo: boolean;
  canRedo: boolean;
  project: Project | null;
  shots: EditorShot[];
  jobs: EditorJob[];
  canGenerate: boolean;
  budget: BudgetCaps;
  stitchAssetId: string | null;
  /** Which finishing steps this machine can run, by the ffmpeg filters it has. */
  finishAvailable: Record<"loudness" | "colourMatch" | "grade" | "grain" | "deflicker", boolean>;
};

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

async function allJobs(queue: JobQueue, ownerId: string): Promise<Job[]> {
  const items: Job[] = [];
  let cursor: string | undefined;
  for (;;) {
    const page = await queue.list(
      { ownerId, kind: ["video", "stitch", "export", "qa", "trim", "cutout"] },
      cursor ? { cursor, limit: 200 } : { limit: 200 },
    );
    items.push(...page.items);
    if (!page.nextCursor) break;
    cursor = page.nextCursor;
  }
  return items;
}

function videoJobFor(jobs: Job[], shotId: string): Job | undefined {
  return jobs.find((job) => job.kind === "video" && !(job.payload as VideoPayload).sequenceClip && (job.payload as VideoPayload).shotId === shotId);
}

function blockOf(job: Job | undefined, assetId: string | null): EditorBlock {
  if (job?.status === "queued") return "queued";
  if (job?.status === "running") return "generating";
  if (job?.status === "failed") return "failed";
  if (!assetId) return "missing";
  return "done";
}

export async function readEditor(opts: {
  ownerId: string;
  projectId?: string;
  repository: Repository;
  queue: JobQueue;
  settings: SettingsStore;
  secrets: SecretBox;
  qa: QaStore;
}): Promise<EditorView> {
  const project = await findPlannerProject(opts.repository, opts.ownerId, opts.projectId);
  const shots = project ? await allShots(opts.repository, project.id) : [];
  const sequence = project ? await ensureEditorSequence({ ...opts, projectId: project.id }) : null;
  const shotIds = new Set(shots.map(shot => shot.id));
  // A saved name is worked out again on every read, so a clip is always called what the Planner calls its shot.
  const shotOf = (id: string | null | undefined) => shots.find(shot => shot.id === id);
  // A clip may show a take its shot does not (a picked take, an HD or improved one): its job is listed too.
  const generations = new Set([...shots.map(shot => shot.latestGenerationId), ...(sequence?.clips ?? []).map(clip => clip.generationId)].filter(Boolean));
  const owned = project ? await allJobs(opts.queue, opts.ownerId) : [];
  const listed = owned.filter(job => {
    const payload = job.payload as { projectId?: string; shotId?: string };
    const result = job.result as { generationId?: string } | null;
    return payload.projectId === project?.id || (payload.shotId && shotIds.has(payload.shotId)) || (result?.generationId && generations.has(result.generationId)) || job.kind === "qa";
  });
  const qaJobs = listed.filter((job) => job.kind === "qa");
  const jobs = await attachQa({
    jobs: listed.filter((job) => job.kind !== "qa"),
    qaJobs,
    store: opts.qa,
    maxReshoots: opts.settings.getQa().maxReshoots,
    floor: opts.settings.getQa().floor,
    autoReshoot: opts.settings.getQa().autoReshoot,
  });
  let canGenerate = false;
  try {
    const { pick } = clientForRole({
      roles: opts.settings.getModelRoles(),
      role: "videoPreview",
      getKey: (kind) => opts.secrets.getText(kind),
    });
    canGenerate = Boolean(opts.secrets.getText(pick.provider));
  } catch {
    canGenerate = false;
  }
  let stitchAssetId = "";
  for (const job of jobs) {
    if ((job.kind !== "stitch" && job.kind !== "export") || job.status !== "succeeded") continue;
    const assetId = (job.result as { assetId?: unknown } | null)?.assetId;
    if (typeof assetId !== "string") continue;
    const asset = await opts.repository.getAsset(assetId);
    if (asset?.ownerId === opts.ownerId && asset.kind === "video") { stitchAssetId = asset.id; break; }
  }
  if (!project) {
    return {
      canvas: null, overlays: [], music: [], sequenceRevision: 0, canUndo: false, canRedo: false,
      media: [],
      sounds: [],
      project: null,
      shots: [],
      jobs,
      canGenerate,
      budget: opts.settings.getBudget(),
      stitchAssetId: stitchAssetId || null,
      finishAvailable: finishAvailability(),
    };
  }
  const media = new Map<string, EditorMedia>();
  const candidates = [...shots.map(shot => ({ generationId: shot.latestGenerationId, shotId: shot.id, title: shot.title })),
    ...listed.filter(job => job.kind === "video" && job.status === "succeeded").map(job => ({ generationId: (job.result as { generationId?: string } | null)?.generationId, shotId: (job.payload as VideoPayload).shotId, title: "" }))];
  for (const candidate of candidates) {
    const generation = candidate.generationId ? await opts.repository.getGeneration(candidate.generationId) : null;
    if (!generation || generation.ownerId !== opts.ownerId || generation.kind !== "video" || !generation.outputAssetId || media.has(generation.outputAssetId)) continue;
    const asset = await opts.repository.getAsset(generation.outputAssetId);
    if (asset?.ownerId !== opts.ownerId || asset.kind !== "video" || !asset.durationSec) continue;
    media.set(asset.id, { hasPoster: Boolean(asset.posterKey), assetId: asset.id, generationId: generation.id, shotId: candidate.shotId ?? null, title: shotName(asset.name || candidate.title || generation.prompt || "Clip", shotOf(candidate.shotId)), durationMs: Math.round(asset.durationSec * 1000) });
  }
  for (const row of owned) {
    if (row.kind !== "cutout" || row.status !== "succeeded") continue;
    const id = (row.result as { assetId?: string } | null)?.assetId;
    const asset = id && !media.has(id) ? await opts.repository.getAsset(id) : null;
    if (asset?.ownerId !== opts.ownerId || asset.kind !== "video" || !asset.durationSec) continue;
    media.set(asset.id, { hasPoster: Boolean(asset.posterKey), assetId: asset.id, generationId: null, shotId: null, title: asset.name || "Cutout", durationMs: Math.round(asset.durationSec * 1000) });
  }
  const enriched: EditorShot[] = [];
  for (const clip of sequence?.clips ?? []) {
    const source = shotOf(clip.shotId);
    const gen = clip.generationId ? await opts.repository.getGeneration(clip.generationId) : null;
    const candidate = clip.assetId ? await opts.repository.getAsset(clip.assetId) : null;
    const asset = candidate?.ownerId === opts.ownerId ? candidate : null;
    const shot: Shot = { id: clip.id, projectId: project.id, index: enriched.length, title: shotName(clip.title, source),
      prompt: source?.prompt ?? gen?.prompt ?? "Clip", durationSec: clip.sourceDurationMs / 1000,
      cameraPresetId: source?.cameraPresetId ?? null, stylePresetId: source?.stylePresetId ?? null,
      startFrom: source?.startFrom ?? "blank", startImageAssetId: source?.startImageAssetId ?? null,
      spec: source?.spec,
      mood: source?.mood ?? "", lighting: source?.lighting ?? "", framing: source?.framing ?? "", cut: source?.cut ?? "hard",
      references: source?.references ?? gen?.references ?? [], latestGenerationId: clip.generationId,
      trimInMs: clip.trimInMs, trimOutMs: clip.trimOutMs, createdAt: source?.createdAt ?? project.createdAt, updatedAt: source?.updatedAt ?? project.updatedAt };
    const recent = clip.shotId ? videoJobFor(listed, clip.shotId) : undefined;
    const selectedJob = listed.find(row => (row.result as { generationId?: string } | null)?.generationId === clip.generationId);
    const instanceWork = listed.find(row => row.kind === "video" && ["queued", "running"].includes(row.status) && (row.payload as VideoPayload).sequenceClip?.id === clip.id);
    const job = instanceWork ?? (clip.followShot !== false && recent && ["queued", "running"].includes(recent.status) ? recent : selectedJob ?? recent);
    const durationSec = clip.sourceDurationMs / 1000;
    const quality =
      job && (job.payload as VideoPayload).quality === "final"
        ? "final"
        : job || asset
          ? "draft"
          : null;
    const takes: EditorTake[] = [];
    for (const row of listed) {
      if (row.kind !== "video" || row.status !== "succeeded") continue;
      if ((row.payload as VideoPayload).shotId !== clip.shotId) continue;
      const result = row.result as { assetId?: unknown; generationId?: unknown } | null;
      const takeAsset = typeof result?.assetId === "string" ? result.assetId : "";
      const takeGen = typeof result?.generationId === "string" ? result.generationId : "";
      if (!takeAsset || !takeGen) continue;
      takes.push({ generationId: takeGen, assetId: takeAsset, jobId: row.id });
    }
    enriched.push({
      ...shot,
      sourceShotId: clip.shotId,
      authoredDurationSec: source?.durationSec ?? durationSec,
      rangeAdjusted: Boolean(clip.legacyTrim),
      assetId: asset?.id ?? null,
      posterAssetId: asset?.posterKey ? asset.id : null,
      durationMs: Math.max(0, Math.round(durationSec * 1000)),
      missing: Boolean(clip.assetId || shot.latestGenerationId) && !asset,
      block: blockOf(job, asset?.id ?? null),
      quality,
      markup: (() => {
        try {
          return parseMarkup(gen?.params.markup);
        } catch {
          return [];
        }
      })(),
      takes,
      effects: clipEffectsOf(clip),
      ...(clip.media === "still" ? { media: "still" as const } : {}),
    });
  }
  // A clip on the other tracks knows its file alone, and the media list knows whose take that is.
  const named = <T extends { assetId: string; title: string }>(rows: readonly T[]) => rows.map(row => ({ ...row, title: shotName(row.title, shotOf(media.get(row.assetId)?.shotId)) }));
  return {
    canvas: sequence?.canvas ?? (project.aspectSource === "user" ? defaultCanvasFor(project.aspectRatio) : null),
    overlays: named(sequence?.overlays ?? []), music: named(sequence?.music ?? []),
    sequenceRevision: sequence?.revision ?? 0, canUndo: sequence?.canUndo ?? false, canRedo: sequence?.canRedo ?? false,
    project,
    media: [...media.values()],
    sounds: await listSounds(opts.repository, opts.ownerId),
    shots: enriched,
    jobs,
    canGenerate,
    budget: opts.settings.getBudget(),
    stitchAssetId: stitchAssetId || null,
    finishAvailable: finishAvailability(),
  };
}

async function listSounds(repository: Repository, ownerId: string): Promise<EditorMedia[]> {
  const page = await repository.listAssets(ownerId, { kinds: ["audio"] }, { limit: 200 });
  return page.items.filter(row => row.durationSec).map(row => ({ hasPoster: false, assetId: row.id, generationId: null, shotId: null, title: row.name || "Sound", durationMs: Math.round((row.durationSec ?? 0) * 1000) }));
}

/** A step is offered only when this ffmpeg has the filters behind it. */
export function finishAvailability(has: (name: string) => boolean = hasFilter): EditorView["finishAvailable"] {
  return { loudness: canFinish("loudness", has), colourMatch: has("colorchannelmixer"), grade: canFinish("grade", has), grain: canFinish("grain", has), deflicker: has("deflicker") };
}

export async function patchEditorShot(opts: {
  ownerId: string;
  projectId?: string;
  shotId: string;
  patch: Parameters<typeof patchPlannerShot>[0]["patch"];
  repository: Repository;
}): Promise<Shot> {
  return patchPlannerShot(opts);
}

/** Move one clip within its owned edit, preserving a dense timeline order. */
export async function reorderEditorShot(opts: {
  ownerId: string; shotId: string; toIndex: number; repository: Repository;
}): Promise<Shot[]> {
  const shot = await opts.repository.getShot(opts.shotId);
  const project = shot ? await opts.repository.getProject(shot.projectId) : null;
  if (!shot || project?.ownerId !== opts.ownerId) throw invalidInput("The clip could not be moved.", "Reload the page.");
  if (!Number.isInteger(opts.toIndex) || opts.toIndex < 0) throw invalidInput("That position is not valid.", "Pick a place in the timeline.");
  return opts.repository.moveShot(shot.id, opts.toIndex);
}

export async function enqueueEditorReshoot(opts: {
  ownerId: string;
  projectId?: string;
  groupId: string;
  shotId: string;
  clipId?: string;
  expectedRevision?: number;
  generateAudio?: boolean;
  startImageAssetId?: string | null;
  note?: string;
  onVerdict?: Parameters<typeof enqueueReshootShot>[0]["onVerdict"];
  queue: JobQueue;
  settings: SettingsStore;
  secrets: SecretBox;
  repository: Repository;
  gates: GateStore;
  hash: HashFactory;
}) {
  let generationId: string | null | undefined;
  let shotId = opts.shotId;
  if (opts.clipId) {
    const project = await findPlannerProject(opts.repository, opts.ownerId, opts.projectId);
    if (!project) throw invalidInput("This edit was not found.", "Choose a project.");
    const sequence = await ensureEditorSequence({ ...opts, projectId: project.id });
    if (typeof opts.expectedRevision === "number" && sequence.revision !== opts.expectedRevision) throw conflict("The edit changed in another window.", "Reload before reshooting.");
    const clip = sequence.clips.find(clip => clip.id === opts.clipId);
    if (!clip?.shotId) throw invalidInput("That clip was not found.", "Choose a clip.");
    generationId = clip.generationId;
    shotId = clip.shotId;
  }
  return enqueueReshootShot({
    ownerId: opts.ownerId,
    groupId: opts.groupId,
    shotId,
    generationId,
    sequenceClipId: opts.clipId,
    generateAudio: opts.generateAudio,
    startImageAssetId: opts.startImageAssetId,
    note: opts.note,
    onVerdict: opts.onVerdict,
    queue: opts.queue,
    settings: opts.settings,
    secrets: opts.secrets,
    repository: opts.repository,
    gates: opts.gates,
    hash: opts.hash,
  });
}

export async function saveEditorMarkup(opts: {
  ownerId: string;
  projectId?: string;
  shotId: string;
  markup: unknown;
  clipId?: string;
  expectedRevision?: number;
  repository: Repository;
}): Promise<MarkupItem[]> {
  let generationId: string | null = null;
  if (opts.clipId) {
    const project = await findPlannerProject(opts.repository, opts.ownerId, opts.projectId);
    if (!project) throw invalidInput("The mark-up could not be saved.", "Choose a project.");
    const sequence = await ensureEditorSequence({ ...opts, projectId: project.id });
    if (typeof opts.expectedRevision === "number" && sequence.revision !== opts.expectedRevision) throw conflict("The edit changed in another window.", "Reload the sequence before saving this mark-up.");
    generationId = sequence.clips.find(clip => clip.id === opts.clipId)?.generationId ?? null;
  } else {
    const shot = await opts.repository.getShot(opts.shotId);
    const project = shot ? await opts.repository.getProject(shot.projectId) : null;
    if (!shot || project?.ownerId !== opts.ownerId) throw invalidInput("The mark-up could not be saved.", "Try again.");
    generationId = shot.latestGenerationId;
  }
  const gen = generationId ? await opts.repository.getGeneration(generationId) : null;
  if (!gen || gen.ownerId !== opts.ownerId) throw invalidInput("This clip is missing.", "Choose a finished take.");
  const markup = parseMarkup(opts.markup);
  await opts.repository.saveGeneration({
    ...gen,
    params: { ...gen.params, markup: markupAsJson(markup) },
  });
  return markup;
}

export async function pickEditorTake(opts: {
  ownerId: string;
  projectId?: string;
  shotId: string;
  generationId: string;
  repository: Repository;
  clock?: Clock;
}): Promise<Shot> {
  const clock = opts.clock ?? systemClock;
  const shot = await opts.repository.getShot(opts.shotId);
  if (!shot) throw invalidInput("That take was not found.", "Reload the page.");
  const project = await opts.repository.getProject(shot.projectId);
  if (!project || project.ownerId !== opts.ownerId) throw invalidInput("That take was not found.", "Reload the page.");
  const gen = await opts.repository.getGeneration(opts.generationId);
  if (!gen || gen.ownerId !== opts.ownerId || !gen.outputAssetId) {
    throw invalidInput("That take was not found.", "Reload the page.");
  }
  return opts.repository.updateShot(shot.id, { latestGenerationId: gen.id, updatedAt: iso(clock.now()) });
}

export async function enqueueEditorSaveClip(opts: {
  ownerId: string;
  projectId?: string;
  groupId: string;
  shotId: string;
  name: string;
  clipId?: string;
  expectedRevision?: number;
  queue: JobQueue;
  repository: Repository;
  /** The lengths the Recast model takes (`recastSourceLimits`); Riff's fallback when not given. */
  limits?: Pick<RecastLengthLimits, "minSec" | "maxSec">;
}): Promise<Job<TrimPayload>> {
  const name = opts.name.trim();
  if (!name) throw invalidInput("The clip needs a name.", "");
  const project = await findPlannerProject(opts.repository, opts.ownerId, opts.projectId);
  if (!project) throw invalidInput("The clip could not be saved.", "Try again.");
  let shotId = opts.shotId;
  let assetId = "";
  let storageKey: string | undefined;
  let trimInMs = 0;
  let trimOutMs: number | null = null;
  if (opts.clipId) {
    const sequence = await ensureEditorSequence({ ownerId: opts.ownerId, projectId: project.id, repository: opts.repository });
    if (typeof opts.expectedRevision === "number" && sequence.revision !== opts.expectedRevision) {
      throw conflict("The edit changed in another window.", "Reload the sequence before saving this clip.");
    }
    const clip = sequence.clips.find((row) => row.id === opts.clipId);
    if (!clip?.assetId) throw invalidInput("This clip is missing.", "Reshoot the shot.");
    const asset = await opts.repository.getAsset(clip.assetId);
    if (!asset || asset.ownerId !== opts.ownerId || asset.kind !== "video") {
      throw invalidInput("This clip is missing.", "Reshoot the shot.");
    }
    shotId = clip.shotId ?? clip.id;
    assetId = asset.id;
    storageKey = asset.storageKey;
    if (clip.legacyTrim) throw invalidInput("Review this clip before saving.", "Set In and Out inside its source.");
    trimInMs = clip.trimInMs;
    trimOutMs = clip.trimOutMs;
  } else {
    const shot = await opts.repository.getShot(opts.shotId);
    if (!shot) throw invalidInput("The clip could not be saved.", "Try again.");
    const owned = await opts.repository.getProject(shot.projectId);
    if (!owned || owned.ownerId !== opts.ownerId) throw invalidInput("The clip could not be saved.", "Try again.");
    const gen = shot.latestGenerationId ? await opts.repository.getGeneration(shot.latestGenerationId) : null;
    if (!gen?.outputAssetId) throw invalidInput("This clip is missing.", "Reshoot the shot.");
    shotId = shot.id;
    assetId = gen.outputAssetId;
    trimInMs = shot.trimInMs;
    trimOutMs = shot.trimOutMs;
  }
  const payload = assertTrimPayload({ shotId, assetId, name, trimInMs, trimOutMs, ...(opts.clipId ? { clipId: opts.clipId, storageKey } : {}) });
  return opts.queue.enqueue<TrimPayload>({
    ownerId: opts.ownerId,
    kind: "trim",
    payload,
    groupId: opts.groupId,
    idempotencyKey: trimIdempotencyKey(payload),
    freshIfDead: true,
    timeoutMs: 10 * 60 * 1000,
    maxAttempts: 1,
  });
}

export async function enqueueEditorExport(opts: {
  ownerId: string;
  projectId?: string;
  groupId: string;
  replace?: boolean;
  expectedRevision?: number;
  /** Finishing steps for this export; refused when malformed. */
  finish?: unknown;
  queue: JobQueue;
  repository: Repository;
  hash: HashFactory;
}) {
  const finish = parseFinish(opts.finish);
  const project = await findPlannerProject(opts.repository, opts.ownerId, opts.projectId);
  if (!project) throw invalidInput("Shot 1 has no clip yet.", "Plan a short, or let one rip.");
  const sequence = await ensureEditorSequence({ ownerId: opts.ownerId, projectId: project.id, repository: opts.repository });
  if (typeof opts.expectedRevision === "number" && sequence.revision !== opts.expectedRevision) {
    throw conflict("The edit changed in another window.", "Reload the sequence before exporting.");
  }
  if (sequence.clips.length === 0) throw invalidInput("Shot 1 has no clip yet.", "Plan a short, or let one rip.");
  // Called what the timeline calls it: its place there is not always its number in the film.
  const unmade = async (clip: SequenceClip) => invalidInput(`${shotName(clip.title, clip.shotId ? await opts.repository.getShot(clip.shotId) : null)} has no clip yet.`, "Let that shot finish, then stitch.");
  const frozen: StitchFrozenClip[] = [];
  for (let i = 0; i < sequence.clips.length; i++) {
    const clip = sequence.clips[i]!;
    if (clip.legacyTrim) throw invalidInput(`Review clip ${i + 1} before exporting.`, "Set In and Out inside its source.");
    if (!clip.assetId) throw await unmade(clip);
    const asset = await opts.repository.getAsset(clip.assetId);
    const still = clip.media === "still";
    if (!asset || asset.ownerId !== opts.ownerId || asset.kind !== (still ? "image" : "video")) {
      throw still ? invalidInput(`The photo in place ${i + 1} is missing.`, "Remove it or add it again.") : await unmade(clip);
    }
    if (still) {
      // A photo holds for as long as it is trimmed to; it is made into exactly that much video, so it needs no trim.
      const holdMs = (clip.trimOutMs ?? clip.sourceDurationMs) - clip.trimInMs;
      frozen.push({ clipId: clip.id, generationId: null, storageKey: asset.storageKey, sourceDurationMs: holdMs, shotId: clip.id, assetId: asset.id, inMs: 0, outMs: null, still: true, ...clipEffectsOf(clip) });
      continue;
    }
    frozen.push({
      clipId: clip.id, generationId: clip.generationId, storageKey: asset.storageKey, sourceDurationMs: clip.sourceDurationMs,
      shotId: clip.shotId ?? clip.id,
      assetId: asset.id,
      inMs: clip.trimInMs,
      outMs: clip.trimOutMs,
      ...clipEffectsOf(clip),
    });
  }
  const frozenTrack = async <T extends { assetId: string; title: string; media?: "still" }>(rows: T[], what: string, allowAudio = false) => {
    const out: Array<T & { storageKey: string }> = [];
    for (const row of rows) {
      const asset = await opts.repository.getAsset(row.assetId);
      const kind = row.media === "still" ? "image" : "video";
      if (!asset || asset.ownerId !== opts.ownerId || (asset.kind !== kind && !(allowAudio && asset.kind === "audio"))) throw invalidInput(`${what} "${row.title}" is missing.`, "Remove it or add the clip again.");
      out.push({ ...row, storageKey: asset.storageKey });
    }
    return out;
  };
  const overlays = await frozenTrack(sequence.overlays, "The overlay");
  const music = await frozenTrack(sequence.music, "The sound clip", true);
  return enqueueStitchJob({
    overlays: overlays.length ? overlays : undefined,
    music: music.length ? music : undefined,
    ownerId: opts.ownerId,
    projectId: opts.projectId,
    groupId: opts.groupId,
    quality: "draft",
    faststart: true,
    replace: opts.replace === true,
    clips: frozen,
    sequenceRevision: sequence.revision,
    canvas: sequence.canvas ?? (project.aspectSource === "user" ? defaultCanvasFor(project.aspectRatio) : null),
    ...(finish ? { finish } : {}),
    queue: opts.queue,
    repository: opts.repository,
    hash: opts.hash,
  });
}

async function generationForAsset(repository: Repository, ownerId: string, assetId: string): Promise<Generation | null> {
  let cursor: string | undefined;
  for (;;) {
    const page = await repository.listGenerations(ownerId, cursor ? { cursor, limit: 200 } : { limit: 200 });
    const found = page.items.find((row) => row.outputAssetId === assetId);
    if (found) return found;
    if (!page.nextCursor) return null;
    cursor = page.nextCursor;
  }
}

async function shotForOutput(repository: Repository, shots: Shot[], outputAssetId: string): Promise<Shot | null> {
  for (const shot of shots) {
    if (!shot.latestGenerationId) continue;
    const gen = await repository.getGeneration(shot.latestGenerationId);
    if (gen?.outputAssetId === outputAssetId) return shot;
  }
  return null;
}

export async function addEditorClip(opts: {
  ownerId: string;
  projectId?: string;
  jobId?: string;
  assetId?: string;
  name?: string;
  /** Place the new clip right after this clip, when it is in the edit. */
  afterClipId?: string;
  repository: Repository;
  queue?: JobQueue;
  clock?: Clock;
}): Promise<{ projectId: string; projectTitle: string; shotId: string }> {
  const clock = opts.clock ?? systemClock;
  let generation: Generation | null = null;
  let asset: Asset | null = null;
  if (opts.jobId) {
    if (!opts.queue) throw invalidInput("The clip could not be added.", "Reload the page.");
    const job = await opts.queue.get(opts.jobId);
    if (!job || job.ownerId !== opts.ownerId) throw invalidInput("The clip could not be added.", "Reload the page.");
    if (job.kind === "image") throw invalidInput("Add a clip to the edit.", "Stills stay in Library.");
    if (job.status !== "succeeded") throw invalidInput("Let that clip finish, then add it.", "");
    const result = job.result && typeof job.result === "object" ? (job.result as Record<string, unknown>) : {};
    const generationId = typeof result.generationId === "string" ? result.generationId : "";
    const assetId = typeof result.assetId === "string" ? result.assetId : opts.assetId ?? "";
    if (generationId) generation = await opts.repository.getGeneration(generationId);
    if (!generation && assetId) generation = await generationForAsset(opts.repository, opts.ownerId, assetId);
    if (assetId) asset = await opts.repository.getAsset(assetId);
  } else if (opts.assetId) {
    asset = await opts.repository.getAsset(opts.assetId);
    if (!asset || asset.ownerId !== opts.ownerId) throw invalidInput("The clip could not be added.", "Reload the page.");
    if (asset.kind !== "video") throw invalidInput("Add a clip to the edit.", "Stills stay in Library.");
    generation = await generationForAsset(opts.repository, opts.ownerId, asset.id);
  } else {
    throw invalidInput("The clip could not be added.", "Reload the page.");
  }
  if (asset && asset.kind !== "video") throw invalidInput("Add a clip to the edit.", "Stills stay in Library.");
  if (!generation && asset) {
    generation = await opts.repository.saveGeneration({
      id: newId("generation", clock),
      ownerId: opts.ownerId,
      kind: "video",
      prompt: "Clip",
      model: "clip",
      params: {},
      references: [],
      jobId: opts.jobId ?? null,
      outputAssetId: asset.id,
      seed: null,
      createdAt: iso(clock.now()),
    });
  }
  const outputId = generation?.outputAssetId;
  if (!generation || !outputId) throw invalidInput("The clip could not be added.", "Reload the page.");
  const outAsset = asset?.id === outputId ? asset : await opts.repository.getAsset(outputId);
  if (!outAsset || outAsset.kind !== "video") throw invalidInput("Add a clip to the edit.", "Stills stay in Library.");
  const project = await ensurePlannerProject({ ownerId: opts.ownerId, repository: opts.repository, clock, projectId: opts.projectId });
  const shots = await allShots(opts.repository, project.id);
  const sameGen = shots.find((shot) => shot.latestGenerationId === generation.id);
  if (sameGen) return includeEditorShot({ ...opts, projectId: project.id, shot: sameGen });
  const sameOut = await shotForOutput(opts.repository, shots, outputId);
  if (sameOut) return includeEditorShot({ ...opts, projectId: project.id, shot: sameOut });
  const now = iso(clock.now());
  const index = shots.length;
  const shotId = newId("shot", clock);
  const durationSec =
    outAsset.durationSec && Number.isFinite(outAsset.durationSec) && outAsset.durationSec >= 1
      ? Math.max(1, Math.round(outAsset.durationSec))
      : 4;
  await opts.repository.insertShot({
    id: shotId,
    projectId: project.id,
    index,
    title: outAsset.name || opts.name?.trim().slice(0, 80) || `Shot ${index + 1}`,
    prompt: generation.prompt.trim() || "Clip",
    durationSec,
    cameraPresetId: null,
    stylePresetId: null,
    startFrom: "blank",
    startImageAssetId: null,
    mood: "",
    lighting: "",
    framing: "",
    cut: index === 0 ? "hard" : "continue",
    references: generation.references ?? [],
    latestGenerationId: generation.id,
    trimInMs: 0,
    trimOutMs: null,
    createdAt: now,
    updatedAt: now,
  });
  const placed = await includeEditorShot({ ...opts, projectId: project.id, shot: (await opts.repository.getShot(shotId))! });
  // A new shot joins the end of the edit; one made from a clip in it (a Recast of that clip) moves to sit right after it.
  if (opts.afterClipId) {
    const sequence = await ensureEditorSequence({ ownerId: opts.ownerId, projectId: project.id, repository: opts.repository });
    const from = sequence.clips.findIndex(clip => clip.id === placed.shotId);
    const after = sequence.clips.findIndex(clip => clip.id === opts.afterClipId);
    if (from >= 0 && after >= 0 && from !== after + 1) {
      await opts.repository.changeSequence(opts.ownerId, project.id, sequence.revision, { action: "move", clipId: placed.shotId, toIndex: from > after ? after + 1 : after });
    }
  }
  return placed;
}



/**
 * Cut an owned video to [trimInMs, trimOutMs) as a new clip, through the same trim job as Save clip.
 * The original stays as it is; the new clip is saved to the Library under `name`.
 */
export async function enqueueAssetTrim(opts: {
  ownerId: string;
  groupId: string;
  assetId: string;
  name: string;
  trimInMs: number;
  trimOutMs: number;
  queue: JobQueue;
  repository: Repository;
  /** The lengths the Recast model takes (`recastSourceLimits`); Riff's fallback when not given. */
  limits?: Pick<RecastLengthLimits, "minSec" | "maxSec">;
}): Promise<Job<TrimPayload>> {
  const name = opts.name.trim();
  if (!name) throw invalidInput("The clip needs a name.", "");
  const asset = await opts.repository.getAsset(opts.assetId);
  if (!asset || asset.ownerId !== opts.ownerId || asset.kind !== "video") throw invalidInput("This clip is missing.", "Add the source clip again.");
  const inMs = Math.round(opts.trimInMs);
  const outMs = Math.round(opts.trimOutMs);
  const totalMs = asset.durationSec !== null && Number.isFinite(asset.durationSec) ? Math.round(asset.durationSec * 1000) : null;
  if (!Number.isInteger(inMs) || !Number.isInteger(outMs) || inMs < 0 || outMs <= inMs || (totalMs !== null && outMs > totalMs + 50)) {
    throw invalidInput("Set In before Out, inside the clip.", "Move the handles and try again.");
  }
  const length = outMs - inMs;
  const limits = opts.limits ?? recastLengthLimits(null, null);
  if (length < Math.round(limits.minSec * 1000) || length > Math.round(limits.maxSec * 1000)) throw invalidInput(`Keep between ${limits.minSec} and ${limits.maxSec} seconds.`, "Move the handles and try again.");
  const payload = assertTrimPayload({ shotId: `asset:${asset.id}`, assetId: asset.id, name, trimInMs: inMs, trimOutMs: outMs });
  return opts.queue.enqueue<TrimPayload>({
    ownerId: opts.ownerId,
    kind: "trim",
    payload,
    groupId: opts.groupId,
    idempotencyKey: trimIdempotencyKey(payload),
    freshIfDead: true,
    timeoutMs: 10 * 60 * 1000,
    maxAttempts: 1,
  });
}
