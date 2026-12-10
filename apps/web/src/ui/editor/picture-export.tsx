"use client";

import { useState } from "react";
import { Select } from "@/ui/select";
import { ShapeIcon } from "./delivery-control";

export type PictureFormat = "png" | "jpeg" | "webp";
export type PictureSize = { width: number; height: number; fit: "crop" | "pad" } | null;
export type PictureSaved = { assetId: string; name: string };

const FORMATS: Array<{ value: PictureFormat; label: string }> = [
  { value: "png", label: "PNG · keeps transparency" },
  { value: "jpeg", label: "JPEG · smaller file" },
  { value: "webp", label: "WebP · small and sharp" },
];
const SIZES = [
  { value: "own", label: "The photo's own size", size: null },
  { value: "square", label: "Square · 1080×1080", size: [1080, 1080] },
  { value: "portrait", label: "Portrait 4:5 · 1080×1350", size: [1080, 1350] },
  { value: "story", label: "Story 9:16 · 1080×1920", size: [1080, 1920] },
  { value: "landscape", label: "Landscape · 1920×1080", size: [1920, 1080] },
] as const;

/**
 * A photo exported as a picture, not a video: its type (PNG keeps what is clear, JPEG is smaller) and its size (its own, or
 * a size for a feed or a story, filled or fitted with bars). It keeps the photo's crop, zoom and text as the preview shows
 * them. The new picture goes to Assets beside the original, and can be downloaded at once.
 */
export function PictureExport({ photo, disabled, onSave }: {
  photo: { id: string; title: string } | null;
  disabled: boolean;
  onSave: (options: { format: PictureFormat; size: PictureSize }) => Promise<PictureSaved | { error: string }>;
}) {
  const [format, setFormat] = useState<PictureFormat>("png");
  const [sizeId, setSizeId] = useState<(typeof SIZES)[number]["value"]>("own");
  const [fit, setFit] = useState<"crop" | "pad">("crop");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<PictureSaved | { error: string } | null>(null);
  const preset = SIZES.find(row => row.value === sizeId)!;
  const save = () => {
    setSaving(true); setSaved(null);
    void onSave({ format, size: preset.size ? { width: preset.size[0], height: preset.size[1], fit } : null }).then(setSaved).finally(() => setSaving(false));
  };
  if (!photo) return <p className="text-sm text-muted">Select a photo on the timeline to export it as a picture.</p>;
  return <div className="grid gap-4" data-picture-export="">
    <p className="text-sm">Exports <strong>{photo.title || "the photo"}</strong> as you see it: its crop, zoom and text.</p>
    <div className="grid gap-1 text-xs"><span className="label">Picture type</span><Select id="picture-format" ariaLabel="Picture type" value={format} options={FORMATS} disabled={disabled || saving} onChange={value => setFormat(value as PictureFormat)} /></div>
    <div className="grid gap-1 text-xs"><span className="label">Size</span><Select id="picture-size" ariaLabel="Picture size" value={sizeId} options={SIZES.map(row => ({ value: row.value, label: row.label, icon: <ShapeIcon size={row.size} /> }))} disabled={disabled || saving} onChange={value => setSizeId(value as typeof sizeId)} /></div>
    {preset.size ? <div className="grid gap-1 text-xs"><span className="label">When shapes differ</span><Select id="picture-fit" ariaLabel="When shapes differ" value={fit} options={[{ value: "crop", label: "Crop to fill" }, { value: "pad", label: "Fit with bars" }]} disabled={disabled || saving} onChange={value => setFit(value as "crop" | "pad")} /></div> : null}
    <button type="button" className="btn-primary cut label min-h-11 px-4" disabled={disabled || saving} onClick={save}>{saving ? "Saving the picture…" : "Save picture"}</button>
    {saving ? <p role="status" className="text-xs text-muted">Saving the picture…</p> : null}
    {saved && "assetId" in saved ? <p role="status" className="flex flex-wrap gap-x-4 gap-y-1 text-sm" data-picture-saved="">
      <span>Saved as {saved.name}.</span>
      <a className="underline" href={`/api/media/${encodeURIComponent(saved.assetId)}?download=1`}>Download</a>
      <a className="underline" href={`/library?id=${encodeURIComponent(saved.assetId)}`}>See it in Assets</a>
    </p> : null}
    {saved && "error" in saved ? <p role="alert" className="text-sm">{saved.error}</p> : null}
  </div>;
}
