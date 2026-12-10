import type { JobKind, JobStatus } from "../types.js";

export type OutcomeStatus = "queued" | "working" | "ready" | "needs_you" | "failed";

export const OUTCOME_LABELS = {
  queued: "Queued",
  working: "Working",
  ready: "Ready",
  needs_you: "Needs you",
  failed: "Failed",
} as const satisfies Record<OutcomeStatus, string>;

export function outcomeOf(status: JobStatus, needsYou = false): OutcomeStatus {
  if (needsYou) return "needs_you";
  if (status === "queued") return "queued";
  if (status === "running") return "working";
  if (status === "succeeded") return "ready";
  return "failed";
}

export function jobNeedsYou(job: { status: string; error?: { code?: string } | null }): boolean {
  return job.status === "failed" && job.error?.code === "budget";
}

export function outcomeLabel(status: JobStatus, needsYou = false): string {
  return OUTCOME_LABELS[outcomeOf(status, needsYou)];
}

export function formatEta(etaSec: number | null | undefined): string | null {
  if (etaSec === null || etaSec === undefined || !Number.isFinite(etaSec) || etaSec <= 0) return null;
  if (etaSec >= 90) {
    const min = Math.max(1, Math.round(etaSec / 60));
    return `about ${min} min left`;
  }
  if (etaSec >= 45) return "under a minute left";
  return `about ${Math.round(etaSec)} s left`;
}

/**
 * What a job is doing, in a few words. A plan job says what it is for (`mode` in its payload): only a plan with no mode
 * plans shots; Improve, a layout draft and a tailored direction each say their own.
 */
export function workLine(kind: JobKind | string, quality?: string | null, mode?: string | null): string {
  if (kind === "image") return "Making your still";
  if (kind === "cutout") return "Removing the background";
  if (kind === "edit") return "Making your edit";
  if (kind === "extension") return "Running the extension";
  if (kind === "plan") return mode === "improve" ? "Improving the prompt" : mode === "scene" ? "Drafting the layout" : mode === "tailor" ? "Tailoring the direction" : "Planning shots";
  if (kind === "qa" || kind === "tag") return "Scoring";
  if (kind === "stitch") return "Joining the cut";
  if (kind === "export") return "Exporting";
  if (kind === "trim") return "Saving the clip";
  if (quality === "final") return "Making it HD";
  return "Making your draft";
}

export function progressCopy(opts: {
  kind: JobKind | string;
  quality?: string | null;
  etaSec?: number | null;
}): string {
  const work = workLine(opts.kind, opts.quality);
  const eta = formatEta(opts.etaSec);
  return eta ? `${work} · ${eta}` : work;
}
