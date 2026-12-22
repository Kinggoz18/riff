"use client";
import { outputIssue, type NativeOutput, type OutputCapabilities } from "@riff/core";
import Link from "next/link";
import { FieldLabel } from "./fields";
import { Select } from "./select";
import { SizeSelect } from "./size-select";
import { useModelLock } from "./model-access";
import { PICTURE_SHAPE } from "./picture-shape";
const aspectLabel = (value: string) => ({ [PICTURE_SHAPE]: "Same shape as the picture", "16:9": "Landscape · 16:9", "9:16": "Portrait · 9:16", "1:1": "Square · 1:1", "4:5": "Portrait · 4:5", "4:3": "Landscape · 4:3", "3:4": "Portrait · 3:4", "21:9": "Wide · 21:9" })[value] ?? value;
export function OutputControls({ caps, value, onChange, hasReferences = false, startsFromPicture = false, disabled = false, compact = false, delivery = "ready", free = null, pictureShape = false }: {
 caps: OutputCapabilities; value: NativeOutput; onChange: (value: NativeOutput) => void; hasReferences?: boolean; disabled?: boolean; compact?: boolean;
 /** The clip starts from a picture: a model that takes the picture's shape has no shape to refuse. */
 startsFromPicture?: boolean;
 /** An edit of a picture: the picture's own shape is offered first (`PICTURE_SHAPE`), and is the shape until another is picked. */
 pictureShape?: boolean;
 /** A picture that would use a free generation: the sizes past the free one are marked as needing credit. */
 free?: { upTo: string | null; locked: boolean } | null;
 /** Delivery size is an Editor setting for a clip: offered once there is a clip to deliver, and left out for an image. */
 delivery?: "ready" | "locked" | "none";
}) {
 // While models wait for credit, the one way forward is the Add credit line beside them, so Settings is left out.
 const locked = useModelLock() !== null;
 if (caps.status === "unavailable") return <p role="alert" className="text-sm text-muted">{caps.message}</p>;
 const rule = hasReferences ? caps.referenceSettings : null;
 const listed = caps.aspect.kind === "choices" ? caps.aspect.values.filter(aspect => !rule?.aspectRatio || rule.aspectRatio === aspect) : [];
 const aspects = pictureShape ? [PICTURE_SHAPE, ...listed] : listed;
 // The picture's own shape is always one the model can be sent (the nearest it lists, or its own match), so it is never an issue.
 const issue = outputIssue(caps, value.aspectRatio === PICTURE_SHAPE ? { ...value, aspectRatio: listed[0] ?? "16:9" } : value, hasReferences, startsFromPicture);
 const sizes = caps.resolutions.filter(size => !rule?.excludedResolutions?.includes(size));
 const durations = caps.duration?.kind === "choices" ? caps.duration.values.filter(seconds => !rule?.durationSec || seconds === rule.durationSec) : rule?.durationSec ? [rule.durationSec] : null;
 const choices = (values: string[], selected: string, label: (value: string) => string = value => value) => [...(!values.includes(selected) ? [{ value: selected, label: `Saved ${selected} · unavailable` }] : []), ...values.map(value => ({ value, label: label(value) }))];
 return <div className="grid min-w-0 gap-4" data-output-controls="">
  <div>{!compact ? <><p className="label mb-2 text-xs text-muted">Model</p><p className="break-words font-mono text-xs">{caps.model.id || "Not set"}</p></> : null}{locked ? null : <Link href="/settings/models" className="mt-1 inline-flex min-h-11 items-center text-xs text-muted underline">Change models in Settings</Link>}</div>
  {aspects.length ? <AspectTiles aspects={aspects} value={value.aspectRatio} disabled={disabled} onChange={aspectRatio => onChange({ ...value, aspectRatio })} /> : <p className="text-sm text-muted">Aspect ratio is set by the model or source.</p>}
  <SizeSelect id="native-resolution" label="Native resolution" sizes={sizes} value={value.resolution} onChange={resolution => onChange({ ...value, resolution })} disabled={disabled} free={free} labels={caps.sizeLabels} />
  {durations ? <div><FieldLabel htmlFor="native-duration">Duration</FieldLabel><Select id="native-duration" value={String(value.durationSec)} options={choices(durations.map(String), String(value.durationSec), value => `${value} seconds`)} onChange={duration => onChange({ ...value, durationSec: Number(duration) })} disabled={disabled} /></div> : caps.duration?.kind === "range" ? <div><FieldLabel htmlFor="native-duration">Duration (seconds)</FieldLabel><input id="native-duration" className="field min-h-11 w-full font-mono text-sm" type="number" min={caps.duration.min} max={caps.duration.max} step={caps.duration.step} value={value.durationSec ?? ""} onChange={event => onChange({ ...value, durationSec: Number(event.target.value) })} disabled={disabled} />{!compact ? <p className="mt-2 text-xs text-muted">{caps.duration.min}–{caps.duration.max} seconds · one native request</p> : null}</div> : caps.duration ? <p className="text-sm text-muted">Duration is set by the model.</p> : null}
  {rule?.aspectRatio || rule?.durationSec ? <p className="text-xs text-muted">Attached references use {rule.durationSec ? `${rule.durationSec} seconds` : "the native duration"}{rule.aspectRatio ? ` at ${rule.aspectRatio}` : ""}.</p> : null}
  {delivery === "none" ? null : delivery === "locked" ? <div data-delivery="locked"><button type="button" className="btn-quiet min-h-11" disabled>Delivery size in Editor</button><p className="text-xs text-muted">Make a clip first. Its delivery size is then set in the Editor.</p></div>
   : compact ? <Link href="/editor" className="btn-quiet min-h-11" data-delivery="ready">Delivery size in Editor</Link> : <p className="text-xs text-muted">Need 4:5, square or another delivery shape? Generation stays at the native size. Choose <Link href="/editor" className="underline">Delivery size in Editor</Link> to crop or pad on export.</p>}
 {issue ? <p role="alert" className="text-sm text-muted">{issue.message}</p> : null}
 </div>;
}

const TILE_SHAPE: Record<string, [number, number]> = { [PICTURE_SHAPE]: [18, 14], "16:9": [22, 12.4], "9:16": [12.4, 22], "1:1": [17, 17], "4:5": [15, 18.8], "4:3": [20, 15], "3:4": [15, 20], "21:9": [24, 10.3] };

/** Aspect ratios this model renders natively, as tiles. Only what the model lists is offered. */
function AspectTiles({ aspects, value, disabled, onChange }: { aspects: string[]; value: string; disabled: boolean; onChange: (value: string) => void }) {
  const saved = !aspects.includes(value);
  return <div>
    <p className="label mb-2 text-xs text-muted" id="native-aspect-label">Native aspect ratio</p>
    <div className="aspect-tiles" role="radiogroup" aria-labelledby="native-aspect-label">
      {aspects.map(aspect => {
        const [w, h] = TILE_SHAPE[aspect] ?? [18, 14];
        const on = aspect === value;
        return <button key={aspect} type="button" role="radio" aria-checked={on} aria-label={aspectLabel(aspect)} disabled={disabled} className={on ? "aspect-tile aspect-tile-on cut-sm" : "aspect-tile cut-sm"} onClick={() => onChange(aspect)}>
          <span className={aspect === PICTURE_SHAPE ? "aspect-tile-shape aspect-tile-shape-own" : "aspect-tile-shape"} style={{ width: w, height: h }} aria-hidden="true" />
          <span className={aspect === PICTURE_SHAPE ? "text-[11px]" : "font-mono text-[11px]"}>{aspect === PICTURE_SHAPE ? "Picture" : aspect}</span>
        </button>;
      })}
    </div>
    {saved ? <p className="mt-2 text-xs text-muted" role="status">Saved {value} is not offered by this model. Pick one above.</p> : null}
  </div>;
}
