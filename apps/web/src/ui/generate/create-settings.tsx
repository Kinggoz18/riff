"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { CAMERA_PRESETS, LOOK_PRESETS, SHOT_TYPES, VIEW_ANGLES, styleProfile, type CastItem, type ImageUseAs, type ReferenceUse } from "@riff/core";
import { InspectorSection } from "@/ui/kit";
import { Select } from "@/ui/select";
import { MediaPreviewButton } from "@/ui/media-preview";
import { FieldLabel } from "@/ui/fields";
import { StyleRow, type StylePackTile } from "@/ui/styles/style-row";
import { SeedField } from "./seed-field";
import { IMAGE_TASK_LABEL, IMAGE_TASK_HELP, imageUses, canChooseView } from "./steps";
import type { GenerateOutput } from "./types";
import type { HarnessState } from "./harness-bar";
import type { BlockingState } from "@/ui/blocking/blocking-section";

export type CreateReference = { use: ReferenceUse; name: string; thumb: string | null };

function FrameInput({ label, asset, busy, onChange }: { label: string; asset: { id: string; name: string; thumb?: string | null } | null; busy: boolean; onChange: (file: File | null) => void }) {
  const input = useRef<HTMLInputElement>(null);
  return <div className="create-frame-input"><input ref={input} aria-label={`${label} file`} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" tabIndex={-1} onChange={event => { onChange(event.target.files?.[0] ?? null); event.target.value = ""; }} />
    <button className="btn-outline min-h-11 px-4" type="button" disabled={busy} onClick={() => input.current?.click()} onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); if (event.dataTransfer.files.length === 1) onChange(event.dataTransfer.files[0] ?? null); }}>
      {asset?.thumb ? <img src={asset.thumb} alt={`Selected ${label.toLowerCase()}`} /> : null}{asset ? `Replace ${label.toLowerCase()}` : label}
    </button>
    {asset ? <><span className="text-muted">{asset.name}</span>{asset.thumb ? <MediaPreviewButton src={asset.thumb} name={label} className="btn-quiet min-h-11" /> : null}<button className="btn-quiet min-h-11" type="button" disabled={busy} onClick={() => onChange(null)}>Remove {label.toLowerCase()}</button></> : null}
  </div>;
}

/** The length of what is sent, against the model's limit. Worked out only while its section is open, never per keystroke otherwise. */
function SentCount({ length, limit }: { length: () => number; limit: number }) {
  const line = useRef<HTMLParagraphElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const section = line.current?.closest("details");
    if (!section) { setOpen(true); return; }
    const sync = () => setOpen(section.open);
    sync();
    section.addEventListener("toggle", sync);
    return () => section.removeEventListener("toggle", sync);
  }, []);
  return <p ref={line} className="font-mono text-muted" data-prompt-count>{open ? `${length()}/${limit}` : null}</p>;
}

export function CreateSettings(p: {
  defaultSection: "shot" | "frames" | "look";
  blocking: BlockingState; blockingNote: string | null;
  /** The layout's own sections (scene, stand-ins, moments, camera path) when the shot is blocked. */
  layout?: ReactNode;
  /** The sent prompt's length, worked out when asked; `sentLimit` is the model's own limit. */
  sentLength: () => number; sentLimit: number; output: GenerateOutput; busy: boolean; harness: HarnessState; onHarness: (patch: Partial<HarnessState>) => void;
  camera: string | null; onCamera: (id: string | null) => void; lens: string; viewpoint: string; onLens: (value: string) => void; onViewpoint: (value: string) => void;
  cast: CastItem[]; selectedCast: string[]; onCast: (id: string, selected: boolean) => void;
  references: CreateReference[]; projectReferences: ReferenceUse[]; onOpenRefs: () => void; onRemoveRef: (index: number) => void;
  start: { id: string; name: string; thumb?: string | null } | null; end: { id: string; name: string; thumb?: string | null } | null;
  startOn: boolean; onStartOn: (on: boolean) => void; onStart: (file: File | null) => void; onEnd: (file: File | null) => void;
  motion: { assetId: string; name: string } | null; motionClips: Array<{ id: string; name: string; assetId: string }>; onMotionFile: (file: File | null) => void; onMotion: (value: { assetId: string; name: string } | null) => void;
  motionMode: "fast" | "advanced" | "advanced-face"; onMotionMode: (value: "fast" | "advanced" | "advanced-face") => void;
  nativeAudio: boolean; audio: boolean; onAudio: (on: boolean) => void;
  overrideLook: boolean; onOverrideLook: (on: boolean) => void; lookLabel: string; lookPresetId: string | null; onLook: (id: string | null) => void;
  style: string | null; packs: StylePackTile[]; onStyle: (id: string | null) => void; previewing: ReadonlySet<string>; canPreview: boolean; onPreview: (id: string) => void; packImagesLeftOut: boolean;
  seed: string; onSeed: (value: string) => void; pickBest: boolean; onPickBest: (on: boolean) => void; imageCountMax: number;
  useAs: ImageUseAs; onUseAs: (value: ImageUseAs) => void; angle: string | null; onAngle: (value: string | null) => void; promptOnly: boolean; frontOnly: boolean;
}) {
  const motionFile = useRef<HTMLInputElement>(null);
  const still = p.output === "still";
  const avatars = p.references.some(row => row.use.source.type === "avatar");
  const allReferences = [...p.references.map(row => row.use), ...p.projectReferences];
  const angle = canChooseView(p.output, p.useAs, allReferences);
  return <>
    <InspectorSection label="Shot" summary={p.harness.shotType || "Not set"} open={p.defaultSection === "shot"}>
      <div><FieldLabel htmlFor="create-shot-type">Shot type</FieldLabel><Select id="create-shot-type" value={p.harness.shotType} options={[{ value: "", label: "Not set" }, ...SHOT_TYPES.map(value => ({ value, label: value.replaceAll("-", " ").replace(/^./, c => c.toUpperCase()) }))]} disabled={p.busy} onChange={shotType => p.onHarness({ shotType })} /></div>
      {!still ? <div><FieldLabel htmlFor="create-camera">Camera</FieldLabel><Select id="create-camera" value={p.camera ?? ""} options={[{ value: "", label: "No camera move" }, ...CAMERA_PRESETS.map(row => ({ value: row.id, label: row.label }))]} onChange={value => p.onCamera(value || null)} disabled={p.busy} /></div> : null}
      <div><FieldLabel htmlFor="create-viewpoint">Viewpoint</FieldLabel><input id="create-viewpoint" className="field w-full" value={p.viewpoint} disabled={p.busy} maxLength={120} onChange={event => p.onViewpoint(event.target.value)} placeholder="Eye level" /></div>
      <div><FieldLabel htmlFor="create-lens">Lens</FieldLabel><input id="create-lens" className="field w-full" value={p.lens} disabled={p.busy} maxLength={80} onChange={event => p.onLens(event.target.value)} placeholder="35mm" /></div>
      {still ? <><div><FieldLabel htmlFor="generate-use-as">Image task</FieldLabel><Select id="generate-use-as" value={p.useAs} options={imageUses(allReferences.length > 0, p.useAs).map(value => ({ value, label: IMAGE_TASK_LABEL[value] }))} onChange={value => p.onUseAs(value as ImageUseAs)} disabled={p.busy} /><p className="text-muted">{IMAGE_TASK_HELP[p.useAs]}</p></div>
        <p className="text-muted" data-soon-tasks>Soon: Outpaint to a shape, Relight with a reference, Split into layers, Product holding and Try-on.</p>
        {p.useAs === "edit" && !allReferences.length ? <p className="text-muted">Attach a reference first.</p> : null}
        {p.useAs === "sheet" ? <p className="text-muted">{p.imageCountMax < 4 ? "This model makes one image at a time." : "Four stills, one run."}</p> : null}
        {p.promptOnly ? <p className="text-muted">This model takes the prompt as words only.</p> : null}
        {angle ? <div><span className="label">Angle</span><div className="camera-scroller" role="group" aria-label="Angle">{VIEW_ANGLES.map(row => <button key={row.id} type="button" aria-pressed={row.id === p.angle} className={row.id === p.angle ? "camera-chip camera-chip-on" : "camera-chip"} onClick={() => p.onAngle(row.id === p.angle ? null : row.id)}>{row.label}</button>)}</div></div> : null}
        <Link className="btn-quiet min-h-11" href="/library/avatars?new=1">Create avatar</Link></> : null}
    </InspectorSection>
    {!still && p.blocking.mode !== "off" ? <div className="create-layout-sections" aria-label="Layout">{p.layout ?? <p className="text-muted kit-inspector-note">{p.blocking.mode === "model" ? "Let it rip drafts the layout, then makes the take. Its settings appear here once it is drafted." : "Loading the layout…"}</p>}{p.blockingNote ? <p className="text-muted" role="status" data-blocking-note>{p.blockingNote}</p> : null}</div> : null}
    <InspectorSection label="Cast & references" summary={p.selectedCast.length || p.references.length ? "Attached" : "None"}>
      {p.cast.length ? <div className="create-cast-list" aria-label="Project cast">{p.cast.map(item => <label key={item.id} className="create-cast-option"><input type="checkbox" checked={p.selectedCast.includes(item.id) || item.pin === "always"} disabled={p.busy || item.pin === "always"} onChange={event => p.onCast(item.id, event.target.checked)} /><span>{item.name}</span>{item.pin === "always" ? <span className="text-muted">Always</span> : null}</label>)}</div> : <p className="text-muted">Add cast in the project pane, or type @ to choose a name.</p>}
      <div><p className="label">Just this take</p><button type="button" className="btn-quiet min-h-11" onClick={p.onOpenRefs}>References</button>
      {p.references.length ? <ul className="create-one-off-list">{p.references.map((row, index) => <li key={`${row.use.source.type}:${row.use.source.id}`}><span>{row.thumb ? <img src={row.thumb} alt="" /> : null}{row.name}</span><button type="button" className="btn-quiet min-h-11" aria-label={`Remove ${row.name}`} onClick={() => p.onRemoveRef(index)}>Remove</button></li>)}</ul> : null}</div>
      {p.frontOnly ? <p className="text-muted">Only the front view fits this model.</p> : null}
      {avatars ? <p className="text-muted">Avatars keep their saved look. Remove them to use pictures or a style pack.</p> : null}
    </InspectorSection>
    <InspectorSection label="Frames" open={p.defaultSection === "frames"} summary={p.start || p.end || p.motion ? "Attached" : still ? "Video only" : "None"}>
      {still ? <p className="text-muted">Frames are for video. Change Output settings to make a clip.</p> : <>
        {!avatars ? <><label className="harness-check"><input type="checkbox" checked={p.startOn} disabled={p.busy} onChange={event => p.onStartOn(event.target.checked)} />Use a start frame</label>
        {p.startOn ? <FrameInput label="Start frame" asset={p.start} busy={p.busy} onChange={p.onStart} /> : null}
        <FrameInput label="End frame" asset={p.end} busy={p.busy} onChange={p.onEnd} /></> : null}
        <div><p className="label">Match this motion</p><input type="file" ref={motionFile} className="sr-only" aria-label="Motion clip file" accept="video/mp4,video/webm,video/quicktime" tabIndex={-1} onChange={event => { p.onMotionFile(event.target.files?.[0] ?? null); event.target.value = ""; }} /><button type="button" disabled={p.busy} className="btn-quiet min-h-11" onClick={() => motionFile.current?.click()}>{p.motion?.name ?? "Pick a source clip"}</button>
        {p.motion ? <button type="button" className="btn-quiet min-h-11" onClick={() => p.onMotion(null)}>Remove motion clip</button> : null}
        {p.motionClips.length ? <Select id="create-motion-clip" ariaLabel="Motion clip" value={p.motion?.assetId ?? ""} options={[{ value: "", label: "No clip" }, ...p.motionClips.map(row => ({ value: row.assetId, label: row.name }))]} onChange={value => { const row = p.motionClips.find(row => row.assetId === value); p.onMotion(row ? { assetId: row.assetId, name: row.name } : null); }} /> : null}
        {p.motion ? <Select id="create-motion-guide" ariaLabel="Motion guide" value={p.motionMode} options={[{ value: "fast", label: "Fast" }, { value: "advanced", label: "Advanced" }, { value: "advanced-face", label: "Advanced + face" }]} onChange={value => p.onMotionMode(value as typeof p.motionMode)} /> : null}</div>
      </>}
    </InspectorSection>
    <InspectorSection label="Look" open={p.defaultSection === "look"} summary={p.overrideLook ? "Override" : "Project look"}>
      <Select id="create-look-source" ariaLabel="Look source" value={p.overrideLook ? "take" : "project"} options={[{ value: "project", label: "Project look" }, { value: "take", label: "Override for this take" }]} onChange={value => p.onOverrideLook(value === "take")} disabled={p.busy || avatars} />
      {p.overrideLook && !avatars ? <><StyleRow packs={p.packs} value={p.style} previewingIds={p.previewing} canPreview={p.canPreview} onChange={p.onStyle} onMakePreviews={p.onPreview} />{styleProfile(p.style).lensLooks ? <><div><FieldLabel htmlFor="generate-look">Look preset</FieldLabel><Select id="generate-look" value={p.lookPresetId ?? ""} options={[{ value: "", label: "No look" }, ...LOOK_PRESETS.map(row => ({ value: row.id, label: row.label }))]} onChange={value => p.onLook(value || null)} /><p className="text-muted">{LOOK_PRESETS.find(row => row.id === p.lookPresetId)?.phrase}</p></div><label className="harness-check"><input type="checkbox" checked={p.harness.photoreal} onChange={event => p.onHarness({ photoreal: event.target.checked })} />Photoreal</label></> : <p className="text-muted" data-style-own-look="">This style draws its own look, so lens looks and Photoreal do not apply.</p>}</> : <p className="text-muted">{avatars ? "The avatar's saved look." : p.lookLabel}</p>}
      {p.packImagesLeftOut ? <p className="text-muted" role="status">Some pack images were left out.</p> : null}
    </InspectorSection>
    <InspectorSection label="Advanced" summary={p.harness.sendAsWritten ? "As written" : "Auto"}>
      <SentCount length={p.sentLength} limit={p.sentLimit} />
      {!still ? <SeedField value={p.seed} onChange={p.onSeed} disabled={p.busy} /> : null}
      {still && p.useAs !== "sheet" && p.imageCountMax >= 2 ? <label className="harness-check"><input type="checkbox" checked={p.pickBest} onChange={event => p.onPickBest(event.target.checked)} />Make two and pick the better · two stills and one check</label> : null}
      {p.nativeAudio && !still ? <label className="harness-check"><input type="checkbox" checked={p.audio} onChange={event => p.onAudio(event.target.checked)} />Native sound</label> : null}
      <label className="harness-check"><input type="checkbox" checked={p.harness.useProject === true} onChange={event => p.onHarness({ useProject: event.target.checked })} />Use this project's place, pinned cast and rules</label>
      <label className="harness-check"><input type="checkbox" checked={p.harness.sendAsWritten} onChange={event => p.onHarness({ sendAsWritten: event.target.checked })} />Send my words as written</label>
    </InspectorSection>
  </>;
}
