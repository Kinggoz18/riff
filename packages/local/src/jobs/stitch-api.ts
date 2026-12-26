import { stitch } from "../ffmpeg/stitch.js";
import {
  assertStitchPayload,
  emptyStitchPayload,
  invalidInput,
  stitchIdempotencyKey,
  type HashFactory,
  type Job,
  type JobQueue,
  type Storage,
  type Repository,
  type Shot,
  type StitchPayload,
  type VideoPayload,
  type HdRun,
  type StitchFrozenClip,
  markContinueJoins,
  planHd,
  type DeliveryCanvas,
} from "@riff/core";
import type { SecretBox } from "../secrets/secrets.js";
import type { SettingsStore } from "../settings/settings-store.js";
import type { GateStore } from "../ledger/gates.js";
import { findPlannerProject } from "./plan-api.js";
import { enqueueVideoJob } from "./video-api.js";
import { lipSyncedClips, plannerMix, plannerTracks, soundKey, withPlannerText } from "./planner-sound.js";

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

async function allJobs(queue: JobQueue, ownerId: string, kind: Array<"video" | "edit" | "stitch">): Promise<Job[]> {
  const items: Job[] = [];
  let cursor: string | undefined;
  for (;;) {
    const page = await queue.list({ ownerId, kind }, cursor ? { cursor, limit: 200 } : { limit: 200 });
    items.push(...page.items);
    if (!page.nextCursor) break;
    cursor = page.nextCursor;
  }
  return items;
}

async function clipAssetIds(repository: Repository, shots: Shot[]): Promise<string[]> {
  const ids: string[] = [];
  for (let i = 0; i < shots.length; i++) {
    const shot = shots[i];
    if (!shot?.latestGenerationId) throw invalidInput(`Shot ${i + 1} has no clip yet.`, "Let that shot finish, then stitch.");
    const gen = await repository.getGeneration(shot.latestGenerationId);
    if (!gen?.outputAssetId) throw invalidInput(`Shot ${i + 1} has no clip yet.`, "Let that shot finish, then stitch.");
    ids.push(gen.outputAssetId);
  }
  return ids;
}

export async function enqueueStitchJob(opts: {
  ownerId: string;
  projectId?: string;
  groupId: string;
  quality?: StitchPayload["quality"];
  faststart?: boolean;
  replace?: boolean;
  /** Join only these shots, kept in project order. Absent joins every shot. */
  shotIds?: string[];
  /** When set, freezes this order/bytes/trim set instead of reading live shot rows. */
  clips?: StitchFrozenClip[];
  sequenceRevision?: number;
  canvas?: DeliveryCanvas | null;
  overlays?: StitchPayload["overlays"];
  music?: StitchPayload["music"];
  /** Finishing steps for the export; absent or off leaves the edit as joined. */
  finish?: unknown;
  /** False for automatic joins: a failed join waits for the person to try again. */
  retryDead?: boolean;
  queue: JobQueue;
  repository: Repository;
  hash: HashFactory;
}): Promise<Job<StitchPayload>> {
  const groupId = opts.groupId.trim();
  if (!groupId || groupId.length > 80) throw invalidInput("The session is not valid.", "Reload the page.");
  const project = await findPlannerProject(opts.repository, opts.ownerId, opts.projectId);
  if (!project) throw invalidInput("Plan the shots first.", "");
  let clips: StitchFrozenClip[];
  if (opts.clips !== undefined) {
    if (!opts.clips.length) throw invalidInput("The sequence is empty.", "Add a clip before exporting.");
    clips = opts.clips;
  } else {
    let shots = await allShots(opts.repository, project.id);
    if (opts.shotIds) {
      const wanted = new Set(opts.shotIds);
      shots = shots.filter((shot) => wanted.has(shot.id));
      if (shots.length !== wanted.size) throw invalidInput("A chosen shot was not found.", "Reload the page.");
      if (shots.length < 2) throw invalidInput("Choose at least two clips to join.", "");
    }
    if (shots.length === 0) throw invalidInput("Shot 1 has no clip yet.", "Let that shot finish, then stitch.");
    const assetIds = await clipAssetIds(opts.repository, shots);
    clips = shots.map((s, i) => ({
      shotId: s.id,
      assetId: assetIds[i]!,
      inMs: s.trimInMs,
      outMs: s.trimOutMs,
    }));
  }
  const plannerJoin = opts.clips === undefined && opts.music === undefined;
  // A Planner join uses each shot's lip-synced clip where there is one, the draft cut as the HD cut does; that clip carries
  // its own voice, so its line is not laid over it again.
  const synced = plannerJoin ? await lipSyncedClips({ ownerId: opts.ownerId, projectId: project.id, queue: opts.queue, clips }) : { clips, synced: new Set<string>(), placed: new Map<string, number>() };
  clips = markContinueJoins(synced.clips, await allShots(opts.repository, project.id));
  // A Planner join carries the short's voices and music. The Editor sends its own sound tracks.
  const planned = plannerJoin ? await plannerTracks({ ownerId: opts.ownerId, project, clips, queue: opts.queue, repository: opts.repository, synced: synced.synced, placed: synced.placed }) : [];
  const music = opts.music ?? (planned.length ? planned : undefined);
  // A Planner join also carries its captions and end card as text on the clips.
  if (plannerJoin) clips = await withPlannerText({ project, clips, tracks: planned, repository: opts.repository, synced: synced.synced, placed: synced.placed });
  // A Planner join has its room tone, leaves at the platform's loudness and is checked: its mix says how.
  const mix = plannerJoin ? await plannerMix({ ownerId: opts.ownerId, project, clips, tracks: planned, queue: opts.queue, repository: opts.repository, synced: synced.synced, placed: synced.placed }) : undefined;
  const payload = assertStitchPayload({
    ...emptyStitchPayload(),
    // Joined at the clips' own frame rate where they share one: at the app's 30, one frame in five of a 24-frame clip is shown twice.
    ...(plannerJoin ? { ownRate: true as const } : {}),
    projectId: project.id,
    shotIds: clips.map((c) => c.shotId),
    quality: opts.quality === "final" ? "final" : "draft",
    faststart: opts.faststart !== false,
    clips,
    ...(opts.canvas !== undefined ? { canvas: opts.canvas } : {}),
    ...(opts.overlays ? { overlays: opts.overlays } : {}),
    ...(music ? { music } : {}),
    ...(opts.finish !== undefined ? { finish: opts.finish } : {}),
    ...(mix ? { mix } : {}),
    ...(opts.sequenceRevision !== undefined ? { sequenceRevision: opts.sequenceRevision } : {}),
  });
  const assetIds = clips.map((c) => c.assetId);
  const trims = clips.map((c) => ({ inMs: c.inMs, outMs: c.outMs }));
  return opts.queue.enqueue<StitchPayload>({
    ownerId: opts.ownerId,
    kind: "stitch",
    payload,
    groupId,
    idempotencyKey: opts.replace ? undefined : stitchIdempotencyKey(payload, assetIds, opts.hash(), trims),
    // Joining again after a failed or cancelled join starts a new one. The automatic join after the last draft does not retry on its own.
    freshIfDead: opts.retryDead !== false,
    timeoutMs: joinTimeoutMs(clips),
    maxAttempts: 1,
  });
}

/** How long a join may take: half an hour, and more for a long film. A small server makes a minute of a finished film in well over ten. */
export function joinTimeoutMs(clips: ReadonlyArray<{ inMs: number; outMs: number | null; sourceDurationMs?: number }>): number {
  const minute = 60 * 1000, film = clips.reduce((sum, clip) => sum + Math.max(0, (clip.outMs ?? clip.sourceDurationMs ?? 15_000) - clip.inMs), 0);
  return Math.min(180 * minute, Math.max(30 * minute, film * 30));
}

export async function enqueuePlannerHd(opts: {
  ownerId: string;
  projectId?: string;
  groupId: string;
  generateAudio?: boolean;
  /** Only these shots, when not the whole cut. The film is joined again once every shot is in HD. */
  shotIds?: readonly string[];
  queue: JobQueue;
  settings: SettingsStore;
  storage?: Storage;
  dataDir?: string;
  secrets: SecretBox;
  repository: Repository;
  gates: GateStore;
  hash: HashFactory;
}): Promise<Job> {
  const project = await findPlannerProject(opts.repository, opts.ownerId, opts.projectId);
  if (!project) throw invalidInput("Plan the shots first.", "");
  const shots = await allShots(opts.repository, project.id);
  if (!shots.length) throw invalidInput("Plan the shots first.", "");
  if (opts.shotIds?.some(id => !shots.some(shot => shot.id === id))) throw invalidInput("A chosen shot was not found.", "Reload the page.");
  const jobs = await allJobs(opts.queue, opts.ownerId, ["video", "edit", "stitch"]);
  const plan = planHd(shots, jobs.filter(job => job.kind !== "stitch" || (job.payload as StitchPayload).projectId === project.id), opts.shotIds?.length ? new Set(opts.shotIds) : undefined);
  if (plan.problem) throw invalidInput(plan.problem.message, plan.problem.hint);
  const { cut, run, make } = plan;
  const frozen = run.filter(row => make.includes(row.shotId));
  if (frozen.some(row => (jobs.find(job => job.id === row.draftJobId)?.payload as VideoPayload | undefined)?.joinAfter === false)) {
    const sha = (cut.result as { artifactSha256?: string } | null)?.artifactSha256;
    if (!sha || !await opts.gates.valid(cut.id, "use-take", sha)) throw invalidInput("The cut is not approved yet.", "Choose Use this take in Review, then make it HD.");
  }
  // One HD run of a cut at a time: asked twice, the one going on is the answer. Asked again once it ended, stopped or failed, it
  // is a run of its own, which makes what that one left.
  const runs = jobs.filter(job => job.kind === "video" && (job.payload as VideoPayload).hdRun?.cutId === cut.id);
  const going = runs.find(job => job.status === "queued" || job.status === "running");
  if (going) return going;
  const earlier = new Set(runs.map(job => (job.payload as VideoPayload).hdRun!.id ?? "")).size;
  const again = earlier ? `r${earlier}` : undefined;
  const hdRun: HdRun = { cutId: cut.id, ...(again ? { id: again } : {}), shots: run };
  return enqueueVideoJob({ storage: opts.storage, dataDir: opts.dataDir,
    ownerId: opts.ownerId,
    body: { quality: "final", draftJobId: frozen[0]!.draftJobId, groupId: opts.groupId, thenShotId: frozen[1]?.shotId ?? null, chainKey: ["hd", cut.id, frozen[0]!.shotId, again].filter(Boolean).join(":") },
    hdRun,
    queue: opts.queue, settings: opts.settings, secrets: opts.secrets, repository: opts.repository, gates: opts.gates, hash: opts.hash,
  });
}

/** Names one HD run: its cut, and which run of that cut it is after the first. */
const runKey = (run: HdRun | undefined) => (run ? `${run.cutId}${run.id ? `:${run.id}` : ""}` : "");

export async function enqueueFinalStitch(opts: {
  ownerId: string; groupId: string; projectId: string; hdRun?: HdRun;
  queue: JobQueue; repository: Repository; hash: HashFactory;
  /** Syncs again the talking shots whose new HD clips are not synced, when the short was lip synced before; true when it started any. */
  resync?: ResyncLipSync;
}): Promise<Job | null> {
  const project = await opts.repository.getProject(opts.projectId);
  if (!project || project.ownerId !== opts.ownerId) return null;
  const jobs = await allJobs(opts.queue, opts.ownerId, ["video"]);
  const run = opts.hdRun ?? jobs.filter(job => (job.payload as VideoPayload).projectId === project.id).map(job => (job.payload as VideoPayload).hdRun).find(Boolean);
  const selected: Array<Pick<HdRun["shots"][number], "shotId" | "inMs" | "outMs" | "kept">> = run?.shots ?? (await allShots(opts.repository, project.id)).map(shot => ({ shotId: shot.id, inMs: shot.trimInMs, outMs: shot.trimOutMs }));
  // A run asked for some of the shots leaves the others as drafts: there is no HD film to join yet.
  if (selected.length === 0 || run?.shots.some(shot => shot.left)) return null;
  const clips: StitchFrozenClip[] = [];
  for (const shot of selected) {
    if (shot.kept) { clips.push({ shotId: shot.shotId, assetId: shot.kept, inMs: shot.inMs, outMs: shot.outMs }); continue; }
    const hd = jobs.find(job => {
      const p = job.payload as VideoPayload;
      return p.projectId === project.id && (p.shotId === shot.shotId || p.shotGroup?.shotIds.includes(shot.shotId)) && p.quality === "final" && (!run || runKey(p.hdRun) === runKey(run)) && job.status === "succeeded";
    });
    const assetId = (hd?.result as { assetId?: string } | null)?.assetId;
    if (!assetId) return null;
    clips.push({ shotId: shot.shotId, assetId, inMs: shot.inMs, outMs: shot.outMs });
  }
  // A short that was lip synced keeps its mouths synced: new HD clips of its talking shots are synced first, and the cut is
  // joined when they finish (`rejoinAfterLipSync`).
  if (opts.resync && await opts.resync({ ownerId: opts.ownerId, projectId: project.id, groupId: opts.groupId })) return null;
  // Lip-synced HD clips replace their originals; the cut then carries the voices and music like the draft did.
  const synced = await lipSyncedClips({ ownerId: opts.ownerId, projectId: project.id, queue: opts.queue, clips });
  const joined = markContinueJoins(synced.clips, await allShots(opts.repository, project.id));
  const music = await plannerTracks({ ownerId: opts.ownerId, project, clips: joined, queue: opts.queue, repository: opts.repository, synced: synced.synced, placed: synced.placed });
  const texted = await withPlannerText({ project, clips: joined, tracks: music, repository: opts.repository, synced: synced.synced, placed: synced.placed });
  const mix = await plannerMix({ ownerId: opts.ownerId, project, clips: texted, tracks: music, queue: opts.queue, repository: opts.repository, synced: synced.synced, placed: synced.placed });
  const payload = assertStitchPayload({ ownRate: true, projectId: project.id, shotIds: texted.map(clip => clip.shotId), clips: texted, quality: "final", faststart: true, ...(music.length ? { music } : {}), mix });
  const lipSynced = [...synced.synced, ...synced.placed.keys()].sort();
  // The key is as before for a cut with no sound of the Planner's own; the room tone and loudness then ride on it.
  const sound = lipSynced.length || music.length ? `:${soundKey(music, opts.hash)}${lipSynced.length ? `:${lipSynced.join(",")}` : ""}${mix.roomTone ? "" : ":dry"}` : mix.roomTone ? "" : ":dry";
  return opts.queue.enqueue({ ownerId: opts.ownerId, kind: "stitch", payload, groupId: opts.groupId,
    idempotencyKey: run ? `hd-stitch:${project.id}:${runKey(run)}${sound}` : stitchIdempotencyKey(payload, joined.map(clip => clip.assetId), opts.hash(), joined),
    timeoutMs: joinTimeoutMs(texted), maxAttempts: 1 });
}

/**
 * Joins a project's drafts once the last one finishes: no draft is still queued or running and every shot has a clip.
 * Local work only. The same clips give the same stitch job, so a repeat or a later manual join adds nothing.
 */
export async function joinPlannerDrafts(opts: { job: Job; queue: JobQueue; repository: Repository; hash: HashFactory }): Promise<Job | null> {
  const p = opts.job.payload as VideoPayload;
  if (p.joinAfter === false || opts.job.kind !== "video" || opts.job.status !== "succeeded" || p.quality === "final" || !p.projectId || !p.shotId || !opts.job.groupId) return null;
  const project = await opts.repository.getProject(p.projectId);
  if (!project || project.ownerId !== opts.job.ownerId) return null;
  const jobs = await allJobs(opts.queue, opts.job.ownerId, ["video"]);
  if (jobs.some((row) => (row.payload as VideoPayload).projectId === project.id && (row.status === "queued" || row.status === "running"))) return null;
  const shots = await allShots(opts.repository, project.id);
  if (!shots.some((shot) => shot.id === p.shotId)) return null;
  try { await clipAssetIds(opts.repository, shots); } catch { return null; }
  return enqueueStitchJob({ ownerId: opts.job.ownerId, projectId: project.id, groupId: opts.job.groupId, retryDead: false, queue: opts.queue, repository: opts.repository, hash: opts.hash });
}

export type ResyncLipSync = (opts: { ownerId: string; projectId: string; groupId: string }) => Promise<boolean>;

/**
 * When the last lip sync of a short finishes, the cut its clips belong to is joined again with the synced clips: the HD cut
 * when they are HD clips, else the draft cut. Local work only.
 */
export async function rejoinAfterLipSync(opts: { job: Job; queue: JobQueue; repository: Repository; hash: HashFactory; resync?: ResyncLipSync }): Promise<Job | null> {
  const tag = (opts.job.payload as { planner?: { projectId: string; use: string } }).planner;
  if (opts.job.kind !== "edit" || tag?.use !== "lipsync" || !opts.job.groupId) return null;
  const page = await opts.queue.list({ ownerId: opts.job.ownerId, kind: ["edit"], status: ["queued", "running"] }, { limit: 200 });
  if (page.items.some((row) => (row.payload as { planner?: { projectId: string; use: string } }).planner?.projectId === tag.projectId && (row.payload as { planner?: { use: string } }).planner?.use === "lipsync")) return null;
  const source = (opts.job.payload as { assetId?: string }).assetId;
  const videos = await allJobs(opts.queue, opts.job.ownerId, ["video"]);
  const fromHd = videos.some((job) => job.status === "succeeded" && (job.payload as VideoPayload).quality === "final" && (job.result as { assetId?: string } | null)?.assetId === source);
  if (fromHd) return enqueueFinalStitch({ ownerId: opts.job.ownerId, groupId: opts.job.groupId, projectId: tag.projectId, queue: opts.queue, repository: opts.repository, hash: opts.hash, resync: opts.resync });
  return enqueueStitchJob({ ownerId: opts.job.ownerId, projectId: tag.projectId, groupId: opts.job.groupId, retryDead: false, queue: opts.queue, repository: opts.repository, hash: opts.hash }).catch(() => null);
}

/** Reconcile committed children only, also covering a restart between completion and the hook. */
export async function reconcilePlannerFinals(opts: { ownerId: string; queue: JobQueue; repository: Repository; hash: HashFactory; resync?: ResyncLipSync }): Promise<number> {
  const jobs = await allJobs(opts.queue, opts.ownerId, ["video", "stitch"]);
  const seen = new Set<string>(); let queued = 0;
  for (const job of jobs) {
    const p = job.payload as VideoPayload;
    if (job.kind !== "video" || p.quality !== "final" || !p.projectId || !p.hdRun || !job.groupId || seen.has(runKey(p.hdRun))) continue;
    seen.add(runKey(p.hdRun));
    const key = `hd-stitch:${p.projectId}:${runKey(p.hdRun)}`;
    if (jobs.some(row => row.idempotencyKey === key)) continue;
    if (await enqueueFinalStitch({ ...opts, projectId: p.projectId, groupId: job.groupId, hdRun: p.hdRun })) queued++;
  }
  return queued;
}

/** Internal pieces use the same stitch owner and local media implementation. */
export async function stitchGeneratedPieces(opts: { inputs: string[]; pieces: import("@riff/core").VideoPiece[]; output: string; originalPath?: string; signal: AbortSignal }): Promise<void> {
  await stitch(opts.inputs, opts.output, () => {}, opts.signal, { faststart: true, padAspect: null, pieces: opts.pieces, originalPath: opts.originalPath });
}
