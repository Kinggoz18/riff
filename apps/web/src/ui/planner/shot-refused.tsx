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

/**
 * A shot its model would not make: what happened, and what to do next. The first time, the words are what a person can change;
 * once the same model has said no again, more words are a poor bet and another model comes first. The model gives no reason, so none
 * is guessed at.
 */
export function ShotRefused({ model, times, earlier, disabled, onWords, onModel }: { model: string; times: number; /** The shot still has an earlier clip. */ earlier: boolean; disabled: boolean; onWords: () => void; onModel: () => void }) {
  const again = times > 1;
  const words = <button key="words" type="button" className={again ? "btn-quiet min-h-11" : "btn-outline cut label min-h-11 px-4 text-xs"} disabled={disabled} onClick={onWords}>Change the words</button>;
  const other = <button key="model" type="button" className={again ? "btn-outline cut label min-h-11 px-4 text-xs" : "btn-quiet min-h-11"} disabled={disabled} onClick={onModel}>Try another model</button>;
  return <div className="grid gap-3" data-take-failed="" data-take-refused={times}>
    <p role="alert" className="text-blood-text">{again ? `${model} has turned this shot down ${times} times.` : `${model} turned this shot down.`}</p>
    <p className="text-sm text-muted">{again ? "Another model is the better next step. Pick one, then press Reshoot." : "Its safety check gives no reason: it can be the words, the start picture or who is in it. Soften the action in the words, then press Reshoot."}{earlier ? " Your earlier clip is still here." : ""}</p>
    <div className="flex flex-wrap items-center gap-2">{again ? [other, words] : [words, other]}</div>
  </div>;
}

/** Said over the board when shots with no clip were turned down, with one way on for all of them. */
export function ShotsRefused({ shots, model, disabled, onModel }: { shots: readonly number[]; model: string; disabled: boolean; onModel: () => void }) {
  if (shots.length < 2) return null;
  const list = `${shots.slice(0, -1).join(", ")} and ${shots.at(-1)}`;
  return <div className="film-brief-note" role="status" data-shots-refused={shots.length}>
    <strong>{model} turned down shots {list}</strong>
    <span>Open a shot to change its words, or make them on another model.</span>
    <span><button type="button" className="btn-quiet min-h-11" disabled={disabled} onClick={onModel}>Choose another model</button></span>
  </div>;
}
