"use client";
import { useRef, useState } from "react";
import { uploadImage } from "@/ui/image-upload";
import { UploadStatus } from "@/ui/upload-status";

/** Choose or remove a picture used as a shot's first frame. Choosing never generates. */
export function StartPicture({ assetId, disabled = false, onChange }: { assetId: string | null; disabled?: boolean; onChange: (assetId: string | null) => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function choose(file: File | undefined) {
    if (!file) return;
    setError(null); setBusy(`Uploading ${file.name}`);
    const result = await uploadImage(file);
    setBusy(null);
    if (!result.ok) { setError(`${result.message} ${result.hint}`); return; }
    onChange(result.assetId);
  }
  return <div className="mt-3 min-w-0" data-start-picture>
    {assetId ? <img src={`/api/media/${assetId}?poster=1`} alt="First frame" className="mb-3 h-24 w-auto max-w-full border border-line object-cover" /> : null}
    <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" aria-label="First frame picture" tabIndex={-1} disabled={disabled || !!busy}
      onChange={event => { const file = event.target.files?.[0]; event.target.value = ""; void choose(file); }} />
    <div className="flex flex-wrap gap-2">
      <button type="button" className="btn-outline cut label min-h-11 px-4 text-xs" disabled={disabled || !!busy} onClick={() => fileRef.current?.click()}>{assetId ? "Change picture" : "Choose picture"}</button>
      {assetId ? <button type="button" className="btn-outline cut label min-h-11 px-4 text-xs" disabled={disabled || !!busy} onClick={() => onChange(null)}>Remove picture</button> : null}
    </div>
    <UploadStatus message={busy} />
    {error ? <p role="alert" className="mt-2 text-sm text-hot">{error}</p> : null}
  </div>;
}
