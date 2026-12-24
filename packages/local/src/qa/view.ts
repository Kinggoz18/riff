import { adherenceWhy, deadTrimLine, failedFields, measureLine, motionWord, type AdherenceField, type Job, type QaPayload, type QaResult, type RecastResult, type VideoPayload, type VideoResult } from "@riff/core";
import type { QaStore } from "./store.js";

export type PublicQa = {
  status: "running" | "pass" | "fail" | "held" | "approved" | "unreadable" | "capped";
  identity: number | null;
  style: number | null;
  motion: number | null;
  take: number;
  maxReshoots: number;
  floor: number;
  autoReshoot: boolean;
  /** Video takes only: motion scored under the floor. */
  motionWarning?: boolean;
  reason?: string;
  /** Per spec field: true passed, false failed, null not applicable. Absent on takes scored before the critic. */
  adherence?: Record<string, boolean | null>;
  realism?: number | null;
  /** What the free local measures found, as short lines, and how much the take moves. Absent when they did not run. */
  measures?: { lines: string[]; motion: string } | { error: string };
  /** The vision model saw the whole clip, not frames. */
  sawClip?: boolean;
  /** A dead head or tail this check cut from the Planner cut, with the line Review shows. */
  trim?: { inMs: number; outMs: number | null; line: string };
  progress: { fraction: number; label: string; etaSec: number | null } | null;
};

/** Review's view of the measures saved with a score. */
function publicMeasures(scored: QaResult | null): Pick<PublicQa, "measures" | "sawClip" | "trim"> {
  const m = scored?.measures;
  const out: Pick<PublicQa, "measures" | "sawClip" | "trim"> = scored?.seen === "clip" ? { sawClip: true } : {};
  if (!m) return out;
  if ("error" in m) return { ...out, measures: { error: m.error } };
  const trim = scored?.trim?.applied ? { inMs: scored.trim.inMs, outMs: scored.trim.outMs, line: deadTrimLine(scored.trim, m.durationSec) } : null;
  // The self-checking loop's note on framing, and each fix the next take carries.
  const lines = [...m.findings.map(measureLine), ...(scored?.framingNote ? [scored.framingNote] : []), ...(scored?.fixes ?? []).map((f) => `Next take: ${f}`)];
  return { ...out, measures: { lines, motion: motionWord(m.motion, m.action ? m.travel : null) }, ...(trim ? { trim } : {}) };
}

function generationIdOf(job: Job): string | null {
  const fromResult = (job.result as VideoResult | RecastResult | null)?.generationId;
  if (typeof fromResult === "string" && fromResult) return fromResult;
  return null;
}

function refsOf(job: Job): unknown[] {
  const refs = (job.payload as VideoPayload).references;
  return Array.isArray(refs) ? refs : [];
}

function latestMatchingQa(qaJobs: Job[], generationId: string | null, sourceId: string): Job | undefined {
  const matches = qaJobs.filter((row) => {
    const payload = row.payload as QaPayload;
    if (generationId && payload.generationId === generationId) return true;
    return payload.sourceJobId === sourceId;
  });
  if (matches.length === 0) return undefined;
  return [...matches].sort((a, b) => descStamp(a, b))[0];
}

function descStamp(a: Job, b: Job): number {
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1;
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

/**
 * A check's failure in plain words. A provider's own error text ("Prediction failed: Async prediction failed: ModelError:
 * ... (E001)") and a hint written for a paid make ("Edit the inputs and start a new job") are never shown for a check:
 * they say what failed, not what to do. Null when there is nothing to say.
 */
export function plainCheckFailure(error: { code?: string; message?: string; hint?: string } | null | undefined): string | null {
  if (!error) return null;
  const message = (error.message ?? "").trim();
  if (/ModelError|\bE\d{3,4}\b|prediction failed/i.test(message) || error.code === "provider_rejected") return "the checking model returned an error on this take.";
  if (error.code === "provider_unavailable" || /did not answer|busy|unavailable|timed? ?out|took too long/i.test(message)) return "the checking model did not answer in time.";
  if (error.code === "missing_key" || /\bkey\b/i.test(message)) return "the checking model needs its key in Settings.";
  if (!message) return null;
  return `${message.replace(/[.\s]+$/, "")}.`;
}

/** The checking model answered, twice, with something that is not the scores asked for. */
export const UNREAD_REPLY = "The checking model's answer could not be read as scores, twice. The clip itself is fine. Score this take again.";

/**
 * Why a take has no score, in plain words: the check was stopped, or it failed and why. A check that did not finish says
 * nothing about the clip.
 */
export function unscoredReason(qaJob: Pick<Job, "status" | "error">): string {
  if (qaJob.status === "cancelled") return "The check was stopped before it finished, so this take has no score. The clip itself is fine. Score this take again.";
  const error = qaJob.error as { code?: string; message?: string; hint?: string } | null | undefined;
  const plain = plainCheckFailure(error);
  return plain ? `The check did not finish: ${plain} The clip itself is fine. Score this take again.` : "The check did not finish, so this take has no score. The clip itself is fine. Score this take again.";
}

export async function qaForJob(opts: {
  job: Job;
  qaJobs: Job[];
  store: QaStore;
  maxReshoots: number;
  floor?: number;
  autoReshoot?: boolean;
}): Promise<PublicQa | null> {
  if (opts.job.kind !== "video" && opts.job.kind !== "recast") return null;
  // A take with no pictures shows a check only once one was made for it (every draft is checked by default).
  if (refsOf(opts.job).length === 0 && !latestMatchingQa(opts.qaJobs, generationIdOf(opts.job), opts.job.id)) return null;
  if (opts.job.kind === "recast") {
    const uses = refsOf(opts.job) as Array<{ role?: string }>;
    if (!uses.some((row) => row.role === "identity")) {
      const generationIdEarly = generationIdOf(opts.job);
      const qaEarly = latestMatchingQa(opts.qaJobs, generationIdEarly, opts.job.id);
      if (!qaEarly && !(generationIdEarly ? await opts.store.latestForGeneration(generationIdEarly) : null)) return null;
    }
  }
  const generationId = generationIdOf(opts.job);
  const qaJob = latestMatchingQa(opts.qaJobs, generationId, opts.job.id);
  const saved = generationId ? await opts.store.latestForGeneration(generationId) : null;
  const floor = opts.floor ?? 70;
  const autoReshoot = opts.autoReshoot === true;
  const sha = opts.job.kind === "recast" ? (opts.job.result as RecastResult | null)?.draftSha256 : (opts.job.result as VideoResult | null)?.artifactSha256;
  if (sha && (await opts.store.takeApproved?.(opts.job.id, sha))) {
    return { status: "approved", identity: saved?.identity ?? null, style: saved?.style ?? null, motion: saved?.motion ?? null, take: saved?.take ?? 1, maxReshoots: opts.maxReshoots, floor, autoReshoot, progress: null };
  }
  if (qaJob && (qaJob.status === "queued" || qaJob.status === "running")) {
    return {
      status: "running",
      identity: saved?.identity ?? null,
      style: saved?.style ?? null,
      motion: saved?.motion ?? null,
      take: saved?.take ?? (typeof (qaJob.payload as QaPayload).take === "number" ? (qaJob.payload as QaPayload).take : 1),
      maxReshoots: opts.maxReshoots,
      floor,
      autoReshoot,
      progress: qaJob.progress ?? { fraction: 0, label: "Scoring", etaSec: null },
    };
  }
  if (qaJob && (qaJob.status === "failed" || qaJob.status === "cancelled")) {
    return {
      // No score is not a fault of the clip: say in plain words why there is none.
      reason: unscoredReason(qaJob),
      status: "unreadable",
      identity: saved?.identity ?? null,
      style: saved?.style ?? null,
      motion: saved?.motion ?? null,
      take: saved?.take ?? (typeof (qaJob.payload as QaPayload).take === "number" ? (qaJob.payload as QaPayload).take : 1),
      maxReshoots: opts.maxReshoots,
      floor,
      autoReshoot,
      progress: null,
    };
  }
  if (saved) {
    const motionWarning = opts.job.kind === "video" && saved.status !== "unreadable" && saved.motion < floor;
    const scored = qaJob?.status === "succeeded" ? (qaJob.result as QaResult | null) : null;
    // A take with no pictures has no identity or style score; the stored row holds a placeholder, the result holds null.
    const na = Boolean(scored && scored.identity === null && scored.style === null && scored.status !== "unreadable");
    const missed = scored?.adherence ? failedFields({ adherence: scored.adherence as Record<AdherenceField, boolean | null> }) : [];
    return {
      ...(motionWarning ? { motionWarning } : {}),
      ...(scored?.adherence ? { adherence: scored.adherence, realism: scored.realism ?? null } : {}),
      ...(missed.length && (saved.status === "fail" || saved.status === "held") ? { reason: adherenceWhy(missed)! } : {}),
      ...(saved.status === "unreadable" ? { reason: UNREAD_REPLY } : {}),
      ...publicMeasures(scored),
      status: opts.job.kind === "recast" && (opts.job.result as RecastResult | null)?.qualityWarnings?.length && saved.status === "pass" ? "held" : saved.status,
      // A check that could not be read made no score: the stored row holds a placeholder, never shown as a 0.
      identity: na || saved.status === "unreadable" ? null : saved.identity,
      style: na || saved.status === "unreadable" ? null : saved.style,
      motion: saved.status === "unreadable" ? null : saved.motion,
      take: saved.take,
      maxReshoots: opts.maxReshoots,
      floor,
      autoReshoot,
      progress: null,
    };
  }
  if (opts.job.status === "succeeded") {
    if (opts.job.kind === "recast") {
      const recast = opts.job.result as RecastResult | null;
      if (recast?.needsYou === true || !generationId) return null;
    }
    if (opts.job.kind === "video" && (opts.job.payload as VideoPayload).quality === "final") return null;
  }
  return null;
}

export async function attachQa(opts: {
  jobs: Job[];
  qaJobs: Job[];
  store: QaStore;
  maxReshoots: number;
  floor?: number;
  autoReshoot?: boolean;
}): Promise<Array<Job & { qa: PublicQa | null }>> {
  return Promise.all(opts.jobs.map(async (job) => ({
    ...job,
    qa: await qaForJob({
      job,
      qaJobs: opts.qaJobs,
      store: opts.store,
      maxReshoots: opts.maxReshoots,
      floor: opts.floor,
      autoReshoot: opts.autoReshoot,
    }),
  })));
}
