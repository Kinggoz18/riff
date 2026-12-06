"use client";
import { useEffect, useRef, useState } from "react";
import { placeInSetting, settingSentence, withSetting, type ReferenceUse, type SceneNote } from "@riff/core";
import { Sheet } from "@/ui/dialog";
import { FieldLabel } from "@/ui/fields";
import { Select } from "@/ui/select";
import { uploadImage } from "@/ui/image-upload";
import { UploadStatus } from "@/ui/upload-status";
import { getJson } from "@/settings/api";
import type { GeneratedRow } from "@/ui/library/library-studio";

/** A scene reference is a picture of the place, used as a scene and not as a person. */
export const isSceneUse = (use: ReferenceUse) => use.source.type === "asset" && use.role === "scene";
const asScene = (assetId: string): ReferenceUse => ({ source: { type: "asset", id: assetId }, role: "scene", strength: 0.8 });

/**
 * Scenes for the whole short: pictures you made in Create or Home, or upload. They attach as scene references,
 * so every shot is written and made in that place. Choosing never generates.
 */
export function SceneStills({ value, notes = {}, disabled = false, onChange }: { value: ReferenceUse[]; notes?: Record<string, { summary: string; places: Array<{ name: string }> }>; disabled?: boolean; onChange: (next: ReferenceUse[]) => void }) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<GeneratedRow[] | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!open || rows) return;
    let live = true;
    void getJson<{ items: GeneratedRow[] }>("/api/library/generated?kind=still&limit=50").then((got) => { if (live) setRows(got.ok ? got.data.items : []); });
    return () => { live = false; };
  }, [open, rows]);
  const ids = value.map((use) => use.source.id);
  async function upload(file: File | undefined) {
    if (!file) return;
    setError(null); setBusy(`Uploading ${file.name}`);
    const result = await uploadImage(file);
    setBusy(null);
    if (!result.ok) { setError(`${result.message} ${result.hint}`); return; }
    if (!ids.includes(result.assetId)) onChange([...value, asScene(result.assetId)]);
  }
  return <div className="min-w-0" data-idea-scene="">
    <p className="label mb-1 text-xs text-muted">Scene (optional)</p>
    <p className="mb-3 text-sm text-muted">Attach pictures of the places, made in Create or Home or uploaded. Planning looks at each one and finds the places in it. A shot can show part of a scene, leave a landmark out, or cut to another scene.</p>
    {value.length ? <ul className="mb-3 flex flex-wrap gap-3" aria-label="Scenes">
      {value.map((use) => <li key={use.source.id} className="grid max-w-48 gap-1">
        <img src={`/api/media/${use.source.id}?poster=1`} alt="Scene" className="h-20 w-auto max-w-full border border-line object-cover" />
        {notes[use.source.id] ? <p className="text-xs text-muted" data-scene-places="">{notes[use.source.id]!.places.length ? `Places: ${notes[use.source.id]!.places.map((place) => place.name).join(", ")}` : "One place"}</p> : null}
        <button type="button" className="btn-outline cut label min-h-11 px-3 text-xs" disabled={disabled} onClick={() => onChange(value.filter((row) => row.source.id !== use.source.id))}>Remove</button>
      </li>)}
    </ul> : <p className="mb-3 text-sm text-muted">No scene chosen.</p>}
    <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" aria-label="Scene picture" tabIndex={-1} disabled={disabled || !!busy}
      onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; void upload(file); }} />
    <div className="flex flex-wrap gap-2">
      <button type="button" className="btn-outline cut label min-h-11 px-4 text-xs" disabled={disabled} onClick={() => { setPicked([]); setOpen(true); }}>Choose generated scene</button>
      <button type="button" className="btn-outline cut label min-h-11 px-4 text-xs" disabled={disabled || !!busy} onClick={() => fileRef.current?.click()}>Upload picture</button>
    </div>
    <UploadStatus message={busy} />
    {error ? <p role="alert" className="mt-2 text-sm text-hot">{error}</p> : null}
    {open ? <Sheet title="Choose generated scene" size="lg" onClose={() => setOpen(false)} footer={<><button type="button" className="btn-quiet" data-dialog-initial="" onClick={() => setOpen(false)}>Cancel</button><button type="button" className="btn-primary cut label min-h-11 px-4 text-xs" disabled={!picked.length} onClick={() => { onChange([...value, ...picked.map(asScene)]); setOpen(false); }}>Use {picked.length || ""}</button></>}>
        {rows === null ? <p className="text-muted">Loading…</p> : rows.length === 0 ? <p className="text-muted">No generated pictures yet. Make one in Create or Home.</p> :
          <ul className="grid max-h-[50vh] grid-cols-2 gap-3 overflow-auto min-[600px]:grid-cols-3">
            {rows.map((row) => {
              const assetId = row.assetIds[0]!; const on = picked.includes(assetId) || ids.includes(assetId);
              return <li key={row.id}><button type="button" aria-pressed={on} disabled={ids.includes(assetId)} className={on ? "camera-chip camera-chip-on cut-sm grid w-full gap-1 p-1" : "camera-chip cut-sm grid w-full gap-1 p-1"} onClick={() => setPicked((cur) => cur.includes(assetId) ? cur.filter((id) => id !== assetId) : [...cur, assetId])}>
                <img src={`/api/media/${assetId}?poster=1`} alt="" className="aspect-video w-full object-cover" />
                <span className="label truncate text-[11px]">{row.name}</span>
              </button></li>;
            })}
          </ul>}
    </Sheet> : null}
  </div>;
}

/** One shot's scene and place. It overrides what planning chose; the Setting sentence in the prompt follows. Choosing never generates. */
export function ShotScene({ shotId, prompt, references, scenes, notes, onChange }: {
  shotId: string; prompt: string; references: ReferenceUse[]; scenes: ReferenceUse[];
  notes: Record<string, SceneNote>;
  onChange: (next: { references: ReferenceUse[]; prompt: string }) => void;
}) {
  if (!scenes.length) return null;
  const current = scenes.findIndex((scene) => references.some((use) => isSceneUse(use) && use.source.id === scene.source.id));
  const places = current >= 0 ? notes[scenes[current]!.source.id]?.places.map((place) => place.name) ?? [] : [];
  const place = placeInSetting(prompt, places);
  const label = (i: number) => `Scene ${i + 1}`;
  const apply = (index: number, chosenPlace: string) => onChange({
    references: [...references.filter((use) => !isSceneUse(use)), ...(index >= 0 ? [scenes[index]!] : [])],
    prompt: withSetting(prompt, index < 0 ? "" : settingSentence(label(index), chosenPlace || null, notes[scenes[index]!.source.id] ?? null)),
  });
  return <div className="mt-4 grid min-w-0 gap-4" data-shot-scene={shotId}>
    <div>
      <FieldLabel htmlFor={`shot-scene-${shotId}`}>Scene</FieldLabel>
      <Select id={`shot-scene-${shotId}`} value={String(current)} options={[{ value: "-1", label: "No scene" }, ...scenes.map((_, i) => ({ value: String(i), label: label(i) }))]} onChange={(value) => apply(Number(value), "")} />
      {current >= 0 ? <img src={`/api/media/${scenes[current]!.source.id}?poster=1`} alt={label(current)} className="mt-2 h-20 w-auto max-w-full border border-line object-cover" /> : null}
    </div>
    {places.length ? <div>
      <FieldLabel htmlFor={`shot-place-${shotId}`}>Place</FieldLabel>
      <Select id={`shot-place-${shotId}`} value={place} options={[{ value: "", label: "Whole scene" }, ...places.map((name) => ({ value: name, label: name }))]} onChange={(value) => apply(current, value)} />
      <p className="mt-2 text-xs text-muted">Pick a place to put it in this shot, or the whole scene to leave the landmark out of frame.</p>
    </div> : null}
  </div>;
}
