"use client";

import type { EditorShotView } from "./types";

export type TrimDraft = { id: string; start: string; end: string };

export function trimDraftOf(clip: EditorShotView): TrimDraft {
  return { id: clip.id, start: String(clip.trimInMs), end: String(clip.trimOutMs ?? clip.durationMs) };
}

export function parseTrim(draft: TrimDraft, durationMs: number) {
  const start = Number(draft.start), end = Number(draft.end);
  if (!draft.start || !draft.end || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end > durationMs || end <= start) return null;
  return { start, end: end === durationMs ? null : end };
}

export function TrimFields({ clip, draft, disabled, onChange, onRemove }: { clip: EditorShotView; draft: TrimDraft; disabled: boolean; onChange: (draft: TrimDraft) => void; onRemove: () => void }) {
  const invalid = !parseTrim(draft, clip.durationMs);
  return <div className="editor-trim-fields" data-page-section="">
    <div className="grid grid-cols-2 gap-4">
      <label className="grid gap-2 label">In<input aria-label="In" aria-describedby="trim-bounds" className="field w-full font-mono" type="number" min={0} max={clip.durationMs - 1} value={draft.start} disabled={disabled} onChange={event => onChange({ ...draft, start: event.target.value })} /></label>
      <label className="grid gap-2 label">Out<input aria-label="Out" aria-describedby="trim-bounds" className="field w-full font-mono" type="number" min={1} max={clip.durationMs} value={draft.end} disabled={disabled} onChange={event => onChange({ ...draft, end: event.target.value })} /></label>
    </div>
    <p id="trim-bounds" role={invalid ? "alert" : undefined} className="text-muted">{invalid ? "Keep In and Out inside the source, with Out after In." : `Source ${clip.durationMs} ms.`}</p>
    <button type="button" className="btn-quiet min-h-11" disabled={disabled || (clip.trimInMs === 0 && (clip.trimOutMs ?? clip.durationMs) >= clip.durationMs)} onClick={onRemove}>Remove trim</button>
  </div>;
}
