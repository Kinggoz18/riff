"use client";

import { SAFETY_REFUSED } from "@riff/core";

type Take = { id: string; kind: string; status: string; createdAt: string; error?: { code?: string; message?: string } | null; payload: { shotId?: string | null; model?: string | null } };

/** Whether a take failed because its model's own safety check would not make it. */
export const isRefused = (job: Take | undefined): boolean => job?.status === "failed" && job.error?.code === "likeness_rejected" && job.error.message === SAFETY_REFUSED;

/** How many times in a row a shot's newest takes were refused by the model that refused the last one. */
export function refusedInARow(jobs: readonly Take[], shotId: string): number {
  const takes = jobs.filter((job) => job.kind === "video" && job.payload.shotId === shotId && (job.status === "failed" || job.status === "succeeded")).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const other = takes.findIndex((job) => !isRefused(job) || job.payload.model !== takes[0]?.payload.model);
  return other < 0 ? takes.length : other;
}

/** The three ways on from a refusal, side by side and alike: none of them is the only choice. */
export type RefusedWays = { onWords: () => void; onRetry: () => void; onModel: () => void; disabled: boolean };
function Ways({ onWords, onRetry, onModel, disabled }: RefusedWays) {
  return <div className="refused-ways" role="group" aria-label="What to do next">{([["Change the prompt", onWords], ["Try again", onRetry], ["Another model", onModel]] as const).map(([label, go]) => <button key={label} type="button" className="btn-outline cut label min-h-11 px-4 text-xs" disabled={disabled} onClick={go}>{label}</button>)}</div>;
}

/** A shot its model would not make: what happened, and the ways on. The model gives no reason, so none is guessed at. */
export function ShotRefused({ model, times, earlier, ...ways }: RefusedWays & { model: string; times: number; /** The shot still has an earlier clip. */ earlier: boolean }) {
  const again = times > 1;
  return <div className="mb-6 grid gap-3" data-take-failed="" data-take-refused={times}>
    <p role="alert" className="text-blood-text">{again ? `${model} has turned this shot down ${times} times.` : `${model} turned this shot down.`}</p>
    <p className="text-sm text-muted">Its safety check gives no reason: it can be the words, the start picture or who is in it.{again ? " After more than one no, another model is worth a try." : ""}{earlier ? " Your earlier clip is still here." : ""}</p>
    <Ways {...ways} />
  </div>;
}

/** Said over the board when several shots with no clip were turned down, with the same ways on for all of them. */
export function ShotsRefused({ shots, model, ...ways }: RefusedWays & { shots: readonly number[]; model: string }) {
  if (shots.length < 2) return null;
  return <div className="film-brief-note plan-refused" role="status" data-shots-refused={shots.length}>
    <p><strong>{model} turned down shots {shots.slice(0, -1).join(", ")} and {shots.at(-1)}.</strong> <span>Its safety check gives no reason. What would you like to do?</span></p>
    <Ways {...ways} />
  </div>;
}
