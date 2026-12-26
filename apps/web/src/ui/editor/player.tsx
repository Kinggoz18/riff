"use client";

import { blendAt, blendLook, formatTrimTc, TEXT_FONTS, type BlendClip, type BlendLook, type ClipEffects, type ClipText, type EditRegion, type MarkupItem, type OverlayClip } from "@riff/core";
import { useEffect, useLayoutEffect, useReducer, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type SyntheticEvent } from "react";
import { AreaBox } from "@/ui/improve/marked-area";
import { followBeside, LOOSE_S } from "./beside";
import { CanvasOverlays } from "./canvas-overlays";
import { MarkupOverlay } from "./markup";
import { setPreviewVolume } from "./preview-gain";
import { drawSpecks } from "./specks";

/** Text stays inside the picture: its centre keeps a margin from every edge. */
const clampPlace = (value: number, half = 0) => {
  const edge = Math.min(0.5, Math.max(0.05, half));
  return Math.round(Math.min(1 - edge, Math.max(edge, value)) * 1000) / 1000;
};

/** A clip as the player shows it: the one in view, or its neighbour while a transition shows both. */
export type PlayerClip = { id: string; assetId: string; still: boolean; trimInMs: number; trimOutMs: number | null; durationMs: number; effects?: ClipEffects; fit: "crop" | "pad" };

const keyOf = (clip: PlayerClip) => `${clip.id}:${clip.assetId}`;
const endOf = (clip: PlayerClip) => clip.trimOutMs ?? clip.durationMs;
const asBlend = (clip: PlayerClip): BlendClip => ({ trimInMs: clip.trimInMs, trimOutMs: clip.trimOutMs, durationMs: clip.durationMs, speed: clip.effects?.speed, transitionMs: clip.effects?.transitionIn?.durationMs, effects: clip.effects });
const textsAt = (clip: PlayerClip, sourceMs: number) => (clip.effects?.texts ?? []).filter(text => { const at = (sourceMs - clip.trimInMs) / (clip.effects?.speed ?? 1); return at >= text.startMs && at < text.endMs; });

/** How long the picture is held for a neighbour that is still loading, before the clips are joined with a plain cut instead. */
const HOLD_MS = 6000;

/** How a clip is drawn while a transition is on: slid, cut off at the left, or part see-through. */
function layerStyle(look: BlendLook, part: "under" | "over"): CSSProperties {
  if (part === "under") return look.under.up ? { transform: `translateY(${-look.under.up * 100}%)` } : {};
  return {
    ...(look.over.opacity < 1 ? { opacity: look.over.opacity } : {}),
    ...(look.over.cutLeft ? { clipPath: `inset(0 0 0 ${look.over.cutLeft * 100}%)` } : {}),
    ...(look.over.down ? { transform: `translateY(${look.over.down * 100}%)` } : {}),
  };
}

const textFace = (text: ClipText, frameHeight: number): CSSProperties => {
  const face = TEXT_FONTS[text.font ?? "sans"];
  return { fontSize: Math.max(10, text.size * frameHeight), color: text.color, fontFamily: face.css, fontWeight: face.weight };
};

export function EditorPlayer({
  clipId = "clip",
  before = null,
  after = null,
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
  /** The clip in view. When it changes, a clip that a transition was bringing in keeps playing where it is. */
  clipId?: string;
  /** The clip before, while this one's transition from it is on. */
  before?: PlayerClip | null;
  /** The clip after, where it comes in with a transition: loaded ahead, and shown over this one as this one ends. */
  after?: PlayerClip | null;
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
  const [nowMs, setNowMs] = useState(seekMs ?? trimInMs);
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
  const endMs = trimOutMs ?? durationMs;
  const clip: PlayerClip = { id: clipId, assetId: assetId ?? "", still, trimInMs, trimOutMs, durationMs, effects, fit };
  const clipKey = keyOf(clip);
  // Another clip, or another moment asked for: the picture and the text are of that moment at once, not a frame later.
  const asked = `${clipKey}|${seekRevision ?? ""}`;
  const [shown, setShown] = useState(asked);
  if (shown !== asked) { setShown(asked); setNowMs(Math.max(trimInMs, Math.min(endMs, seekMs ?? trimInMs))); setMoving(null); }

  // The pictures on screen, by clip. A clip keeps its element from the transition that brings it in to the end of its own turn.
  const media = useRef(new Map<string, HTMLVideoElement | HTMLImageElement>());
  const video = (key: string) => { const el = media.current.get(key); return el instanceof HTMLVideoElement ? el : null; };
  const specks = useRef<HTMLCanvasElement>(null);
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  // Which clips have a picture to show, and which never will. A neighbour with neither is waited for.
  const [loaded, setLoaded] = useState<Record<string, "ready" | "broken">>({});
  const mark = (key: string, as: "ready" | "broken") => setLoaded(current => current[key] === as ? current : { ...current, [key]: as });

  const due = assetId && !missing ? blendAt(before && asBlend(before), asBlend(clip), after && asBlend(after), nowMs) : null;
  const other = due ? (due.side === "in" ? before! : after!) : null;
  const otherKey = other ? keyOf(other) : null;
  const blend = due && otherKey && loaded[otherKey] === "ready" ? due : null;
  const look = blend ? blendLook(blend.kind, blend.progress) : null;
  const over = blend ? (blend.side === "in" ? clip : after!) : null;

  useLayoutEffect(() => { videoRefUsed.current = video(clipKey); });
  useEffect(() => {
    const node = frame.current; if (!node) return;
    const observer = new ResizeObserver(() => setFrameHeight(node.getBoundingClientRect().height));
    observer.observe(node); setFrameHeight(node.getBoundingClientRect().height);
    return () => observer.disconnect();
  }, [assetId]);

  // The clip in view, for events and frames that arrive after the player has moved on to the next one.
  const current = useRef(clipKey);
  useLayoutEffect(() => { current.current = clipKey; }, [clipKey]);
  const ended = useRef(false);
  function finishClip(key = clipKey) {
    if (key !== current.current || ended.current) return;
    ended.current = true;
    if (onClipEnd?.()) return;
    const el = videoRefUsed.current;
    if (el) {
      el.pause();
      el.currentTime = trimInMs / 1000;
    }
    onPlaying(false);
  }
  const onTimeRef = useRef(onTime);
  onTimeRef.current = onTime;
  const finishRef = useRef(finishClip);
  finishRef.current = finishClip;

  // Set while the picture is held for a neighbour that is still loading.
  const holding = useRef(false);
  // timeupdate fires only a few times a second; follow the frame clock while playing so the playhead, the text and a
  // transition keep up with the picture, and a trimmed clip stops at its end.
  useEffect(() => {
    if (!playing || still) return;
    let raf = 0;
    const tick = () => {
      const el = video(clipKey);
      if (el && !el.seeking) {
        const t = el.currentTime * 1000;
        if (t >= trimInMs && t < endMs) { setNowMs(t); onTimeRef.current?.(t); }
        else if (t >= endMs) finishRef.current(clipKey);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, still, clipKey, trimInMs, endMs]);

  // A photo has no media clock: it holds on this one, from where the playhead is to the end of its length.
  const stillAt = useRef(seekMs ?? trimInMs);
  useEffect(() => {
    if (!still || !playing) return;
    let raf = 0, last = performance.now();
    const tick = (now: number) => {
      if (!holding.current) stillAt.current = Math.min(endMs, stillAt.current + (now - last));
      last = now;
      const t = stillAt.current;
      setNowMs(t); onTimeRef.current?.(t);
      if (t >= endMs) { stillAt.current = trimInMs; finishRef.current(clipKey); return; }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [still, playing, clipKey, trimInMs, endMs]);

  useEffect(() => {
    ended.current = false;
    if (still) { stillAt.current = Math.max(trimInMs, Math.min(endMs, seekMs ?? trimInMs)); setNowMs(stillAt.current); }
  }, [clipKey, trimInMs, trimOutMs, seekRevision]);

  useEffect(() => {
    const el = video(clipKey);
    // Where the player is told the moment to show, that is set below.
    if (!el || (seekMs !== null && seekMs !== undefined)) return;
    const start = trimInMs / 1000;
    if (Number.isFinite(start) && Math.abs(el.currentTime - start) > 0.15) {
      el.currentTime = start;
    }
  }, [clipKey, trimInMs]);

  // What was last asked of the video. Its play and pause events arrive later than the calls that cause them, so a late
  // event never overrules a newer ask: Space pressed at a cut, as the next clip starts, still pauses it.
  const wantPlay = useRef(playing);
  useEffect(() => {
    holding.current = false;
    wantPlay.current = playing;
    const el = video(clipKey);
    if (!el) return;
    if (playing) {
      void el.play().catch(() => { if (wantPlay.current && !holding.current && current.current === clipKey) onPlaying(false); });
    } else {
      el.pause();
    }
  }, [clipKey, onPlaying, playing]);

  const lastClip = useRef(clipKey);
  useEffect(() => {
    const el = video(clipKey);
    if (!el || seekMs === null || seekMs === undefined) return;
    const to = Math.max(trimInMs, Math.min(endMs - 1, seekMs)) / 1000;
    // A clip a transition brought in is already playing at about this moment. Moving it would only stall the picture.
    const arrived = lastClip.current !== clipKey;
    lastClip.current = clipKey;
    if (arrived && playing && !el.paused && el.readyState >= 2 && Math.abs(el.currentTime - to) < LOOSE_S) return;
    el.currentTime = to;
  }, [clipKey, seekMs, seekRevision, trimInMs, endMs]);

  // The neighbours: loaded at the moment they are needed from, and moving with the clip in view while a transition is on.
  const started = useRef<string | null>(null);
  useEffect(() => {
    if (!due) started.current = null;
    for (const near of [before, after]) {
      const key = near && keyOf(near), el = key && media.current.get(key);
      if (!near || !key || !el) continue;
      const photo = el instanceof HTMLImageElement;
      if (photo ? el.complete && el.naturalWidth > 0 : el.readyState >= 2) mark(key, "ready");
      const on = due !== null && near === other && loaded[key] !== "broken";
      const toS = Math.max(near.trimInMs, Math.min(endOf(near) - 1, on ? due!.otherMs : near.trimInMs)) / 1000;
      const next = photo ? { wait: on && playing && !el.complete, seekTo: null, turn: null, pace: 1 } : followBeside(el, { on, playing, started: started.current === key, toS });
      if (on && playing) {
        const main = video(clipKey);
        if (next.wait) { holding.current = true; main?.pause(); }
        else {
          started.current = key;
          if (holding.current) { holding.current = false; void main?.play().catch(() => {}); }
        }
      }
      if (photo) continue;
      const rate = (near.effects?.speed ?? 1) * next.pace;
      if (el.playbackRate !== rate) el.playbackRate = rate;
      if (next.turn === "pause") el.pause();
      if (next.seekTo !== null) el.currentTime = next.seekTo;
      if (next.turn === "play") void el.play().catch(() => {});
    }
  });
  // A neighbour that does not come is not waited for: its transition plays as a cut.
  const waiting = Boolean(playing && otherKey && !loaded[otherKey]);
  useEffect(() => {
    if (!waiting || !otherKey) return;
    const id = window.setTimeout(() => {
      mark(otherKey, "broken");
      if (holding.current) { holding.current = false; void video(clipKey)?.play().catch(() => {}); }
    }, HOLD_MS);
    return () => window.clearTimeout(id);
  }, [waiting, otherKey, clipKey]);

  // The speed of the clip in view, and the sound of every clip on screen. The two of a transition cross over, on top of their own volumes.
  useLayoutEffect(() => {
    for (const row of [before, clip, after]) {
      const el = row && video(keyOf(row));
      if (!row || !el) continue;
      const speed = row.effects?.speed ?? 1;
      if (row === clip && el.playbackRate !== speed) el.playbackRate = speed;
      const share = !look ? (row === clip ? 1 : 0) : row === over ? look.sound.over : row === clip || row === other ? look.sound.under : 0;
      setPreviewVolume(el, (row.effects?.volume ?? 1) * share);
    }
  });
  useLayoutEffect(() => {
    if (!look?.speckled || !blend || !over || !specks.current) return;
    const el = media.current.get(keyOf(over));
    if (el) drawSpecks(specks.current, { media: el, fit: over.fit, crop: over.effects?.crop ?? null, background: over.effects?.background ?? "#000000" }, blend.progress);
  });

  function updateTime() {
    const el = videoRefUsed.current;
    if (!el || el.seeking || current.current !== clipKey) return;
    const t = el.currentTime * 1000;
    setNowMs(Math.min(t, endMs));
    if (playing) onTime?.(t);
    if (t < trimInMs) el.currentTime = trimInMs / 1000;
    if (t >= endMs) finishClip();
  }

  /** One clip's picture and the text on it, in its place in the transition if one is on. */
  function layer(row: PlayerClip) {
    const key = keyOf(row), main = row === clip;
    const part = !look ? null : row === over ? "over" as const : main || row === other ? "under" as const : null;
    const speckled = part === "over" && look!.speckled;
    const crop = row.effects?.crop ?? null;
    const picture: CSSProperties = {
      objectFit: row.fit === "crop" ? "cover" : "contain",
      // A transparent clip or photo shows the colour chosen in Look behind it, as the export lays it on that colour.
      ...(row.effects?.background ? { backgroundColor: row.effects.background } : {}),
      ...(crop ? { transform: `scale(${crop.zoom})`, transformOrigin: `${crop.x * 100}% ${crop.y * 100}%` } : {}),
      // Drawn speck by speck on the canvas over it instead.
      ...(speckled ? { opacity: 0 } : {}),
    };
    const keep = (el: HTMLVideoElement | HTMLImageElement | null) => { if (el) media.current.set(key, el); else media.current.delete(key); };
    const texts = textsAt(row, main ? nowMs : due && row === other ? due.otherMs : row.trimInMs);
    return <div key={key} className="editor-layer" data-beside={main ? undefined : ""} data-blend={part ?? undefined}
      style={part ? layerStyle(look!, part) : main ? undefined : { visibility: "hidden" }}>
      {row.still ? <img
        ref={keep}
        src={`/api/media/${row.assetId}`}
        alt=""
        data-editor-still=""
        onLoad={() => mark(key, "ready")}
        onError={() => mark(key, "broken")}
        onClick={main && onSelect ? () => onSelect({ kind: "picture" }) : undefined}
        className="aspect-video w-full bg-black"
        style={picture}
      /> : <video
        ref={keep}
        src={`/api/media/${row.assetId}`}
        onClick={main && onSelect && !playing ? () => onSelect({ kind: "picture" }) : undefined}
        className="aspect-video w-full bg-black"
        style={picture}
        playsInline
        preload="auto"
        onLoadedData={() => mark(key, "ready")}
        onSeeked={redraw}
        {...(main ? {
          onTimeUpdate: updateTime,
          onLoadedMetadata: (event: SyntheticEvent<HTMLVideoElement>) => { event.currentTarget.currentTime = Math.max(trimInMs, Math.min(endMs - 1, seekMs ?? trimInMs)) / 1000; },
          onPlay: (event: SyntheticEvent<HTMLVideoElement>) => { if (!wantPlay.current) { event.currentTarget.pause(); return; } onPlaying(true); },
          onPause: () => {
            if (wantPlay.current) return;
            onPlaying(false);
          },
          onEnded: () => finishClip(),
        } : { onLoadedMetadata: redraw, onCanPlay: redraw, onError: () => mark(key, "broken") })}
      />}
      {texts.map(text => {
        const place = main && moving?.id === text.id ? moving : text;
        const movable = main && Boolean(onTextMove) && !playing;
        return <span key={text.id} className="editor-preview-text" data-movable={movable || undefined} data-moving={(main && moving?.id === text.id) || undefined} data-style={text.style ?? "outline"}
          style={{ left: `${place.x * 100}%`, top: `${place.y * 100}%`, ...textFace(text, frameHeight), ...(speckled ? { opacity: blend!.progress } : {}) }}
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
    </div>;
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
            {[before, clip, after].map(row => row && layer(row))}
            {look?.speckled ? <canvas ref={specks} className="editor-specks" aria-hidden="true" /> : null}
            {overlays?.length ? <CanvasOverlays overlays={overlays} editMs={positionMs ?? nowMs} playing={playing} selectedId={selectedOverlay} frame={frame}
              onSelect={onSelect ? id => onSelect({ kind: "overlay", id }) : undefined} onChange={onOverlayChange} /> : null}
            {onMarkupAdd && !still ? (
              <MarkupOverlay key={clipKey} items={markup ?? []} tool={markupTool ?? null} noteText={noteText ?? ""} onAdd={onMarkupAdd} />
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
          {formatTrimTc(positionMs ?? nowMs)} / {formatTrimTc(totalMs ?? endMs)}
        </p>
      </div>

    </div>
  );
}
