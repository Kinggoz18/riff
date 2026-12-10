"use client";

import type { OverlayClip } from "@riff/core";
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";

type Place = { x: number; y: number; scale: number };
type Gesture = { id: string; mode: "move" | "size"; fromX: number; fromY: number; start: Place; place: Place; moved: boolean };

const round = (value: number) => Math.round(value * 1000) / 1000;
const unit = (value: number) => round(Math.min(1, Math.max(0, value)));
const width = (value: number) => round(Math.min(1, Math.max(0.1, value)));
/** How far a pointer may travel and still count as a tap that opens the overlay's settings, not a drag. */
const TAP_PX = 4;

const lengthOf = (clip: OverlayClip) => (clip.trimOutMs ?? clip.sourceDurationMs) - clip.trimInMs;
/** Overlays on the picture at a point of the edit, in the order they are laid: the last is on top, as an export draws them. */
export const overlaysAt = (overlays: OverlayClip[], editMs: number) => overlays.filter(clip => editMs >= clip.startMs && editMs < clip.startMs + lengthOf(clip));

/**
 * Overlays drawn on the picture where the export puts them: centred on their place, as wide as their size, at their opacity.
 * While paused each can be dragged to move it, sized from its corner, nudged with the arrow keys (+ and − size it), or tapped
 * to open its settings. A clip overlay plays with the edit, silent here; a photo holds.
 */
export function CanvasOverlays({ overlays, editMs, playing, selectedId, frame, onSelect, onChange }: {
  overlays: OverlayClip[]; editMs: number; playing: boolean; selectedId?: string | null;
  frame: { current: HTMLDivElement | null };
  onSelect?: (id: string) => void;
  onChange?: (id: string, place: Partial<Place>) => void;
}) {
  const [gesture, setGesture] = useState<Gesture | null>(null);
  const shown = overlaysAt(overlays, editMs);
  if (!shown.length) return null;
  const editable = Boolean(onChange) && !playing;
  const begin = (event: ReactPointerEvent<HTMLElement>, clip: OverlayClip, mode: Gesture["mode"]) => {
    if (!editable) return;
    event.preventDefault(); event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    const start = { x: clip.x, y: clip.y, scale: clip.scale };
    setGesture({ id: clip.id, mode, fromX: event.clientX, fromY: event.clientY, start, place: start, moved: false });
  };
  const follow = (event: ReactPointerEvent<HTMLElement>) => {
    const box = frame.current?.getBoundingClientRect();
    if (!gesture || !box?.width || !box.height) return;
    const dx = event.clientX - gesture.fromX, dy = event.clientY - gesture.fromY;
    const moved = gesture.moved || Math.hypot(dx, dy) > TAP_PX;
    const place = gesture.mode === "move"
      ? { ...gesture.start, x: unit(gesture.start.x + dx / box.width), y: unit(gesture.start.y + dy / box.height) }
      // Sized from the corner: the overlay keeps its centre, and its width follows the pointer's distance from it.
      : { ...gesture.start, scale: width((2 * Math.abs(event.clientX - (box.left + gesture.start.x * box.width))) / box.width) };
    setGesture({ ...gesture, place, moved });
  };
  const end = () => {
    if (!gesture) return;
    const { id, place, start, moved } = gesture;
    setGesture(null);
    if (!moved) { if (gesture.mode === "move") onSelect?.(id); return; }
    const patch: Partial<Place> = {};
    if (place.x !== start.x) patch.x = place.x;
    if (place.y !== start.y) patch.y = place.y;
    if (place.scale !== start.scale) patch.scale = place.scale;
    if (Object.keys(patch).length) onChange?.(id, patch);
  };
  const keys = (event: ReactKeyboardEvent<HTMLElement>, clip: OverlayClip) => {
    if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onSelect?.(clip.id); return; }
    const step = event.shiftKey ? 0.05 : 0.01;
    const by = ({ ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] } as Record<string, [number, number]>)[event.key];
    if (by) { event.preventDefault(); event.stopPropagation(); onChange?.(clip.id, { x: unit(clip.x + by[0]), y: unit(clip.y + by[1]) }); return; }
    const grow = event.key === "+" || event.key === "=" ? 0.05 : event.key === "-" || event.key === "_" ? -0.05 : 0;
    if (grow) { event.preventDefault(); event.stopPropagation(); onChange?.(clip.id, { scale: width(clip.scale + grow) }); }
  };
  return <>{shown.map(clip => {
    const place = gesture?.id === clip.id ? gesture.place : clip;
    const selected = selectedId === clip.id;
    return <div key={clip.id} className="editor-canvas-overlay" data-overlay-id={clip.id} data-selected={selected || undefined} data-moving={gesture?.id === clip.id || undefined} data-editable={editable || undefined}
      style={{ left: `${place.x * 100}%`, top: `${place.y * 100}%`, width: `${place.scale * 100}%`, opacity: clip.opacity }}
      {...(editable ? {
        role: "button", tabIndex: 0, title: "Drag to move. Drag the corner to resize.",
        "aria-label": `Overlay “${clip.title}”. Drag it to move it, drag its corner to resize it, or use the arrow keys, and plus or minus for size. Press Enter for its settings.`,
        onPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => begin(event, clip, "move"),
        onPointerMove: follow, onPointerUp: end, onPointerCancel: () => setGesture(null),
        onKeyDown: (event: ReactKeyboardEvent<HTMLDivElement>) => keys(event, clip),
      } : { "aria-hidden": true })}>
      {clip.media === "still"
        ? <img src={`/api/media/${clip.assetId}`} alt="" draggable={false} />
        : <OverlayVideo clip={clip} editMs={editMs} playing={playing} />}
      {/* Only starts the resize: its moves and release reach the overlay's own handlers, so the size is saved once. */}
      {editable ? <span className="editor-canvas-handle" aria-hidden="true" onPointerDown={event => begin(event, clip, "size")} /> : null}
    </div>;
  })}</>;
}

/** A clip overlay kept in step with the edit: where the playhead is in it, playing when the edit plays. */
function OverlayVideo({ clip, editMs, playing }: { clip: OverlayClip; editMs: number; playing: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  const at = (clip.trimInMs + Math.max(0, editMs - clip.startMs)) / 1000;
  useEffect(() => {
    const el = ref.current; if (!el) return;
    if (Math.abs(el.currentTime - at) > (playing ? 0.3 : 0.04)) el.currentTime = at;
  }, [at, playing]);
  useEffect(() => {
    const el = ref.current; if (!el) return;
    if (playing) void el.play().catch(() => undefined); else el.pause();
  }, [playing]);
  return <video ref={ref} src={`/api/media/${clip.assetId}`} muted playsInline preload="auto" />;
}
