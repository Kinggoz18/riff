"use client";

import { formatTrimTc, type ClipEffects, type EditRegion, type MarkupItem } from "@riff/core";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { AreaBox } from "@/ui/improve/marked-area";
import { MarkupOverlay } from "./markup";
import { setPreviewVolume } from "./preview-gain";
import { deployment } from "@/brand";

// Mark-up reads the shown frame into a canvas. Where media comes from the storage's own link (`deployment.media`), that link is
// on another origin, so the clip is asked for with CORS and the canvas can still be read.
const MEDIA_CORS = deployment.media === "redirect" ? "anonymous" : undefined;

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
}) {
  const localRef = useRef<HTMLVideoElement>(null);
  const videoRefUsed = videoRef ?? localRef;
  const ended = useRef(false);
  const [sourceTime, setSourceTime] = useState(trimInMs);
  const [liveMs, setLiveMs] = useState(trimInMs);
  const [frameHeight, setFrameHeight] = useState(0);
  const frame = useRef<HTMLDivElement>(null);
  const speed = effects?.speed ?? 1;
  const crop = effects?.crop ?? null;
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

  useEffect(() => {
    ended.current = false;
    setSourceTime(seekMs ?? trimInMs);
  }, [assetId, trimInMs, trimOutMs, seekRevision]);

  useEffect(() => {
    const el = videoRefUsed.current;
    if (!el || !assetId) return;
    const start = trimInMs / 1000;
    if (Number.isFinite(start) && Math.abs(el.currentTime - start) > 0.15) {
      el.currentTime = start;
    }
  }, [assetId, trimInMs, videoRefUsed]);

  useEffect(() => {
    const el = videoRefUsed.current;
    if (!el || !assetId) return;
    if (playing) {
      void el.play().catch(() => onPlaying(false));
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
            <video
              ref={videoRefUsed}
              src={`/api/media/${assetId}`}
              crossOrigin={MEDIA_CORS}
              className="aspect-video w-full bg-black"
              style={{ objectFit: fit === "crop" ? "cover" : "contain", ...(crop ? { transform: `scale(${crop.zoom})`, transformOrigin: `${crop.x * 100}% ${crop.y * 100}%` } : {}) }}
              playsInline
              preload="auto"
              onTimeUpdate={updateTime}
              onLoadedMetadata={event => { event.currentTarget.currentTime = Math.max(trimInMs, Math.min(endMs - 1, seekMs ?? trimInMs)) / 1000; }}
              onPlay={() => onPlaying(true)}
              onPause={() => {
                if (playing) return;
                onPlaying(false);
              }}
              onEnded={finishClip}
            />
            {(effects?.texts ?? []).filter(text => { const at = (liveMs - trimInMs) / speed; return at >= text.startMs && at < text.endMs; }).map(text => (
              <span key={text.id} className="editor-preview-text" style={{ top: `${text.y * 100}%`, fontSize: Math.max(10, text.size * frameHeight), color: text.color }}>{text.text}</span>
            ))}
            {onMarkupAdd ? (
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
