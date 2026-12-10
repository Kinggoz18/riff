"use client";

import { CAMERA_PRESETS, FRAMING_OPTIONS, LIGHTING_OPTIONS, MOOD_OPTIONS } from "@riff/core";
import { useState } from "react";
import { FieldLabel } from "@/ui/fields";
import { Select } from "@/ui/select";

export type BatchPatch = { framing?: string; durationSec?: number; cameraPresetId?: string | null; mood?: string; lighting?: string; cut?: "hard" | "continue" };

const KEEP = "";
const withKeep = (rows: ReadonlyArray<{ id: string; label: string }>) => [{ value: KEEP, label: "Leave as is" }, ...rows.map(r => ({ value: r.id, label: r.label }))];

/**
 * Settings for every selected shot at once. A setting left on "Leave as is" changes nothing; Apply changes only what was chosen.
 * Apply says so while the shots are saved, then says whether they were (`onApply` resolves to false when they were not).
 */
export function BatchPanel({ count, durationChoices, busy, onApply, onClear }: {
  count: number;
  durationChoices: number[] | null;
  busy: boolean;
  onApply: (patch: BatchPatch) => void | Promise<boolean>;
  onClear: () => void;
}) {
  const [applying, setApplying] = useState(false);
  const [outcome, setOutcome] = useState<{ key: string; ok: boolean } | null>(null);
  const [framing, setFraming] = useState(KEEP);
  const [duration, setDuration] = useState(KEEP);
  const [camera, setCamera] = useState(KEEP);
  const [mood, setMood] = useState(KEEP);
  const [lighting, setLighting] = useState(KEEP);
  const [cut, setCut] = useState(KEEP);
  const patch: BatchPatch = {
    ...(framing ? { framing } : {}),
    ...(duration ? { durationSec: Number(duration) } : {}),
    ...(camera ? { cameraPresetId: camera === "none" ? null : camera } : {}),
    ...(mood ? { mood } : {}),
    ...(lighting ? { lighting } : {}),
    ...(cut === "hard" || cut === "continue" ? { cut } : {}),
  };
  const nothing = Object.keys(patch).length === 0;
  // The line belongs to what was applied: choosing anything else, or another selection, clears it.
  const key = JSON.stringify([count, patch]);
  const said = outcome?.key === key ? outcome : null;
  async function apply() {
    if (applying) return;
    setApplying(true); setOutcome(null);
    try { setOutcome({ key, ok: (await onApply(patch)) !== false }); }
    catch { setOutcome({ key, ok: false }); }
    finally { setApplying(false); }
  }
  const durations = durationChoices?.length ? durationChoices : [2, 3, 4, 5, 6, 8, 10];
  return (
    <section className="batch-panel" aria-label="Selected shots" data-batch-panel="">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="label">{count} shots selected</h2>
        <button type="button" className="btn-quiet btn-quiet-danger" onClick={onClear}>Clear selection</button>
      </header>
      <p className="text-sm text-muted">These settings apply to every selected shot. Nothing is generated.</p>
      <div className="batch-grid">
        <div><FieldLabel htmlFor="batch-type">Shot type</FieldLabel><Select id="batch-type" ariaLabel="Batch shot type" value={framing} options={withKeep(FRAMING_OPTIONS)} onChange={setFraming} /></div>
        <div><FieldLabel htmlFor="batch-seconds">Seconds</FieldLabel><Select id="batch-seconds" ariaLabel="Batch seconds" value={duration} options={[{ value: KEEP, label: "Leave as is" }, ...durations.map(d => ({ value: String(d), label: `${d} seconds` }))]} onChange={setDuration} /></div>
        <div><FieldLabel htmlFor="batch-camera">Camera</FieldLabel><Select id="batch-camera" ariaLabel="Batch camera" value={camera} options={[{ value: KEEP, label: "Leave as is" }, { value: "none", label: "None" }, ...CAMERA_PRESETS.map(r => ({ value: r.id, label: r.label }))]} onChange={setCamera} /></div>
        <div><FieldLabel htmlFor="batch-mood">Mood</FieldLabel><Select id="batch-mood" ariaLabel="Batch mood" value={mood} options={withKeep(MOOD_OPTIONS)} onChange={setMood} /></div>
        <div><FieldLabel htmlFor="batch-light">Lighting</FieldLabel><Select id="batch-light" ariaLabel="Batch lighting" value={lighting} options={withKeep(LIGHTING_OPTIONS)} onChange={setLighting} /></div>
        <div><FieldLabel htmlFor="batch-cut">Join</FieldLabel><Select id="batch-cut" ariaLabel="Batch join" value={cut} options={[{ value: KEEP, label: "Leave as is" }, { value: "hard", label: "Hard cut" }, { value: "continue", label: "Continue from the shot before" }]} onChange={setCut} /></div>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn-outline cut-sm label min-h-11 px-4 text-xs" disabled={busy || nothing || applying} aria-busy={applying || undefined} onClick={() => void apply()}>{applying ? "Applying…" : `Apply to ${count} shots`}</button>
        {said ? <p role="status" className="text-xs">{said.ok ? `Applied to ${count} shots.` : "Not saved. Try again."}</p> : null}
      </div>
    </section>
  );
}
