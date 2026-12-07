"use client";

import { deployment } from "@/brand";
import { useEffect, useRef, type PointerEvent } from "react";
import type { MarkupItem } from "@riff/core";

export function drawMarkup(ctx: CanvasRenderingContext2D, items: MarkupItem[], w: number, h: number) {
  ctx.strokeStyle = "#FF3FA4";
  ctx.fillStyle = "#FF3FA4";
  ctx.lineWidth = 3;
  ctx.lineCap = "round";
  ctx.font = "14px sans-serif";
  for (const row of items) {
    if (row.kind === "arrow") {
      const x1 = row.x1 * w;
      const y1 = row.y1 * h;
      const x2 = row.x2 * w;
      const y2 = row.y2 * h;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      const ang = Math.atan2(y2 - y1, x2 - x1);
      ctx.beginPath();
      ctx.moveTo(x2, y2);
      ctx.lineTo(x2 - 12 * Math.cos(ang - 0.4), y2 - 12 * Math.sin(ang - 0.4));
      ctx.lineTo(x2 - 12 * Math.cos(ang + 0.4), y2 - 12 * Math.sin(ang + 0.4));
      ctx.closePath();
      ctx.fill();
    } else {
      ctx.fillText(row.text, row.x * w, row.y * h);
    }
  }
}

/**
 * The video to read a frame from. The player asks for no CORS, so it plays from a storage link on another origin whatever
 * that storage's headers are (`deployment.media`). A canvas cannot read such a video, so there the same moment of the same
 * clip is loaded from this origin (`?stream=1`), only when a frame is wanted.
 */
async function readableVideo(video: HTMLVideoElement, assetId: string): Promise<HTMLVideoElement> {
  if (deployment.media !== "redirect") return video;
  const copy = document.createElement("video");
  copy.muted = true; copy.playsInline = true; copy.preload = "auto";
  const at = video.currentTime;
  await new Promise<void>((resolve, reject) => {
    const done = () => { copy.removeEventListener("seeked", done); resolve(); };
    copy.addEventListener("loadedmetadata", () => { copy.addEventListener("seeked", done); copy.currentTime = at; }, { once: true });
    copy.addEventListener("error", () => reject(new Error("frame")), { once: true });
    copy.src = `/api/media/${encodeURIComponent(assetId)}?stream=1`;
  });
  return copy;
}

export async function compositeMarkupFrame(shown: HTMLVideoElement, items: MarkupItem[], assetId: string): Promise<Blob> {
  const video = await readableVideo(shown, assetId);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, video.videoWidth || 640);
  canvas.height = Math.max(1, video.videoHeight || 360);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas");
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  drawMarkup(ctx, items, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("blob");
  return blob;
}

export function MarkupOverlay({
  items,
  tool,
  noteText,
  onAdd,
}: {
  items: MarkupItem[];
  tool: "arrow" | "note" | null;
  noteText: string;
  onAdd: (item: MarkupItem) => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ x1: number; y1: number } | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const parent = el.parentElement;
    const w = parent?.clientWidth ?? el.clientWidth;
    const h = parent?.clientHeight ?? el.clientHeight;
    el.width = Math.max(1, w);
    el.height = Math.max(1, h);
    const ctx = el.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, el.width, el.height);
    drawMarkup(ctx, items, el.width, el.height);
  }, [items]);

  function pos(e: PointerEvent<HTMLCanvasElement>) {
    const el = ref.current;
    if (!el) return { x: 0, y: 0 };
    const box = el.getBoundingClientRect();
    const w = Math.max(1, box.width);
    const h = Math.max(1, box.height);
    return { x: Math.min(1, Math.max(0, (e.clientX - box.left) / w)), y: Math.min(1, Math.max(0, (e.clientY - box.top) / h)) };
  }

  return (
    <canvas
      ref={ref}
      className="absolute inset-0 h-full w-full"
      style={{ pointerEvents: tool ? "auto" : "none" }}
      onPointerDown={(e) => {
        if (!tool) return;
        const p = pos(e);
        if (tool === "note") {
          const text = noteText.trim();
          if (!text) return;
          onAdd({ kind: "note", x: p.x, y: p.y, text });
          return;
        }
        drag.current = { x1: p.x, y1: p.y };
      }}
      onPointerUp={(e) => {
        if (!tool || tool !== "arrow" || !drag.current) return;
        const p = pos(e);
        onAdd({ kind: "arrow", x1: drag.current.x1, y1: drag.current.y1, x2: p.x, y2: p.y });
        drag.current = null;
      }}
    />
  );
}
