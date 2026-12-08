"use client";

import { PART_MIN_SEC } from "@riff/core";

/** The seconds of a clip an edit works on, in the clip's own time. */
export type EditPart = { startMs: number; endMs: number };

/** The clip lengths the edit's model takes (`/api/editor/edit-choices`), with the model's short name for the note. */
export type PartLimit = { minSec: number | null; maxSec: number | null; model: string };

const sec = (ms: number) => Math.round(ms / 100) / 10;

/**
 * Where an edit starts on a clip: the part kept on the timeline, cut to the longest clip the edit's model takes. A clip
 * the model can take whole is offered whole; a longer one starts on its first part the model takes, so nothing is sent
 * that the model would refuse.
 */
export function defaultPart(clip: { trimInMs: number; trimOutMs: number | null; durationMs: number }, limit: PartLimit | null | undefined): EditPart {
  const startMs = Math.max(0, Math.min(clip.trimInMs, clip.durationMs));
  const endMs = Math.max(startMs, Math.min(clip.trimOutMs ?? clip.durationMs, clip.durationMs));
  const maxMs = limit?.maxSec ? limit.maxSec * 1000 : Infinity;
  return { startMs, endMs: Math.min(endMs, startMs + maxMs) };
}

/** Why this part cannot be sent, in plain words, or null when it can. */
export function partProblem(part: EditPart, clipMs: number, limit: PartLimit | null | undefined, minSec = PART_MIN_SEC): string | null {
  const length = (part.endMs - part.startMs) / 1000;
  if (part.startMs < 0 || part.endMs > clipMs + 1 || part.endMs <= part.startMs) return "Choose a part inside the clip.";
  if (length < minSec) return `Choose at least ${minSec} ${minSec === 1 ? "second" : "seconds"}.`;
  if (limit?.minSec && length < limit.minSec) return `${limit.model} needs at least ${limit.minSec} s. This part is ${sec(length * 1000)} s.`;
  if (limit?.maxSec && length > limit.maxSec + 0.05) return `${limit.model} takes up to ${limit.maxSec} s at a time. This part is ${sec(length * 1000)} s.`;
  return null;
}

/** From and To on the clip, with the model's longest clip said once, and a way back to the whole clip when it fits. */
export function PartFields({ id, clipMs, part, limit, onChange, minSec = PART_MIN_SEC }: {
  id: string;
  clipMs: number;
  part: EditPart;
  limit: PartLimit | null | undefined;
  onChange: (part: EditPart) => void;
  minSec?: number;
}) {
  const problem = partProblem(part, clipMs, limit, minSec);
  const wholeFits = !limit?.maxSec || clipMs / 1000 <= limit.maxSec;
  const whole = part.startMs <= 0 && part.endMs >= clipMs - 1;
  const set = (key: keyof EditPart) => (value: string) => {
    const ms = Math.round(Number(value) * 1000);
    if (Number.isFinite(ms)) onChange({ ...part, [key]: Math.max(0, Math.min(clipMs, ms)) });
  };
  return (
    <div className="grid gap-2" data-edit-part="">
      <div className="flex items-end gap-3">
        <label className="grid flex-1 gap-1 text-xs" htmlFor={`${id}-from`}>From (s)<input id={`${id}-from`} className="field min-h-11 w-full font-mono text-sm" type="number" min={0} max={sec(clipMs)} step={0.1} value={sec(part.startMs)} aria-describedby={`${id}-note`} onChange={event => set("startMs")(event.target.value)} /></label>
        <label className="grid flex-1 gap-1 text-xs" htmlFor={`${id}-to`}>To (s)<input id={`${id}-to`} className="field min-h-11 w-full font-mono text-sm" type="number" min={0} max={sec(clipMs)} step={0.1} value={sec(part.endMs)} aria-describedby={`${id}-note`} onChange={event => set("endMs")(event.target.value)} /></label>
        {wholeFits && !whole ? <button type="button" className="btn-quiet min-h-11" onClick={() => onChange({ startMs: 0, endMs: clipMs })}>Whole clip</button> : null}
      </div>
      <p id={`${id}-note`} className="text-xs text-muted" role={problem ? "alert" : undefined} data-edit-part-note="">
        {problem ?? (wholeFits ? (whole ? "The whole clip goes to the model." : `Only ${sec(part.startMs)}–${sec(part.endMs)} s goes to the model.`) : `${limit!.model} takes up to ${limit!.maxSec} s at a time, so choose the part to edit.`)}
      </p>
    </div>
  );
}
