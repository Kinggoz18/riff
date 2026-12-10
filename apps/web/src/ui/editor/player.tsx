"use client";

import { formatTrimTc, TEXT_FONTS, type ClipEffects, type EditRegion, type MarkupItem, type OverlayClip } from "@riff/core";
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { AreaBox } from "@/ui/improve/marked-area";
import { CanvasOverlays } from "./canvas-overlays";
import { MarkupOverlay } from "./markup";
import { setPreviewVolume } from "./preview-gain";

/** Text stays inside the picture: its centre keeps a margin from every edge. */
const clampPlace = (value: number, half = 0) => {
  const edge = Math.min(0.5, Math.max(0.05, half));
  return Math.round(Math.min(1 - edge, Math.max(edge, value)) * 1000) / 1000;
};

export function EditorPlayer({
  assetId,
  missing,
  playing,
  onPlaying,
  onClipEnd,
  trimInMs,
  trimOutMs,
  durationMs,
  downloadHref,
  seekMs,
  seekRevision,
  positionMs, totalMs,
  onTime,
  markup,
  markupTool,
  noteText,
  onMarkupAdd,
  videoRef,
  effects,
  fit = "pad",
  area,
  frameAction,
  still = false,
  onTextMove,
  onSelect,
  overlays,
  selectedOverlay,
  onOverlayChange,
}: {
  assetId: string | null;
  missing: boolean;
  playing: boolean;
  onPlaying: (next: boolean) => void;
  onClipEnd?: () => boolean;
  trimInMs: number;
  trimOutMs: number | null;
  durationMs: number;
  prompt: string;
  downloadHref?: string | null;
  seekMs?: number | null;
  seekRevision?: number;
  positionMs?: number; totalMs?: number;
  onTime?: (sourceMs: number) => void;
  markup?: MarkupItem[];
  markupTool?: "arrow" | "note" | null;
  noteText?: string;
  onMarkupAdd?: (item: MarkupItem) => void;
  videoRef?: { current: HTMLVideoElement | null };
  effects?: ClipEffects;
  fit?: "crop" | "pad";
  /** The area a Fix is changing on this clip, outlined while it runs. */
  area?: EditRegion | null;
  /** An action on the frame in view, beside Play. */
  frameAction?: ReactNode;
  /** A photo on the timeline: shown as it is, held for its length on its own clock, with the same crop, zoom and text. */
  still?: boolean;
  /** Text on the picture can be dragged to a new place, or nudged with the arrow keys; told where it ends up (fractions). */
  onTextMove?: (textId: string, x: number, y: number) => void;
  /** A tap on something in the picture: its settings open. The picture itself, a text on it, or an overlay. */
  onSelect?: (what: { kind: "picture" } | { kind: "text"; id: string } | { kind: "overlay"; id: string }) => void;
  /** The overlay track, drawn over the picture where the export puts it; `positionMs` says which are showing. */
  overlays?: OverlayClip[];
  selectedOverlay?: string | null;
  onOverlayChange?: (id: string, place: { x?: number; y?: number; scale?: number }) => void;
}) {
  const localRef = useRef<HTMLVideoElement>(null);
  const videoRefUsed = videoRef ?? localRef;
  const ended = useRef(false);
  const [sourceTime, setSourceTime] = useState(trimInMs);
  const [liveMs, setLiveMs] = useState(trimInMs);
  const [frameHeight, setFrameHeight] = useState(0);
  const frame = useRef<HTMLDivElement>(null);
  // Text being dragged: where it is under the pointer, before it is saved on release.
  const [moving, setMoving] = useState<{ id: string; x: number; y: number; moved?: boolean } | null>(null);
  // Where a dragged text's centre may go: far enough in that the whole text stays on the picture, as an export keeps it.
  const textPlace = (clientX: number, clientY: number, size?: DOMRect) => {
    const box = frame.current?.getBoundingClientRect();
    if (!box || !box.width || !box.height) return null;
    const halfW = size ? size.width / box.width / 2 : 0, halfH = size ? size.height / box.height / 2 : 0;
    return { x: clampPlace((clientX - box.left) / box.width, halfW), y: clampPlace((clientY - box.top) / box.height, halfH) };
  };
  const speed = effects?.speed ?? 1;
  const crop = effects?.crop ?? null;
  // A transparent clip or photo shows the colour chosen in Look behind it, as the export lays it on that colour.
  const behind = effects?.background ? { backgroundColor: effects.background } : {};
  useEffect(() => {
    const node = frame.current; if (!node) return;
    const observer = new ResizeObserver(() => setFrameHeight(node.getBoundingClientRect().height));
    observer.observe(node); setFrameHeight(node.getBoundingClientRect().height);
    return () => observer.disconnect();
  }, [assetId]);
  useEffect(() => {
    const el = videoRefUsed.current; if (!el) return;
    el.playbackRate = speed;
    setPreviewVolume(el, effects?.volume ?? 1);
  }, [assetId, speed, effects?.volume, videoRefUsed]);
  const endMs = trimOutMs ?? durationMs;
  const hasText = (effects?.texts?.length ?? 0) > 0;
  // timeupdate fires only a few times a second; follow the frame clock while playing so the playhead and text keep up with the picture.
  const onTimeRef = useRef(onTime);
  onTimeRef.current = onTime;
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const tick = () => {
      const el = videoRefUsed.current;
      if (el && !el.seeking) { const t = el.currentTime * 1000; if (hasText) setLiveMs(t); if (t >= trimInMs && t < endMs) onTimeRef.current?.(t); }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, hasText, videoRefUsed, trimInMs, endMs]);

  // A photo has no media clock: it holds on this one, from where the playhead is to the end of its length.
  const stillAt = useRef(seekMs ?? trimInMs);
  useEffect(() => {
    if (!still || !playing) return;
    let raf = 0, last = performance.now();
    const tick = (now: number) => {
      stillAt.current = Math.min(endMs, stillAt.current + (now - last)); last = now;
      const t = stillAt.current;
      setLiveMs(t); setSourceTime(t); onTimeRef.current?.(t);
      if (t >= endMs) { stillAt.current = trimInMs; finishClip(); return; }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [still, playing, trimInMs, endMs]);

  useEffect(() => {
    ended.current = false;
    setSourceTime(seekMs ?? trimInMs);
    if (still) { stillAt.current = Math.max(trimInMs, Math.min(endMs, seekMs ?? trimInMs)); setLiveMs(stillAt.current); }
  }, [assetId, trimInMs, trimOutMs, seekRevision]);

  useEffect(() => {
    const el = videoRefUsed.current;
    if (!el || !assetId) return;
    const start = trimInMs / 1000;
    if (Number.isFinite(start) && Math.abs(el.currentTime - start) > 0.15) {
      el.currentTime = start;
    }
  }, [assetId, trimInMs, videoRefUsed]);

  // What was last asked of the video. Its play and pause events arrive later than the calls that cause them, so a late
  // event never overrules a newer ask: Space pressed at a cut, as the next clip starts, still pauses it.
  const wantPlay = useRef(playing);
  useEffect(() => {
    const el = videoRefUsed.current;
    if (!el || !assetId) return;
    wantPlay.current = playing;
    if (playing) {
      void el.play().catch(() => { if (wantPlay.current) onPlaying(false); });
    } else {
      el.pause();
    }
  }, [assetId, onPlaying, playing, videoRefUsed]);

  function finishClip() {
    if (ended.current) return;
    ended.current = true;
    if (onClipEnd?.()) return;
    const el = videoRefUsed.current;
    if (el) {
      el.pause();
      el.currentTime = trimInMs / 1000;
    }
    onPlaying(false);
  }

  useEffect(() => {
    const el = videoRefUsed.current;
    if (el && seekMs !== null && seekMs !== undefined) el.currentTime = Math.max(trimInMs, Math.min(endMs - 1, seekMs)) / 1000;
  }, [assetId, seekMs, seekRevision, videoRefUsed, trimInMs, endMs]);

  function updateTime() {
    const el = videoRefUsed.current;
    if (!el || el.seeking) return;
    const t = el.currentTime * 1000;
    setLiveMs(t);
    if (playing) onTime?.(t);
    if (positionMs === undefined) setSourceTime(t);
    if (t < trimInMs) el.currentTime = trimInMs / 1000;
    if (t >= endMs) finishClip();
  }

  return (
    <div className="editor-player">
      <div ref={frame} className="editor-picture relative overflow-hidden bg-surface-2">
        {missing ? (
          <div className="grid aspect-video place-items-center p-6">
            <p className="text-sm">This clip is missing.</p>
            <p className="mt-2 text-sm text-muted">Reshoot the shot.</p>
          </div>
        ) : assetId ? (
          <>
            {still ? <img
              src={`/api/media/${assetId}`}
              alt=""
              data-editor-still=""
              onClick={onSelect ? () => onSelect({ kind: "picture" }) : undefined}
              className="aspect-video w-full bg-black"
              style={{ objectFit: fit === "crop" ? "cover" : "contain", ...behind, ...(crop ? { transform: `scale(${crop.zoom})`, transformOrigin: `${crop.x * 100}% ${crop.y * 100}%` } : {}) }}
            /> : <video
              ref={videoRefUsed}
              src={`/api/media/${assetId}`}
              onClick={onSelect && !playing ? () => onSelect({ kind: "picture" }) : undefined}
              className="aspect-video w-full bg-black"
              style={{ objectFit: fit === "crop" ? "cover" : "contain", ...behind, ...(crop ? { transform: `scale(${crop.zoom})`, transformOrigin: `${crop.x * 100}% ${crop.y * 100}%` } : {}) }}
              playsInline
              preload="auto"
              onTimeUpdate={updateTime}
              onLoadedMetadata={event => { event.currentTarget.currentTime = Math.max(trimInMs, Math.min(endMs - 1, seekMs ?? trimInMs)) / 1000; }}
              onPlay={event => { if (!wantPlay.current) { event.currentTarget.pause(); return; } onPlaying(true); }}
              onPause={() => {
                if (wantPlay.current) return;
                onPlaying(false);
              }}
              onEnded={finishClip}
            />}
            {(effects?.texts ?? []).filter(text => { const at = (liveMs - trimInMs) / speed; return at >= text.startMs && at < text.endMs; }).map(text => {
              const place = moving?.id === text.id ? moving : text;
              const movable = Boolean(onTextMove) && !playing;
              const face = TEXT_FONTS[text.font ?? "sans"];
              return <span key={text.id} className="editor-preview-text" data-movable={movable || undefined} data-moving={moving?.id === text.id || undefined} data-style={text.style ?? "outline"}
                style={{ left: `${place.x * 100}%`, top: `${place.y * 100}%`, fontSize: Math.max(10, text.size * frameHeight), color: text.color, fontFamily: face.css, fontWeight: face.weight }}
                {...(movable ? {
                  role: "button", tabIndex: 0, "aria-label": `Text “${text.text}”. Drag it to move it, or use the arrow keys. Press Enter for its settings.`, title: "Drag to move. Tap for its settings.",
                  onPointerDown: (event: ReactPointerEvent<HTMLSpanElement>) => { event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); setMoving({ id: text.id, x: text.x, y: text.y }); },
                  onPointerMove: (event: ReactPointerEvent<HTMLSpanElement>) => { if (moving?.id !== text.id) return; const at = textPlace(event.clientX, event.clientY, event.currentTarget.getBoundingClientRect()); if (at && (moving.moved || Math.abs(at.x - text.x) > 0.005 || Math.abs(at.y - text.y) > 0.005)) setMoving({ id: text.id, ...at, moved: true }); },
                  // A tap opens the text's settings; a drag moves it.
                  onPointerUp: () => { if (moving?.id === text.id) { if (moving.moved) onTextMove!(text.id, moving.x, moving.y); else onSelect?.({ kind: "text", id: text.id }); setMoving(null); } },
                  onPointerCancel: () => setMoving(null),
                  onKeyDown: (event: ReactKeyboardEvent<HTMLSpanElement>) => {
                    if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onSelect?.({ kind: "text", id: text.id }); return; }
                    const step = event.shiftKey ? 0.05 : 0.01;
                    const by = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key];
                    if (!by) return;
                    event.preventDefault(); event.stopPropagation();
                    const box = frame.current?.getBoundingClientRect(), size = event.currentTarget.getBoundingClientRect();
                    const halfW = box?.width ? size.width / box.width / 2 : 0, halfH = box?.height ? size.height / box.height / 2 : 0;
                    onTextMove!(text.id, clampPlace(text.x + by[0]!, halfW), clampPlace(text.y + by[1]!, halfH));
                  },
                } : {})}>{text.text}</span>;
            })}
            {overlays?.length ? <CanvasOverlays overlays={overlays} editMs={positionMs ?? sourceTime} playing={playing} selectedId={selectedOverlay} frame={frame}
              onSelect={onSelect ? id => onSelect({ kind: "overlay", id }) : undefined} onChange={onOverlayChange} /> : null}
            {onMarkupAdd && !still ? (
              <MarkupOverlay items={markup ?? []} tool={markupTool ?? null} noteText={noteText ?? ""} onAdd={onMarkupAdd} />
            ) : null}
            {area ? <AreaBox box={area} quiet /> : null}
          </>
        ) : (
          <div className="grid aspect-video place-items-center p-6">
            <p className="text-sm text-muted">This clip is missing.</p>
            <p className="mt-2 text-sm text-muted">Reshoot the shot.</p>
          </div>
        )}
      </div>
      <div className="editor-playback">
        <button
          type="button"
          className="kit-icon"
          aria-label={playing ? "Pause" : "Play"}
          title={playing ? "Pause" : "Play"}
          disabled={!assetId || missing}
          onClick={() => onPlaying(!playing)}
        >
          <span aria-hidden="true">{playing ? "Ⅱ" : "▶"}</span>
        </button>
        {frameAction}
        {downloadHref ? (
          <a className="btn-outline cut label inline-flex min-h-11 items-center px-4 text-xs" href={downloadHref}>
            Download
          </a>
        ) : null}
        <p data-playback-position="" className="font-mono text-xs text-muted">
          {formatTrimTc(positionMs ?? sourceTime)} / {formatTrimTc(totalMs ?? endMs)}
        </p>
      </div>

    </div>
  );
}
