"use client";

import { clampTrim, clipStartsMs, formatTrimTc, outputMs, overlapMs, SEQUENCE_FPS, shotSpanMs, snapToFrame, timelineDuration, type MusicClip, type OverlayClip } from "@riff/core";
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type KeyboardEvent } from "react";
import { VideoThumbnail } from "../video-thumbnail";
import { Sheet } from "../dialog";
import { Dock, TIMELINE_HEIGHT } from "../kit";
import { isPlainKey } from "../hotkeys";
import { joinName } from "./transitions";
import type { EditorBlock, EditorShotView } from "./types";

function blockClass(block: EditorBlock, on: boolean): string {
  return `timeline-block${block === "failed" ? " timeline-block-failed" : block === "generating" ? " timeline-block-generating" : block === "queued" ? " timeline-block-queued" : ""}${on ? " timeline-block-on" : ""}`;
}

type Drag = { id: string; edge: "in" | "out"; x: number; perPx: number; original: EditorShotView; next: { trimInMs: number; trimOutMs: number | null } };

/** A bar on a lane under the video row. Drag it sideways to move it in time; click it to open its controls. */
function LaneBar({ title, startMs, lengthMs, total, minStart = 0, maxStart, className, disabled, onCommit, onClick }: {
  title: string; startMs: number; lengthMs: number; total: number; minStart?: number; maxStart: number; className: string; disabled: boolean;
  onCommit: (startMs: number) => void; onClick: () => void;
}) {
  const [live, setLive] = useState<number | null>(null);
  const st = useRef<{ x: number; perPx: number; base: number; moved: boolean } | null>(null);
  const suppress = useRef(false);
  const start = live ?? startMs;
  return <li className="timeline-lane-item" style={{ left: `${Math.min(99, start / total * 100)}%`, width: `${Math.max(2, lengthMs / total * 100)}%` }}>
    <button type="button" className={`${className}${live !== null ? " timeline-lane-drag" : ""}`} title={title} disabled={disabled}
      onPointerDown={event => {
        if (disabled || event.button !== 0 || event.pointerType === "touch") return;
        event.currentTarget.setPointerCapture(event.pointerId);
        const width = event.currentTarget.closest(".timeline-lane")!.getBoundingClientRect().width;
        st.current = { x: event.clientX, perPx: total / Math.max(1, width), base: startMs, moved: false };
      }}
      onPointerMove={event => {
        const d = st.current; if (!d) return;
        const dx = event.clientX - d.x;
        if (!d.moved && Math.abs(dx) < 4) return;
        d.moved = true;
        setLive(Math.round(Math.max(minStart, Math.min(Math.max(minStart, maxStart), d.base + dx * d.perPx)) / 10) * 10);
      }}
      onPointerUp={() => { const d = st.current; st.current = null; if (d?.moved) { suppress.current = true; if (live !== null && live !== startMs) onCommit(live); } setLive(null); }}
      onPointerCancel={() => { st.current = null; setLive(null); }}
      onClick={() => { if (suppress.current) { suppress.current = false; return; } onClick(); }}
    >{title}</button>
  </li>;
}

const TOOLS = [{ name: "Select", glyph: "↖", key: "V" }, { name: "Razor", glyph: "✂", key: "C" }, { name: "Trim", glyph: "⟦", key: "T" }] as const;
type Tool = (typeof TOOLS)[number]["name"];

export function EditorTimeline({ overlays = [], music = [], working, onOpenTracks, onOpenEffects, onGenerative, onOpenTrim, onClipMenu, onDropMedia, onSplit, selectedJoin = null, onJoin, onJoinMenu, onJoinRemove, onLaneMove, onTextMove, shots, selectedId, playheadMs, onSelect, onTrim, onTrimPreview, onMove: onMoveClip, onSeek, disabled = false, onGestureChange }: {
  overlays?: OverlayClip[]; music?: MusicClip[];
  /** Clips with AI work started from the Editor still running (an edit, HD, Improve). They read as working, as a reshoot does. */
  working?: ReadonlySet<string>;
  onOpenTracks: () => void; onOpenEffects: () => void; onGenerative: () => void; onOpenTrim: () => void;
  onClipMenu: (id: string, anchor: HTMLElement) => void; onDropMedia: (id: string) => void; onSplit: (shot: EditorShotView, atMs: number) => void;
  /** The clip whose transition is selected, in place of the clip itself. */
  selectedJoin?: string | null; onJoin: (id: string) => void; onJoinMenu: (id: string, anchor: HTMLElement) => void; onJoinRemove: (id: string) => void;
  onLaneMove?: (track: "overlay" | "music", id: string, startMs: number) => void;
  onTextMove?: (clipId: string, textId: string, startMs: number, endMs: number) => void;
  shots: EditorShotView[]; selectedId: string | null; playheadMs: number;
  onSelect: (id: string) => void; onMove: (id: string, toIndex: number) => void;
  onTrim: (id: string, trimInMs: number, trimOutMs: number | null) => void;
  onTrimPreview?: (id: string, trimInMs: number, trimOutMs: number | null) => void;
  onSeek?: (ms: number) => void; disabled?: boolean; onGestureChange?: (active: boolean) => void;
}) {
  const [options, setOptions] = useState(false);
  const [tool, setTool] = useState<Tool>("Select");
  const [zoom, setZoom] = useState(1);
  const [snapping, setSnapping] = useState(true);
  const [height, setHeight] = useState<number>(TIMELINE_HEIGHT.initial);
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (document.querySelector("dialog[open]") || (event.target as HTMLElement | null)?.closest("input, textarea, [contenteditable], [role=combobox]")) return;
      const item = TOOLS.find(row => isPlainKey(event, row.key.toLowerCase()));
      if (!item) return;
      event.preventDefault();
      setTool(item.name);
      if (item.name === "Trim" && selectedId) onOpenTrim();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedId, onOpenTrim]);
  const drag = useRef<Drag | null>(null);
  const rowRef = useRef<HTMLUListElement>(null); const justReordered = useRef(false);
  const [reorder, setReorder] = useState<{ id: string; over: number } | null>(null);
  const total = Math.max(1, timelineDuration(shots)); const spans = shots.map(shotSpanMs);
  const offsets = clipStartsMs(shots);
  useEffect(() => {
    const read = () => setOptions(new URL(window.location.href).searchParams.get("timeline") === "options");
    read(); window.addEventListener("popstate", read); return () => window.removeEventListener("popstate", read);
  }, []);
  const optionsButton = useRef<HTMLButtonElement>(null);
  function showOptions(open: boolean) {
    setOptions(open); const url = new URL(window.location.href);
    if (open) url.searchParams.set("timeline", "options"); else url.searchParams.delete("timeline");
    window.history.pushState(null, "", `${url.pathname}${url.search}`);
  }
  useEffect(() => {
    try { const saved = JSON.parse(localStorage.getItem("riff.editor.timeline") ?? "null") as { zoom?: number; snapping?: boolean; height?: number } | null;
      if (saved) { setZoom(Math.max(1, Math.min(8, saved.zoom ?? 1))); setSnapping(saved.snapping !== false); setHeight(Math.max(TIMELINE_HEIGHT.min, Math.min(TIMELINE_HEIGHT.max, saved.height === 320 ? TIMELINE_HEIGHT.initial : saved.height ?? TIMELINE_HEIGHT.initial))); }
    } catch { /* Presentation preferences are optional. */ }
  }, []);
  useEffect(() => { try { localStorage.setItem("riff.editor.timeline", JSON.stringify({ zoom, snapping, height })); } catch { /* Optional preference. */ } }, [zoom, snapping, height]);
  const trackWidth = Math.max(480, shots.length * 120, Math.ceil(total / Math.max(1, Math.min(...spans)) * 44)) * zoom;
  const [scrubMs, setScrubMs] = useState<number | null>(null);
  const scrubFrame = useRef(0);
  const scrubLast = useRef(0);
  const scrubbing = useRef(false);
  const rulerRef = useRef<HTMLDivElement>(null);
  useEffect(() => () => cancelAnimationFrame(scrubFrame.current), []);
  const shownMs = scrubMs ?? playheadMs;
  const playPct = Math.min(100, Math.max(0, shownMs / total * 100));
  /** The playhead follows the pointer at once, on the cut's frames; the picture seeks at most once per screen frame. */
  function scrub(ms: number) {
    const value = Math.min(total, snapToFrame(ms));
    scrubbing.current = true; setScrubMs(value); scrubLast.current = value;
    if (scrubFrame.current) return;
    scrubFrame.current = requestAnimationFrame(() => { scrubFrame.current = 0; seek(scrubLast.current, false); });
  }
  /** Letting go settles the picture on the last position, then on a clip's edge if one is that close. */
  function endScrub() {
    if (!scrubbing.current) return;
    scrubbing.current = false;
    cancelAnimationFrame(scrubFrame.current); scrubFrame.current = 0;
    seek(scrubLast.current); setScrubMs(null);
  }
  /** The sequence time under a pointer, read across the ruler, whose width is the whole sequence. */
  function msAt(clientX: number): number {
    const box = rulerRef.current?.getBoundingClientRect();
    if (!box || box.width <= 0) return playheadMs;
    return Math.min(1, Math.max(0, (clientX - box.left) / box.width)) * total;
  }
  /** Press on the ruler or the playhead and drag, with a mouse, a pen or a finger: the frame follows the pointer. */
  function beginScrub(event: PointerEvent<HTMLElement>) {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.preventDefault(); event.stopPropagation();
    const target = event.currentTarget;
    target.setPointerCapture(event.pointerId);
    scrub(msAt(event.clientX));
    const move = (next: globalThis.PointerEvent) => scrub(msAt(next.clientX));
    const stop = () => {
      target.removeEventListener("pointermove", move); target.removeEventListener("pointerup", stop); target.removeEventListener("pointercancel", stop);
      endScrub();
    };
    target.addEventListener("pointermove", move); target.addEventListener("pointerup", stop); target.addEventListener("pointercancel", stop);
  }
  /** Arrows step one frame of the cut, Shift and an arrow one second. */
  function stepKey(event: KeyboardEvent<HTMLInputElement>) {
    const direction = ["ArrowRight", "ArrowUp"].includes(event.key) ? 1 : ["ArrowLeft", "ArrowDown"].includes(event.key) ? -1 : 0;
    if (!direction) return;
    event.preventDefault();
    seek(snapToFrame(playheadMs + direction * (event.shiftKey ? 1000 : 1000 / SEQUENCE_FPS)), false);
  }
  function seek(ms: number, allowSnap = true) {
    const candidates = [...offsets, total];
    const snapped = snapping && allowSnap ? candidates.find(point => Math.abs(point - ms) <= Math.min(100, total / 100)) : undefined;
    onSeek?.(Math.round(Math.min(total, Math.max(0, snapped ?? ms))));
  }
  function begin(event: PointerEvent<HTMLButtonElement>, shot: EditorShotView, edge: "in" | "out") {
    if (disabled) return;
    event.preventDefault(); event.stopPropagation(); event.currentTarget.focus(); event.currentTarget.setPointerCapture(event.pointerId); onGestureChange?.(true);
    const width = event.currentTarget.parentElement!.getBoundingClientRect().width;
    drag.current = { id: shot.id, edge, x: event.clientX, perPx: shotSpanMs(shot) * (shot.speed ?? 1) / Math.max(1, width), original: shot, next: { trimInMs: shot.trimInMs, trimOutMs: shot.trimOutMs } };
  }
  function move(event: PointerEvent<HTMLButtonElement>) {
    const d = drag.current; if (!d) return;
    let value = (d.edge === "in" ? d.original.trimInMs : d.original.trimOutMs ?? d.original.durationMs) + (event.clientX - d.x) * d.perPx;
    if (snapping) { const nearest = Math.round(value / 100) * 100; if (Math.abs(nearest - value) < 30) value = nearest; }
    d.next = clampTrim(d.original, d.edge === "in" ? { inMs: Math.round(value) } : { outMs: Math.round(value) });
    onTrimPreview?.(d.id, d.next.trimInMs, d.next.trimOutMs);
  }
  function finish(cancel = false) {
    const d = drag.current; drag.current = null; if (!d) return;
    if (cancel) onTrimPreview?.(d.id, d.original.trimInMs, d.original.trimOutMs);
    else onTrim(d.id, d.next.trimInMs, d.next.trimOutMs);
    onGestureChange?.(false);
  }
  function edgeKey(event: KeyboardEvent<HTMLButtonElement>, shot: EditorShotView, edge: "in" | "out") {
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); finish(true); return; }
    const current = edge === "in" ? shot.trimInMs : shot.trimOutMs ?? shot.durationMs;
    const next = event.key === "Home" ? 0 : event.key === "End" ? shot.durationMs : ["ArrowLeft", "ArrowDown"].includes(event.key) ? current - (event.shiftKey ? 100 : 10) : ["ArrowRight", "ArrowUp"].includes(event.key) ? current + (event.shiftKey ? 100 : 10) : null;
    if (next === null) return; event.preventDefault();
    const trim = clampTrim(shot, edge === "in" ? { inMs: next } : { outMs: next }); onTrim(shot.id, trim.trimInMs, trim.trimOutMs);
  }
  function beginReorder(event: PointerEvent<HTMLLIElement>, shot: EditorShotView) {
    if (disabled || tool !== "Select" || event.button !== 0 || event.pointerType === "touch" || (event.target as HTMLElement).closest(".timeline-edge, .timeline-clip-menu, .timeline-join, .timeline-join-menu")) return;
    const startX = event.clientX; let active = false; let over = shots.findIndex(row => row.id === shot.id);
    const overIndex = (x: number) => {
      const items = Array.from(rowRef.current?.children ?? []) as HTMLElement[];
      const hit = items.findIndex(item => { const r = item.getBoundingClientRect(); return x >= r.left && x < r.right; });
      return hit >= 0 ? hit : x < (items[0]?.getBoundingClientRect().left ?? 0) ? 0 : items.length - 1;
    };
    const onMove = (e: globalThis.PointerEvent) => {
      if (!active && Math.abs(e.clientX - startX) < 6) return;
      if (!active) { active = true; onGestureChange?.(true); }
      over = overIndex(e.clientX); setReorder({ id: shot.id, over });
    };
    const stop = (commit: boolean) => {
      window.removeEventListener("pointermove", onMove); window.removeEventListener("pointerup", onUp); window.removeEventListener("pointercancel", onCancel); window.removeEventListener("keydown", onKey);
      if (!active) return;
      justReordered.current = true; setReorder(null); onGestureChange?.(false);
      if (commit && over !== shots.findIndex(row => row.id === shot.id)) onMoveClip(shot.id, over);
    };
    const onUp = () => stop(true); const onCancel = () => stop(false);
    const onKey = (e: globalThis.KeyboardEvent) => { if (e.key === "Escape") stop(false); };
    window.addEventListener("pointermove", onMove); window.addEventListener("pointerup", onUp); window.addEventListener("pointercancel", onCancel); window.addEventListener("keydown", onKey);
  }
  const selectedStill = shots.find(shot => shot.id === selectedId)?.media === "still";
  return <Dock variant="timeline" height={height} className="editor-timeline">
    <div className="timeline-toolbar" role="toolbar" aria-label="Timeline tools">
      {TOOLS.map(item => <button key={item.name} type="button" className="kit-icon" aria-label={item.name} aria-keyshortcuts={item.key} title={`${item.name} (${item.key})`} aria-pressed={tool === item.name} disabled={shots.length === 0} onClick={() => { setTool(item.name); if (item.name === "Trim" && selectedId) onOpenTrim(); }}><span aria-hidden="true">{item.glyph}</span></button>)}
      <button type="button" className="kit-icon" aria-label="Text" title="Text" disabled={!selectedId} onClick={onOpenEffects}><span aria-hidden="true">T</span></button>
      <button type="button" className="kit-icon" aria-label="Generative edits" aria-haspopup="dialog" title={selectedStill ? "Generative edits are for video clips. A photo's picture tools are in the inspector." : "Generative edits (G)"} aria-keyshortcuts="G" disabled={disabled || !selectedId || selectedStill} onClick={onGenerative}><span aria-hidden="true">✦</span></button>
      <label className="timeline-snap kit-icon" title="Snap to edges"><input type="checkbox" role="switch" aria-label="Snap to edges" checked={snapping} onChange={event => setSnapping(event.target.checked)} /><span aria-hidden="true">⌁</span></label>
      <button ref={optionsButton} type="button" className="kit-icon timeline-options" aria-label="Timeline options" aria-haspopup="dialog" title="Zoom and height" onClick={() => showOptions(true)}><span aria-hidden="true">⌕</span></button>
      {options ? <Sheet title="Timeline options" size="sm" dismiss="light" anchor={optionsButton} onClose={() => showOptions(false)}>
        <label className="grid gap-2">Zoom<input aria-label="Timeline zoom" type="range" min={1} max={8} step={0.5} value={zoom} onChange={event => setZoom(Number(event.target.value))} /></label>
        <button type="button" className="btn-quiet min-h-11" disabled={zoom === 1} onClick={() => setZoom(1)}>Fit timeline</button>
        <label className="grid gap-2">Height<input aria-label="Timeline height" type="range" min={TIMELINE_HEIGHT.min} max={TIMELINE_HEIGHT.max} step={8} value={height} onChange={event => setHeight(Number(event.target.value))} /></label>
      </Sheet> : null}
    </div>
    <div className="timeline-scroll" onDragOver={event => { if (event.dataTransfer.types.includes("application/x-riff-editor-asset")) event.preventDefault(); }} onDrop={event => { const assetId = event.dataTransfer.getData("application/x-riff-editor-asset"); if (assetId) { event.preventDefault(); onDropMedia(assetId); } }}>
      <div className="timeline-track" style={{ minWidth: trackWidth }}>
        <div ref={rulerRef} className="timeline-ruler relative font-mono text-[11px] text-muted" data-timeline-ruler onPointerDown={beginScrub}>
          {[0,1,2,3,4].map(tick => <span key={tick}>{formatTrimTc(total * tick / 4)}</span>)}
          <input type="range" aria-label="Sequence playhead" className="timeline-scrub" min={0} max={total} step={1} value={Math.min(total, shownMs)} aria-valuetext={`${formatTrimTc(shownMs)} of ${formatTrimTc(total)}`} onKeyDown={stepKey} onChange={e => { scrub(Number(e.target.value)); endScrub(); }} />
        </div>
        <p className="timeline-track-label label" aria-hidden="true">Video</p>
        <ul className="timeline-row flex" ref={rowRef}>
          {shots.map((shot, i) => { const joined = overlapMs(shots, i), under = overlapMs(shots, i + 1), pressed = shot.id === selectedId && selectedJoin !== shot.id; const block = working?.has(shot.id) && shot.block !== "failed" && shot.block !== "queued" ? "generating" : shot.block; return <li key={shot.id} className={`timeline-item relative shrink-0${reorder?.id === shot.id ? " timeline-item-dragging" : ""}${reorder && reorder.id !== shot.id && reorder.over === i ? " timeline-drop-target" : ""}`} style={{ width: `${spans[i]! / total * 100}%`, ...(i > 0 && shot.transitionMs ? { marginLeft: `-${shot.transitionMs / total * 100}%` } : {}), ...(joined ? { "--join": joined / Math.max(1, spans[i]!) } : {}), ...(under ? { "--under": under / Math.max(1, spans[i]!) } : {}) } as CSSProperties} onPointerDown={event => beginReorder(event, shot)} onClickCapture={event => { if (justReordered.current) { justReordered.current = false; event.stopPropagation(); event.preventDefault(); } }}>
            {joined ? <button type="button" className="timeline-join" data-timeline-join="" aria-pressed={selectedJoin === shot.id} aria-label={`${joinName(shot.effects!.transitionIn!)} into ${shot.title || `clip ${i + 1}`}`} title={joinName(shot.effects!.transitionIn!)}
              onClick={() => onJoin(shot.id)} onContextMenu={event => { event.preventDefault(); onJoinMenu(shot.id, event.currentTarget); }}
              onKeyDown={event => { if (event.key !== "Delete" && event.key !== "Backspace") return; event.preventDefault(); event.stopPropagation(); if (!disabled) onJoinRemove(shot.id); }}>
              <svg viewBox="0 0 14 10" aria-hidden="true"><path d="M0 0 7 5 0 10zM14 0 7 5l7 5z" /></svg>
            </button> : null}
            {joined && selectedJoin === shot.id ? <button type="button" className="timeline-join-menu kit-icon" aria-label="Transition actions" title="Transition actions" aria-haspopup="menu" onClick={event => onJoinMenu(shot.id, event.currentTarget)}><span aria-hidden="true">⋯</span></button> : null}
            <button type="button" className={blockClass(block, pressed)} aria-pressed={pressed} onClick={event => {
              if (tool === "Razor" && event.detail > 0 && !disabled) {
                const box = event.currentTarget.getBoundingClientRect();
                const end = shot.trimOutMs ?? shot.durationMs;
                const at = Math.round(shot.trimInMs + (end - shot.trimInMs) * (event.clientX - box.left) / box.width);
                if (at > shot.trimInMs && at < end) onSplit(shot, at);
                return;
              }
              onSelect(shot.id);
              if (tool === "Trim") onOpenTrim();
            }}>
              {shot.assetId && !shot.missing && shot.media === "still" ? <img src={`/api/media/${shot.assetId}?poster=1`} alt="" loading="lazy" className="h-6 w-full object-cover" data-timeline-still="" /> : shot.assetId && !shot.missing ? <VideoThumbnail assetId={shot.assetId} hasPoster={Boolean(shot.posterAssetId)} startMs={shot.trimInMs} className="h-6 w-full" /> : <span className="grid w-full place-items-center bg-surface-2 text-xs text-muted">{shot.missing ? "Missing clip" : String(i + 1).padStart(2,"0")}</span>}
              <span className="timeline-clip-name">{shot.title || `Clip ${i + 1}`}</span>
              {block === "queued" || block === "generating" || block === "failed" ? <span className="label">{block === "generating" ? "Working" : block === "queued" ? "Queued" : "Failed"}</span> : null}
            </button>
            <button type="button" className="timeline-clip-menu kit-icon" aria-label="Clip actions" title="Clip actions" aria-haspopup="menu" onClick={event => onClipMenu(shot.id, event.currentTarget)}><span aria-hidden="true">⋯</span></button>
            {(["in", "out"] as const).map(edge => <button key={edge} type="button" role="slider" tabIndex={pressed ? 0 : -1} aria-label={`Trim ${edge} edge`} title={`Trim ${edge} edge`} aria-valuemin={0} aria-valuemax={shot.durationMs} aria-valuenow={edge === "in" ? shot.trimInMs : shot.trimOutMs ?? shot.durationMs} aria-valuetext={`${edge === "in" ? shot.trimInMs : shot.trimOutMs ?? shot.durationMs} milliseconds`} className={`timeline-edge timeline-edge-${edge}`} disabled={disabled} onPointerDown={event => begin(event, shot, edge)} onPointerMove={move} onPointerUp={() => finish()} onPointerCancel={() => finish(true)} onKeyDown={event => edgeKey(event, shot, edge)}><span aria-hidden="true">{edge === "in" ? "[" : "]"}</span></button>)}
          </li>; })}
        </ul>
        {shots.some(shot => shot.effects?.texts?.length) ? <><p className="timeline-track-label label" aria-hidden="true">Text</p><ul className="timeline-lane" aria-label="Text track">{shots.flatMap((shot, i) => (shot.effects?.texts ?? []).map(text => { const length = Math.max(100, text.endMs - text.startMs); const base = offsets[i] ?? 0; return <LaneBar key={text.id} title={text.text} startMs={base + text.startMs} lengthMs={length} total={total} minStart={base} maxStart={base + (spans[i] ?? 0) - length} className="timeline-lane-bar timeline-lane-text" disabled={disabled} onCommit={abs => onTextMove?.(shot.id, text.id, abs - base, abs - base + length)} onClick={() => { onSelect(shot.id); onOpenEffects?.(); }} />; }))}</ul></> : null}
        {overlays.length ? <><p className="timeline-track-label label" aria-hidden="true">Overlay</p><ul className="timeline-lane" aria-label="Overlay track">{overlays.map(clip => { const length = outputMs(clip.trimInMs, clip.trimOutMs, clip.sourceDurationMs); return <LaneBar key={clip.id} title={clip.title} startMs={clip.startMs} lengthMs={length} total={total} maxStart={total - 100} className="timeline-lane-bar" disabled={disabled} onCommit={startMs => onLaneMove?.("overlay", clip.id, startMs)} onClick={() => onOpenTracks?.()} />; })}</ul></> : null}
        {music.length ? <><p className="timeline-track-label label" aria-hidden="true">Sound</p><ul className="timeline-lane" aria-label="Sound track">{music.map(clip => { const length = outputMs(clip.trimInMs, clip.trimOutMs, clip.sourceDurationMs); return <LaneBar key={clip.id} title={clip.title} startMs={clip.startMs} lengthMs={length} total={total} maxStart={total - 100} className="timeline-lane-bar timeline-lane-sound" disabled={disabled} onCommit={startMs => onLaneMove?.("music", clip.id, startMs)} onClick={() => onOpenTracks?.()} />; })}</ul></> : null}
        <div className="timeline-playhead" style={{ left: `calc(120px + (100% - 120px) * ${playPct / 100})` }} aria-hidden="true">
          <span className="timeline-playhead-grip" data-playhead-grip onPointerDown={beginScrub} />
        </div>
      </div>
    </div>
    <button type="button" className="editor-track-add btn-quiet min-h-11" onClick={onOpenTracks}>+ Track</button>
  </Dock>;
}
