"use client";

import { STILL_SOURCE_MS } from "@riff/core";
import { useEffect, useState } from "react";
import type { EditorShotView } from "./types";

const button = "btn-quiet min-h-11 justify-start text-left";
const sec = (ms: number) => Math.round(ms / 100) / 10;

/**
 * What a photo on the timeline offers in place of a clip's speed, sound and In/Out: how long it holds, and the picture
 * tools that make a new picture from it (Improve, Remove background). The new picture takes the photo's place on the
 * timeline; Undo brings the old one back.
 */
export function StillTools({ shot, disabled, onHold, onImprove, onRemoveBackground, onSavePicture }: {
  shot: EditorShotView;
  disabled: boolean;
  onHold: (ms: number) => void;
  onImprove: () => void;
  onRemoveBackground: () => void;
  /** Saves the photo, as the preview shows it, as a picture in Assets; tells its new id and name, or why it could not. */
  onSavePicture: () => Promise<{ assetId: string; name: string } | { error: string }>;
}) {
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<{ assetId: string; name: string } | { error: string } | null>(null);
  useEffect(() => setSaved(null), [shot.id, shot.assetId, shot.effects]);
  const holdMs = (shot.trimOutMs ?? shot.durationMs) - shot.trimInMs;
  const [hold, setHold] = useState(String(sec(holdMs)));
  useEffect(() => setHold(String(sec(holdMs))), [holdMs]);
  const commit = () => {
    const ms = Math.round(Number(hold) * 1000);
    if (!Number.isFinite(ms) || ms < 500 || ms > STILL_SOURCE_MS) { setHold(String(sec(holdMs))); return; }
    if (ms !== holdMs) onHold(ms);
  };
  return <>
    <div className="editor-inspector-group" data-page-section="" data-still-tools="">
      <label className="grid gap-1 text-xs" htmlFor="still-hold">Holds for (s)
        <input id="still-hold" className="field min-h-11 w-full font-mono text-sm" type="number" min={0.5} max={STILL_SOURCE_MS / 1000} step={0.5} value={hold} disabled={disabled}
          onChange={event => setHold(event.target.value)} onBlur={commit} onKeyDown={event => { if (event.key === "Enter") commit(); }} />
      </label>
      <p className="text-xs text-muted">Drag its edge on the timeline to change it too.</p>
    </div>
    <div className="editor-inspector-group" data-page-section="">
      <p className="label text-xs">Picture tools</p>
      <button type="button" className={button} disabled={disabled} onClick={onImprove}>Improve this picture</button>
      <button type="button" className={button} disabled={disabled} onClick={onRemoveBackground}>Remove background</button>
      <p className="text-xs text-muted">The new picture takes this one’s place. Undo brings this one back.</p>
    </div>
    <div className="editor-inspector-group" data-page-section="" data-save-picture="">
      <p className="label text-xs">Save as a picture</p>
      <p className="text-xs text-muted">Keeps the crop, the zoom and the text as you see them, at the photo’s own size.</p>
      <button type="button" className="btn-outline cut label min-h-11 px-4" disabled={disabled || saving} onClick={() => { setSaving(true); setSaved(null); void onSavePicture().then(setSaved).finally(() => setSaving(false)); }}>{saving ? "Saving…" : "Save to Assets"}</button>
      {saved && "assetId" in saved ? <p role="status" className="text-xs">Saved as {saved.name}. <a className="underline" href={`/library?id=${encodeURIComponent(saved.assetId)}`}>See it in Assets</a></p> : null}
      {saved && "error" in saved ? <p role="alert" className="text-xs">{saved.error}</p> : null}
    </div>
  </>;
}
