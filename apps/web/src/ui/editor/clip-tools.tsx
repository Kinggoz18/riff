"use client";

const button = "btn-quiet min-h-11 justify-start text-left";

/**
 * The tools that make a new clip from this one, in the Clip section as a photo's picture tools are in Photo. Remove background
 * opens with its price first; the transparent clip takes this one's place on the timeline, and Undo brings this one back.
 * `locked` says in one line why it cannot run now; `working` is true while this clip's cutout is being made.
 */
export function ClipTools({ locked, working, onRemoveBackground }: { locked: string | null; working: boolean; onRemoveBackground: () => void }) {
  const note = locked ?? (working ? "Removing the background. The transparent clip takes this one’s place when it is ready." : "Makes a transparent clip. Its price shows first, and Undo brings the original back.");
  return <div className="editor-inspector-group" data-page-section="" data-clip-tools="">
    <p className="label text-xs">Clip tools</p>
    <button type="button" className={button} disabled={Boolean(locked) || working} aria-busy={working || undefined} aria-describedby="clip-tools-note" onClick={onRemoveBackground}>{working ? "Removing background…" : "Remove background"}</button>
    <p id="clip-tools-note" className="text-xs text-muted">{note}</p>
  </div>;
}
