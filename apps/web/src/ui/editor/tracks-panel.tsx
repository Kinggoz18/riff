"use client";

import { MAX_MUSIC, MAX_OVERLAYS, formatTrimTc, type MusicClip, type OverlayClip } from "@riff/core";
import { useEffect, useRef, useState } from "react";
import { Select } from "@/ui/select";
import { useEditorStills } from "./media-bin";
import type { EditorMediaView } from "./types";

const button = "btn-outline cut label min-h-11 px-3";
const CORNERS = [
  { value: "tl", label: "Top left", x: 0.2, y: 0.2 }, { value: "tr", label: "Top right", x: 0.8, y: 0.2 }, { value: "c", label: "Centre", x: 0.5, y: 0.5 },
  { value: "bl", label: "Bottom left", x: 0.2, y: 0.8 }, { value: "br", label: "Bottom right", x: 0.8, y: 0.8 },
];
const cornerOf = (clip: OverlayClip) => CORNERS.find(row => Math.abs(row.x - clip.x) < 0.01 && Math.abs(row.y - clip.y) < 0.01)?.value ?? "custom";

function Slider({ id, label, min, max, step, value, format, disabled, onCommit }: { id: string; label: string; min: number; max: number; step: number; value: number; format: (value: number) => string; disabled: boolean; onCommit: (value: number) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => { if (draft !== value) onCommit(draft); };
  return <label className="grid gap-1 text-xs" htmlFor={id}>
    <span className="flex justify-between"><span>{label}</span><span className="font-mono text-muted">{format(draft)}</span></span>
    <input id={id} type="range" className="h-11" min={min} max={max} step={step} value={draft} disabled={disabled} onChange={event => setDraft(Number(event.target.value))} onPointerUp={commit} onKeyUp={commit} onBlur={commit} />
  </label>;
}

function Start({ id, valueMs, disabled, onCommit }: { id: string; valueMs: number; disabled: boolean; onCommit: (ms: number) => void }) {
  return <label className="grid gap-1 text-xs" htmlFor={id}>Starts at (s)<input id={id} className="field min-h-11 w-full font-mono text-sm" type="number" min={0} step={0.1} defaultValue={(valueMs / 1000).toFixed(1)} key={valueMs} disabled={disabled} onBlur={event => { const ms = Math.round(Number(event.target.value) * 1000); if (Number.isFinite(ms) && ms >= 0 && ms !== valueMs) onCommit(ms); }} /></label>;
}

/** A photo held over the edit: how long it stays, in seconds. */
function Hold({ id, clip, disabled, onCommit }: { id: string; clip: OverlayClip; disabled: boolean; onCommit: (trimOutMs: number) => void }) {
  const heldMs = (clip.trimOutMs ?? clip.sourceDurationMs) - clip.trimInMs;
  return <label className="grid gap-1 text-xs" htmlFor={id}>Holds for (s)<input id={id} className="field min-h-11 w-full font-mono text-sm" type="number" min={0.5} max={clip.sourceDurationMs / 1000} step={0.5} defaultValue={(heldMs / 1000).toFixed(1)} key={heldMs} disabled={disabled}
    onBlur={event => { const ms = Math.round(Number(event.target.value) * 1000); if (Number.isFinite(ms) && ms >= 500 && ms <= clip.sourceDurationMs && ms !== heldMs) onCommit(clip.trimInMs + ms); }} /></label>;
}

/** The second video track (overlays: clips and photos) and the sound track. Both are laid over the edit when you export. */
export function TracksPanel({ overlays, music, media, sounds = [], editPhotos = [], playheadMs, disabled, picked, onAdd, onAddPhoto, onUpdate, onRemove }: {
  overlays: OverlayClip[]; music: MusicClip[]; media: EditorMediaView[]; sounds?: EditorMediaView[]; playheadMs: number; disabled: boolean;
  /** Photos already in this edit: the first ones offered to lay over it, a photo over another photo. */
  editPhotos?: Array<{ assetId: string; name: string }>;
  /** An overlay tapped on the picture: its settings are brought into view. `at` changes on every tap. */
  picked?: { id: string; at: number } | null;
  onAdd: (track: "overlay" | "music", media: EditorMediaView) => void;
  onAddPhoto: (photo: { assetId: string; name: string }) => void;
  onUpdate: (track: "overlay" | "music", id: string, patch: Record<string, unknown>) => void;
  onRemove: (track: "overlay" | "music", id: string) => void;
}) {
  const { stills } = useEditorStills();
  const photos = [...editPhotos, ...stills.flatMap(row => row.assetIds[0] ? [{ assetId: row.assetIds[0], name: row.name }] : [])]
    .filter((photo, i, all) => all.findIndex(other => other.assetId === photo.assetId) === i);
  // Nothing is chosen until you choose: the lists say what to pick rather than starting on the first item.
  const [mediaId, setMediaId] = useState("");
  const options = [
    ...media.map(item => ({ value: item.assetId, label: `${item.title} · ${formatTrimTc(item.durationMs)}` })),
    ...photos.map(photo => ({ value: `photo:${photo.assetId}`, label: `Photo · ${photo.name}` })),
  ];
  const [soundId, setSoundId] = useState("");
  const soundOptions = sounds.map(item => ({ value: item.assetId, label: `${item.title} · ${formatTrimTc(item.durationMs)}` }));
  const chosenSound = sounds.find(item => item.assetId === soundId);
  const chosen = media.find(item => item.assetId === mediaId);
  const chosenPhoto = mediaId.startsWith("photo:") ? photos.find(photo => `photo:${photo.assetId}` === mediaId) : undefined;
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!picked) return;
    const group = root.current?.parentElement?.querySelector<HTMLElement>(`[data-overlay-section="${CSS.escape(picked.id)}"]`);
    group?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [picked?.id, picked?.at]);
  return <>
    <div ref={root} className="editor-inspector-group" data-page-section="">
      <p className="label text-xs">Add to a track</p>
      {options.length ? <>
        <div className="grid gap-1 text-xs"><span>Clip or photo</span><Select id="track-media" ariaLabel="Clip or photo to add" value={mediaId} emptyLabel="Choose a clip or photo…" options={options} disabled={disabled} onChange={setMediaId} /></div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={button} disabled={disabled || !(chosen || chosenPhoto) || overlays.length >= MAX_OVERLAYS} onClick={() => { if (chosenPhoto) onAddPhoto(chosenPhoto); else if (chosen) onAdd("overlay", chosen); }}>Add as overlay</button>
          <button type="button" className={button} disabled={disabled || !chosen || music.length >= MAX_MUSIC} onClick={() => chosen && onAdd("music", chosen)}>Add as sound</button>
        </div>
        <p className="text-xs text-muted">Starts at the playhead ({formatTrimTc(playheadMs)}). An overlay sits on top of the edit: drag it on the picture to move it, or its corner to resize it. Sound uses the clip’s audio. Anything past the end is cut off.</p>
      </> : <p className="text-sm text-muted">Import clips or photos, or add them from Assets, to use as overlays or sound.</p>}
      {sounds.length ? <>
        <div className="grid gap-1 text-xs"><span>Uploaded sound</span><Select id="track-sound" ariaLabel="Uploaded sound to add" value={soundId} emptyLabel="Choose an uploaded sound…" options={soundOptions} disabled={disabled} onChange={setSoundId} /></div>
        <div className="flex flex-wrap gap-2"><button type="button" className={button} disabled={disabled || !chosenSound || music.length >= MAX_MUSIC} onClick={() => chosenSound && onAdd("music", chosenSound)}>Add uploaded sound</button></div>
      </> : null}
    </div>
    {overlays.map(clip => <div key={clip.id} className="editor-inspector-group" data-page-section="" data-overlay-section={clip.id} data-picked={picked?.id === clip.id || undefined}>
      <p className="label truncate text-xs" title={clip.title}>{clip.media === "still" ? "Photo overlay" : "Overlay"} · {clip.title}</p>
      <Start id={`ov-${clip.id}-start`} valueMs={clip.startMs} disabled={disabled} onCommit={startMs => onUpdate("overlay", clip.id, { startMs })} />
      {clip.media === "still" ? <Hold id={`ov-${clip.id}-hold`} clip={clip} disabled={disabled} onCommit={trimOutMs => onUpdate("overlay", clip.id, { trimOutMs })} /> : null}
      <Slider id={`ov-${clip.id}-size`} label="Size" min={10} max={100} step={5} value={Math.round(clip.scale * 100)} format={value => `${value}%`} disabled={disabled} onCommit={value => onUpdate("overlay", clip.id, { scale: value / 100 })} />
      <div className="grid gap-1 text-xs"><span>Corner</span><Select id={`ov-${clip.id}-corner`} ariaLabel={`Corner for ${clip.title}`} value={cornerOf(clip)} options={[...CORNERS, ...(cornerOf(clip) === "custom" ? [{ value: "custom", label: "Custom" }] : [])]} disabled={disabled} onChange={value => { const row = CORNERS.find(c => c.value === value); if (row) onUpdate("overlay", clip.id, { x: row.x, y: row.y }); }} /></div>
      <Slider id={`ov-${clip.id}-opacity`} label="Opacity" min={10} max={100} step={5} value={Math.round(clip.opacity * 100)} format={value => `${value}%`} disabled={disabled} onCommit={value => onUpdate("overlay", clip.id, { opacity: value / 100 })} />
      {clip.media === "still" ? null : <>
        <Slider id={`ov-${clip.id}-volume`} label="Its sound" min={0} max={200} step={5} value={Math.round(clip.volume * 100)} format={value => (value === 0 ? "Muted" : `${value}%`)} disabled={disabled} onCommit={value => onUpdate("overlay", clip.id, { volume: value / 100 })} />
        <button type="button" className={button} disabled={disabled} aria-pressed={clip.volume === 0} onClick={() => onUpdate("overlay", clip.id, { volume: clip.volume === 0 ? 1 : 0 })}>{clip.volume === 0 ? "Unmute overlay" : "Mute overlay"}</button>
      </>}
      <button type="button" className={button} disabled={disabled} onClick={() => onRemove("overlay", clip.id)}>Remove overlay</button>
    </div>)}
    {music.map(clip => <div key={clip.id} className="editor-inspector-group" data-page-section="">
      <p className="label truncate text-xs" title={clip.title}>Sound · {clip.title}</p>
      <Start id={`mu-${clip.id}-start`} valueMs={clip.startMs} disabled={disabled} onCommit={startMs => onUpdate("music", clip.id, { startMs })} />
      <Slider id={`mu-${clip.id}-volume`} label="Volume" min={0} max={200} step={5} value={Math.round(clip.volume * 100)} format={value => (value === 0 ? "Muted" : `${value}%`)} disabled={disabled} onCommit={value => onUpdate("music", clip.id, { volume: value / 100 })} />
      <button type="button" className={button} disabled={disabled} aria-pressed={clip.volume === 0} onClick={() => onUpdate("music", clip.id, { volume: clip.volume === 0 ? 1 : 0 })}>{clip.volume === 0 ? "Unmute sound" : "Mute sound"}</button>
      <button type="button" className={button} disabled={disabled} onClick={() => onRemove("music", clip.id)}>Remove sound</button>
    </div>)}
  </>;
}
