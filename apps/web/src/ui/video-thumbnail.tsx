"use client";
import { memo, useEffect, useRef, useState } from "react";

/** Existing posters stay cheap; uploaded clips without one decode a local frame only when visible. */
export const VideoThumbnail = memo(function VideoThumbnail({ assetId, hasPoster, startMs = 0, className = "" }: { assetId: string; hasPoster: boolean; startMs?: number; className?: string }) {
  const host = useRef<HTMLDivElement>(null); const video = useRef<HTMLVideoElement>(null);
  const [visible, setVisible] = useState(false); const [posterFailed, setPosterFailed] = useState(false); const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!host.current || typeof IntersectionObserver === "undefined") { setVisible(true); return; }
    const observer = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) { setVisible(true); observer.disconnect(); } });
    observer.observe(host.current); return () => observer.disconnect();
  }, []);
  useEffect(() => { const node = video.current; if (node && node.readyState >= 1) node.currentTime = Math.max(0, Math.min((node.duration || Infinity) - 0.001, startMs / 1000)); }, [assetId, startMs]);
  return <div ref={host} className={`relative overflow-hidden bg-bg ${className}`} data-media-thumbnail={assetId} aria-hidden="true">
    {failed ? <span className="grid h-full w-full place-items-center p-1 text-[11px] text-muted">Preview unavailable</span> : hasPoster && !posterFailed ? <img src={`/api/media/${assetId}?poster=1`} alt="" loading="lazy" className="h-full w-full object-contain" onError={() => setPosterFailed(true)} /> : visible ? <video ref={video} src={`/api/media/${assetId}`} muted playsInline preload="metadata" tabIndex={-1} className="h-full w-full object-contain" onLoadedMetadata={event => { event.currentTarget.currentTime = Math.max(0, Math.min(event.currentTarget.duration - 0.001, startMs / 1000)); }} onError={() => setFailed(true)} /> : <span className="thumb-pending block h-full w-full" />}
  </div>;
});
