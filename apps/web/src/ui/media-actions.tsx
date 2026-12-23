"use client";
import { reloadCast } from "@/ui/use-project";
import { useEffect, useId, useState } from "react";
import { MediaPreviewButton } from "./media-preview";
import { getJson, sendJson } from "@/settings/api";

export function MediaActions({ assetId, kind, initialName = "Media", onRenamed, preview = true, previewOnly = false }: { assetId: string; kind: "image" | "video"; initialName?: string; onRenamed?: (name: string) => void; preview?: boolean; previewOnly?: boolean }) {
  const id = useId(); const [label, setLabel] = useState(initialName); const [name, setName] = useState(initialName); const [editing, setEditing] = useState(false); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  useEffect(() => { setLabel(initialName); }, [initialName]);
  async function beginRename() {
    if (busy) return;
    setBusy(true); setError(null);
    try {
      const got = await getJson<{ name: string; named: boolean }>(`/api/library/generated/${encodeURIComponent(assetId)}`);
      const current = got.ok && got.data.named ? got.data.name : label;
      setLabel(current); setName(current.slice(0, 80)); setEditing(true);
    } catch { setName(label.slice(0, 80)); setEditing(true); }
    finally { setBusy(false); }
  }
  async function save() {
    if (busy || !name.trim() || name.trim().length > 80) return;
    setBusy(true); setError(null);
    try {
      const result = await sendJson<{ name: string }>(`/api/library/generated/${encodeURIComponent(assetId)}`, "PUT", { name: name.trim() });
      if (!result.ok) { setError(result.message); return; }
      setLabel(result.data.name); reloadCast(); onRenamed?.(result.data.name); setEditing(false);
    } catch { setError("The name could not be saved. Try again."); }
    finally { setBusy(false); }
  }
  if (previewOnly) return <MediaPreviewButton assetId={assetId} kind={kind} name={label} />;
  return <div data-media-actions="" className="flex min-w-0 flex-col gap-2" onClick={event => event.stopPropagation()}>
    <div className="flex flex-wrap gap-2">{preview ? <MediaPreviewButton assetId={assetId} kind={kind} name={label} /> : null}
      {!editing ? <button type="button" className="btn-outline cut label min-h-11 px-4 text-xs" disabled={busy} onClick={() => void beginRename()}>Rename</button> : null}
    </div>
    {label !== initialName ? <p className="text-sm break-words">{label}</p> : null}
    {editing ? <form className="flex min-w-0 flex-wrap gap-2" onSubmit={event => { event.preventDefault(); void save(); }}>
      <label className="label w-full text-[11px] text-muted" htmlFor={id}>Media name</label><input id={id} autoFocus maxLength={80} value={name} onChange={event => setName(event.target.value)} className="field min-w-0 w-full text-sm" placeholder="Media name" />
      <button type="submit" disabled={busy || !name.trim()} className="btn-outline cut label min-h-11 px-3 text-xs">{busy ? "Saving…" : "Save name"}</button>
      <button type="button" disabled={busy} className="btn-outline cut label min-h-11 px-3 text-xs" onClick={() => setEditing(false)}>Cancel</button>
    </form> : null}
    {error ? <p role="alert" className="text-sm text-[color:var(--blood-text)]">{error}</p> : null}
  </div>;
}
