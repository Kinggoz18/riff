/**
 * A film's joined cut beside the film as it is now: whether it still holds the clips its shots use, and what is left to make
 * in HD. The page and the run that spends the money both ask here, so what a person is shown is what is made.
 */
import type { HdRun } from "../jobs/video.js";

/** A job that made a clip, or joined them: as the queue keeps it, or as a list shows it (an improvement as a take of its shot). */
export interface CutJob {
  id: string;
  kind: string;
  status: string;
  createdAt: string;
  payload: unknown;
  result?: unknown;
}

/** What a cut is made for: the film's shots, in order, and the clip each one uses. */
export type CutShot = { id: string; latestGenerationId: string | null };

type Payload = {
  shotId?: string | null;
  shotIds?: string[];
  quality?: string;
  draftSha256?: string | null;
  hdRun?: HdRun;
  assetId?: string;
  planner?: { use?: string };
  take?: { sourceJobId?: string };
  improvedFrom?: { jobId?: string };
  clips?: Array<{ shotId: string; assetId: string; inMs?: number; outMs?: number | null }>;
};
type Result = { assetId?: string; generationId?: string; artifactSha256?: string };

/** A clip by what it is: the job that made it, its file, the draft an HD of it is made from, and whether it is in HD already. */
type Clip = { job: string; asset: string; draft: string | null; hd: boolean };

const payloadOf = (job: CutJob) => (job.payload ?? {}) as Payload;
const resultOf = (job: CutJob) => (job.result ?? {}) as Result;

function reader(jobs: readonly CutJob[]) {
  const byId = new Map<string, CutJob>(), byAsset = new Map<string, CutJob>(), byGeneration = new Map<string, CutJob>(), bySha = new Map<string, CutJob>(), newestDraft = new Map<string, CutJob>();
  for (const job of jobs) {
    if (job.status !== "succeeded" || job.kind === "stitch") continue;
    const made = resultOf(job), p = payloadOf(job);
    if (job.kind === "video" && p.shotId && p.quality !== "final" && !((newestDraft.get(p.shotId)?.createdAt ?? "") > job.createdAt)) newestDraft.set(p.shotId, job);
    byId.set(job.id, job);
    if (made.assetId) byAsset.set(made.assetId, job);
    if (made.generationId) byGeneration.set(made.generationId, job);
    if (made.artifactSha256 && p.quality !== "final") bySha.set(made.artifactSha256, job);
  }
  function read(job: CutJob | undefined, steps = 0): Clip | null {
    if (!job || steps > 50) return null;
    const p = payloadOf(job), asset = resultOf(job).assetId ?? "";
    // Mouths synced to a voice: still the clip they were synced on.
    if (p.planner?.use === "lipsync") return read(byAsset.get(p.assetId ?? ""), steps + 1);
    // An improvement is a clip of its own, as large as the one it came from. No draft stands behind it, so no HD is made of it.
    const from = p.improvedFrom?.jobId ?? p.take?.sourceJobId;
    if (from) return { job: job.id, asset, draft: null, hd: read(byId.get(from), steps + 1)?.hd ?? false };
    if (job.kind !== "video") return null;
    if (p.quality !== "final") return { job: job.id, asset, draft: job.id, hd: false };
    return { job: job.id, asset, draft: p.hdRun?.shots.find((row) => row.shotId === p.shotId)?.draftJobId || bySha.get(p.draftSha256 ?? "")?.id || null, hd: true };
  }
  /** The job behind the clip a shot uses: the one it names, else its newest draft. */
  const jobOf = (shot: CutShot) => (shot.latestGenerationId ? byGeneration.get(shot.latestGenerationId) : undefined) ?? newestDraft.get(shot.id);
  return { read, jobOf, ofAsset: (id: string) => read(byAsset.get(id)) };
}

type Row = { shotId: string; assetId: string; inMs: number; outMs: number | null; clip: Clip | null; now: Clip | null };

/** Each shot's clip in this cut beside the one the shot uses now. A cut kept without its clips holds those made before it. */
function rowsOf(cut: CutJob, shots: readonly CutShot[], clips: ReturnType<typeof reader>): Row[] {
  const frozen = payloadOf(cut).clips;
  return shots.map((shot) => {
    const job = clips.jobOf(shot), now = clips.read(job);
    const row = frozen?.find((item) => item.shotId === shot.id);
    if (row) return { shotId: shot.id, assetId: row.assetId, inMs: row.inMs ?? 0, outMs: row.outMs ?? null, clip: clips.ofAsset(row.assetId), now };
    const after = Date.parse(job?.createdAt ?? "") > Date.parse(cut.createdAt);
    return { shotId: shot.id, assetId: now?.asset ?? "", inMs: 0, outMs: null, clip: after ? { job: "", asset: "", draft: null, hd: false } : now, now };
  });
}

/** Finished joins of the whole film, in its order, newest first. */
function wholeCuts(shots: readonly CutShot[], jobs: readonly CutJob[]): CutJob[] {
  const order = shots.map((shot) => shot.id).join("|");
  return shots.length ? jobs.filter((job) => job.kind === "stitch" && job.status === "succeeded" && payloadOf(job).shotIds?.join("|") === order).sort((a, b) => b.createdAt.localeCompare(a.createdAt)) : [];
}

/** The shot uses the very clip the cut holds. One nobody can trace (brought in from elsewhere) is taken as held. */
const holds = (row: Row) => !row.clip || !row.now || row.clip.job === row.now.job;
/** The same, or one of the two is the HD of the other. */
const holdsTake = (row: Row) => holds(row) || (row.clip!.hd !== row.now!.hd && row.clip!.draft !== null && row.clip!.draft === row.now!.draft);

export interface FilmCut<J extends CutJob = CutJob> {
  /**
   * The newest cut of the whole film that holds the clips its shots use. Null once a shot is added, moved, or has another clip.
   * While its HD is being made, or was stopped partway, it is still the film's cut.
   */
  current: J | null;
  /** Shots whose clip changed since the newest cut, when no cut holds them all. */
  changed: string[];
  /** The current cut is the finished film: every clip in it is in HD. */
  finished: boolean;
}

export function filmCut<J extends CutJob>(shots: readonly CutShot[], jobs: readonly J[]): FilmCut<J> {
  const cuts = wholeCuts(shots, jobs), clips = reader(jobs);
  const read = cuts.map((cut) => ({ cut, rows: rowsOf(cut, shots, clips) }));
  const held = read.find((item) => item.rows.every(holds));
  if (held) return { current: held.cut as J, changed: [], finished: held.rows.every((row) => row.clip?.hd ?? payloadOf(held.cut).quality === "final") };
  // Some shots are in HD and the rest are still the drafts of this cut: its HD goes on from here. Once all are, they need joining.
  const partway = read.find((item) => item.rows.every(holdsTake) && !item.rows.every((row) => row.now?.hd));
  if (partway) return { current: partway.cut as J, changed: [], finished: false };
  return { current: null, changed: cuts[0] ? rowsOf(cuts[0], shots, clips).filter((row) => !holds(row)).map((row) => row.shotId) : [], finished: false };
}

export type HdPlan =
  /** The cut the run is made for, its shots in order (`kept` holds the file of one in HD already, `left` marks one not asked for), and the ones to make. */
  | { cut: CutJob; run: HdRun["shots"]; make: string[]; problem?: undefined }
  | { problem: { message: string; hint: string } };

const said = (ids: readonly string[], shots: readonly CutShot[]) => {
  const n = ids.map((id) => shots.findIndex((shot) => shot.id === id) + 1);
  return n.length === 1 ? `Shot ${n[0]}` : `Shots ${n.slice(0, -1).join(", ")} and ${n.at(-1)}`;
};

/**
 * What Make it HD makes: every clip of the joined cut that is still a draft, each from that draft. A clip in HD already is
 * joined as it is, so changing one shot of a finished film, or carrying on after a run that stopped, never pays for the others
 * again.
 */
export function planHd(shots: readonly CutShot[], jobs: readonly CutJob[], /** Only these shots, when not the whole cut: the others stay the drafts they are. */ only?: ReadonlySet<string>): HdPlan {
  const drafts = wholeCuts(shots, jobs).filter((job) => payloadOf(job).quality !== "final"), clips = reader(jobs);
  if (!drafts.length) return { problem: { message: "Join the cut first.", hint: "Then make it HD." } };
  const read = drafts.map((cut) => ({ cut, rows: rowsOf(cut, shots, clips) }));
  const found = read.find((item) => item.rows.every(holds)) ?? read.find((item) => item.rows.every(holdsTake));
  if (!found) {
    const changed = read[0]!.rows.filter((row) => !holdsTake(row)).map((row) => row.shotId);
    return { problem: { message: `${said(changed, shots)} changed since the cut was joined.`, hint: "Join the cut again, then make it HD." } };
  }
  /** The HD clip a shot has: the one in the cut, or the one made since from the draft in it. */
  const inHd = (row: Row) => (row.clip?.hd ? row.clip : row.now?.hd ? row.now : null);
  // Several shots sent as one clip share its draft: the first of them is made, and the others are parts of what it makes.
  const drafted = new Set<string>();
  const within = new Set(found.rows.filter((row) => { const draft = inHd(row) ? null : row.clip?.draft; if (!draft) return false; if (drafted.has(draft)) return true; drafted.add(draft); return false; }));
  const unmade = found.rows.filter((row) => !inHd(row) && !within.has(row));
  if (!unmade.length) return { problem: { message: "Every clip in this film is in HD already.", hint: filmCut(shots, jobs).finished ? "Download the film." : "Join the cut to finish it." } };
  // A chosen shot that is a part of another's clip is made by making that clip.
  const asked = (row: Row) => !only || only.has(row.shotId) || found.rows.some((part) => within.has(part) && only.has(part.shotId) && part.clip!.draft === row.clip!.draft);
  const make = unmade.filter(asked), stuck = make.filter((row) => !row.clip?.draft).map((row) => row.shotId);
  if (!make.length) return { problem: { message: `${said(shots.filter((shot) => only!.has(shot.id)).map((shot) => shot.id), shots)} ${only!.size === 1 ? "is" : "are"} in HD already.`, hint: "Choose shots that are not in HD yet." } };
  if (stuck.length) {
    const one = stuck.length === 1;
    return { problem: { message: `${said(stuck, shots)} ${one ? "uses a clip" : "use clips"} with no draft to make HD from.`, hint: `Choose ${one ? "its" : "their"} earlier version in Clip versions, make the film HD, then improve ${one ? "that clip" : "those clips"}.` } };
  }
  return {
    cut: found.cut, make: make.map((row) => row.shotId),
    run: found.rows.map((row) => ({ shotId: row.shotId, draftJobId: row.clip!.draft ?? row.clip!.job, inMs: row.inMs, outMs: row.outMs, ...(inHd(row) ? { kept: inHd(row)!.asset } : {}), ...(within.has(row) ? { within: true as const } : {}), ...(unmade.includes(row) && !make.includes(row) ? { left: true as const } : {}) })),
  };
}
