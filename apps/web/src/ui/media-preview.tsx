"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useModalLifecycle } from "./dialog";
import { createPortal } from "react-dom";
import { ControlledVideo, useMediaSound } from "./player-controls";

export function MediaPreview({ src, kind, name, onClose }: { src: string; kind: "image" | "video"; name: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useModalLifecycle(dialog);
  // A screen that holds its players to one sound (Recast) holds this one to it too, with the same playback row.
  const sound = useMediaSound();
  useEffect(() => {
    const playing = [...document.querySelectorAll("video")].filter(video => !video.paused && !dialog.current?.contains(video));
    playing.forEach(video => video.pause());
    return () => { playing.filter(video => video.isConnected).forEach(video => { void video.play().catch(() => undefined); }); };
  }, []);
  return createPortal(<dialog ref={dialog} aria-label={`Preview ${name}`} onCancel={event => { event.preventDefault(); event.stopPropagation(); onClose(); }} className="media-preview">
    <header className="flex shrink-0 items-center justify-between gap-4 border-b border-hairline px-4 py-3">
      <p className="min-w-0 truncate text-sm">{name}</p>
      <button type="button" autoFocus className="btn-outline cut label min-h-11 px-4 text-xs" onClick={onClose}>Close preview</button>
    </header>
    <div className="flex min-h-0 flex-1 items-center justify-center p-2 min-[900px]:p-4">
      {kind === "video" ? sound ? <ControlledVideo src={src} label={name} className="h-full w-full min-h-0 object-contain" autoPlay /> : <video src={src} controls autoPlay playsInline className="h-full w-full object-contain" /> : <img src={src} alt={name} className="h-full w-full object-contain" />}
    </div>
  </dialog>, document.body);
}

export function MediaPreviewButton({ assetId, src, kind = "image", name = "Media", children, className, onOpen }: { assetId?: string; src?: string; kind?: "image" | "video"; name?: string; children?: ReactNode; className?: string; onOpen?: () => void }) {
  const [open, setOpen] = useState(false);
  const url = src ?? `/api/media/${assetId}`;
  return <>
    <button type="button" aria-label={`Preview ${name}`} title={className?.split(" ").includes("kit-icon") ? `Preview ${name}` : undefined} className={className ?? "btn-outline cut label inline-flex min-h-11 items-center justify-center px-4 text-xs"} onClick={event => { event.stopPropagation(); onOpen?.(); setOpen(true); }}>{children ?? "Preview"}</button>
    {open ? <MediaPreview src={url} kind={kind} name={name} onClose={() => setOpen(false)} /> : null}
  </>;
}
