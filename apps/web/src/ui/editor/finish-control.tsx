"use client";
import { FINISH_STEP_KEYS, FINISH_STEP_LABELS, resolveFinish, type FinishOptions } from "@riff/core";
import { Select } from "@/ui/select";

export type FinishAvailable = Record<(typeof FINISH_STEP_KEYS)[number], boolean>;

/**
 * Finishing runs once, at export, on the joined edit. Off keeps the export exactly as it was.
 * Steps whose ffmpeg filter is missing are shown off with the reason; with none available the control is not shown.
 */
export function FinishControl({ value, available, onChange, disabled = false }: { value: FinishOptions | undefined; available: FinishAvailable | undefined; onChange: (next: FinishOptions | undefined) => void; disabled?: boolean }) {
  if (!available || !FINISH_STEP_KEYS.some(key => available[key])) return null;
  const steps = resolveFinish(value);
  const mode = value?.mode ?? "off";
  // Steps turned on by hand under Off are a custom set; the select says so instead of reading Off.
  const custom = mode === "off" && Object.values(steps).some(Boolean);
  const setStep = (key: (typeof FINISH_STEP_KEYS)[number], on: boolean) => onChange({ mode, steps: { ...value?.steps, [key]: on } });
  return <div className="grid gap-4" data-finish-control="">
    <label htmlFor="finish-mode" className="label text-muted">Finish</label>
    <div className="min-w-32">
      <Select id="finish-mode" value={custom ? "custom" : mode} options={[{ value: "off", label: "Off" }, { value: "natural", label: "Natural" }, ...(custom ? [{ value: "custom", label: "Custom" }] : [])]} disabled={disabled} onChange={next => { if (next !== "custom") onChange({ mode: next === "natural" ? "natural" : "off" }); }} />
    </div>
    <details className="editor-finish-advanced">
      <summary className="label cursor-pointer text-muted">Advanced</summary>
      <ul className="mt-2 grid gap-1" aria-label="Finish steps">
        {FINISH_STEP_KEYS.map(key => (
          <li key={key}>
            <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
              <input type="checkbox" className="h-5 w-5 accent-[var(--hot)]" checked={available[key] && steps[key]} disabled={disabled || !available[key]} onChange={event => setStep(key, event.target.checked)} />
              <span>{FINISH_STEP_LABELS[key]}{available[key] ? "" : " (not available here)"}</span>
            </label>
          </li>
        ))}
      </ul>
    </details>
  </div>;
}
