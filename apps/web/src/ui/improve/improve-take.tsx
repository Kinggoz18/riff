"use client";

import { aspectValue, type StudioOutputCapabilities } from "@riff/core";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Sheet } from "@/ui/dialog";
import { FieldLabel } from "@/ui/fields";
import { PriceLine } from "@/ui/price-line";
import { useEstimate } from "@/ui/use-estimate";
import { SizeSelect, fittedSize } from "@/ui/size-select";
import { useFreeAtSize } from "@/ui/model-access";
import { AreaBox, AreaControls, useMarkedArea } from "./marked-area";

/** The take being improved: a finished picture or clip. A shot picture with no job behind it is named by its shot. */
export type ImproveTarget = {
  media: "image" | "video";
  assetId: string;
  jobId?: string;
  shotId?: string;
  aspectRatio?: string | null;
  durationSec?: number | null;
  name: string;
  /** A shot picture whose clip is already made from it: the person is told the clip stays as it is. */
  clipMade?: boolean;
};

/** What the Video edit model takes, read from its live schema: a real mask or only words, the words, and the clip length. */
type Options = { mask: boolean; promptMax: number | null; clipMinSec: number | null; clipMaxSec: number | null };

const CHANGE_MAX = 600;
const sec = (n: number) => Math.round(n * 10) / 10;

/**
 * Improve one finished picture or clip. Two ways, the same everywhere: describe a change, or mark an area (and, for a clip,
 * a span of seconds). Only the take itself goes in; the people, product and place it shows are kept by name. It asks first
 * with its price, then the result comes back as a new take.
 */
type ClipFix = "look" | "motion" | "cut" | "hold";
/** What can be wrong with a clip, and what each choice does about it, in the person's words. The free ones come first. */
export const CLIP_FIXES: ReadonlyArray<{ kind: ClipFix; label: string; says: string }> = [
  { kind: "cut", label: "End it sooner (free)", says: "Cuts the clip off at a moment you choose. Use it when only the ending is wrong." },
  { kind: "hold", label: "Hold a frame (free)", says: "Freezes the picture at a moment you choose, to the end of the clip. The length and the sound stay." },
  { kind: "look", label: "How it looks", says: "Changes how something looks and keeps how everything moves: clothes, an object, a colour, something to take out." },
  { kind: "motion", label: "How it moves or ends", says: "Makes the seconds you mark again, starting on the clip's own frame. Use it when someone moves wrong or the ending is wrong." },
];

export function ImproveTake({ target, groupId, onClose, onStarted }: {
  target: ImproveTarget;
  groupId: string;
  onClose: () => void;
  onStarted: (jobId: string) => void;
}) {
  const clip = target.media === "video";
  // The clip's real length, once it loads; the take's planned length until then.
  const [length, setLength] = useState(clip ? Math.max(0.5, target.durationSec ?? 4) : 0);
  const [mode, setMode] = useState<"describe" | "mark">("describe");
  const [change, setChange] = useState("");
  const [from, setFrom] = useState(0);
  const [to, setTo] = useState(length);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const video = useRef<HTMLVideoElement | null>(null);
  // A clip only: what is wrong with it. How it looks is an edit of the clip; how it moves is those seconds made again; a cut or a hold is free.
  const [kind, setKind] = useState<ClipFix>("look");
  const free = clip && (kind === "cut" || kind === "hold");
  const motion = clip && kind === "motion";
  const marking = mode === "mark" && !free && !motion;
  const { box, setBox, stage, handlers, nudge } = useMarkedArea(marking);
  const timed = clip && (marking || motion || free);
  const [options, setOptions] = useState<Options | null>(null);
  useEffect(() => {
    if (!clip) return;
    let live = true;
    fetch("/api/editor/improve-options").then(r => (r.ok ? r.json() : null)).then((o: Options | null) => { if (live && o && typeof o.mask === "boolean") setOptions(o); }).catch(() => undefined);
    return () => { live = false; };
  }, [clip]);
  const changeMax = options?.promptMax ? Math.min(CHANGE_MAX, options.promptMax) : CHANGE_MAX;
  const spanSec = clip && (marking || motion) ? Math.max(0.5, to - from) : length;
  // A picture: the sizes the picture edit model lists, the default chosen first. A clip keeps its own size.
  const [sizes, setSizes] = useState<{ values: string[]; fallback: string; pick: string; labels?: Record<string, string> } | null>(null);
  const [size, setSize] = useState<string | null>(null);
  useEffect(() => {
    if (clip) return;
    let live = true;
    fetch("/api/generate/caps").then(r => (r.ok ? r.json() : null)).then((got: { outputs?: StudioOutputCapabilities } | null) => {
      const caps = got?.outputs?.imageEdit;
      if (live && caps?.status === "ready") setSizes({ values: caps.resolutions, fallback: caps.defaultResolution, pick: `${caps.model.provider}:${caps.model.id}`, ...(caps.sizeLabels ? { labels: caps.sizeLabels } : {}) });
    }).catch(() => undefined);
    return () => { live = false; };
  }, [clip]);
  const resolution = sizes ? fittedSize(sizes.values, size ?? undefined, sizes.fallback) : undefined;
  const sized = resolution && resolution !== "model default" ? { resolution } : {};
  // Free pictures are made at the model's default size or smaller; a larger one is paid from credit.
  const freeSize = useFreeAtSize(clip ? null : sizes?.pick, sizes?.values ?? [], resolution);
  const estimate = useEstimate(!clip ? { kind: "image-edit", count: 1, ...sized }
    : { kind: "edit", op: "fix", ...(motion ? { jobId: target.jobId, remake: to < length - 0.05 ? "inside" : "to-end", durationSec: sec(spanSec) } : { durationSec: Math.max(1, Math.round(spanSec)) }) });
  // The model that made this clip may have no way to start on a frame, or to arrive on one: said here, before anything starts.
  const cannotRemake = motion ? estimate?.reviewError ?? null : null;
  // The picture's own shape once it loads (a take may differ from the project's), so a marked area lands where it was drawn.
  const [aspect, setAspect] = useState(aspectValue(target.aspectRatio ?? "16:9") ?? 16 / 9);
  const shape = (w: number, h: number) => { if (w > 0 && h > 0) setAspect(w / h); };
  const spanOk = !clip || free || !(marking || motion) || to - from >= 0.5;
  // Seconds made again start on a frame of the clip, so they cannot start at its very first frame: that is a Reshoot.
  const motionProblem = motion && from < 0.1 ? "Start after the first moment of the clip. To make the whole clip again, use Reshoot." : null;
  const freeProblem = free && (from < 0.2 || from > length - 0.1) ? "Choose a moment inside the clip." : null;
  // The length that goes to the model, against the length it takes (when it lists one).
  const sentSec = clip ? (marking ? to - from : length) : 0;
  const lengthProblem = !clip || !options || free || motion ? null
    : options.clipMaxSec !== null && sentSec > options.clipMaxSec + 0.05 ? `This model takes up to ${sec(options.clipMaxSec)} s of clip.${marking ? " Choose a shorter span." : " Mark a span of that length."}`
    : options.clipMinSec !== null && sentSec < options.clipMinSec - 0.05 ? `This model needs at least ${sec(options.clipMinSec)} s of clip.${marking ? " Choose a longer span." : ""}`
    : null;
  const ready = free ? !freeProblem && !sending : !freeSize.needsCredit && change.trim().length > 0 && change.length <= changeMax && (!marking || box !== null) && spanOk && !lengthProblem && !motionProblem && !cannotRemake && !sending;

  useEffect(() => { setTo(length); }, [length]);

  async function start() {
    setSending(true); setError(null);
    try {
      const body = {
        ...(target.jobId ? { jobId: target.jobId } : { assetId: target.assetId, shotId: target.shotId }),
        change: free ? "" : change.trim(), groupId,
        ...(clip && kind !== "look" ? { kind } : {}),
        ...(marking && box ? { region: box } : {}),
        ...(free ? { startSec: sec(from) } : clip && (marking || motion) ? { startSec: sec(from), endSec: sec(to) } : {}),
        ...(clip ? {} : sized),
      };
      const res = await fetch("/api/improve-take", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = (await res.json().catch(() => ({}))) as { id?: string; message?: string; hint?: string };
      if (!res.ok || !data.id) { setError([data.message ?? "The improvement did not start.", data.hint].filter(Boolean).join(" ")); return; }
      onStarted(data.id);
      onClose();
    } catch {
      setError("The improvement did not start. Check your connection and try again.");
    } finally {
      setSending(false);
    }
  }

  const title = clip ? "Improve this clip" : "Improve this picture";
  return (
    <Sheet title={title} size="lg" className="improve-dialog" onClose={onClose} footer={<>
      <button type="button" className="btn-quiet" data-dialog-initial="" onClick={onClose}>Cancel</button>
      <button type="button" className="btn-primary cut-sm btn-sized" disabled={!ready} onClick={() => void start()}>{sending ? "Starting…" : "Let it rip"}</button>
    </>}>
      <div className="grid gap-3" data-improve-take="">
        {clip ? <>
          <div className="kit-view-switch" role="group" aria-label="What is wrong with the clip" data-improve-kind="">
            {CLIP_FIXES.map(row => <button key={row.kind} type="button" aria-pressed={kind === row.kind} className={kind === row.kind ? "camera-chip camera-chip-on" : "camera-chip"} onClick={() => { setKind(row.kind); setError(null); }}>{row.label}</button>)}
          </div>
          <p className="text-sm text-muted" data-improve-kind-says="">{CLIP_FIXES.find(row => row.kind === kind)!.says}</p>
        </> : null}
        {free || motion ? null : <div className="kit-view-switch" role="group" aria-label="How to improve">
          {(["describe", "mark"] as const).map(m => <button key={m} type="button" aria-pressed={mode === m} className={mode === m ? "camera-chip camera-chip-on" : "camera-chip"} onClick={() => { setMode(m); setError(null); }}>{m === "describe" ? "Describe a change" : "Mark an area"}</button>)}
        </div>}
        {target.clipMade ? <p className="text-sm" role="note" data-improve-clip-made="">This shot's clip was made from the current picture and stays as it is. Making the clip again will start from the new picture, so it will look different.</p> : null}
        {free || motion ? null : <p className="text-sm text-muted">{marking ? (clip ? "Drag over the part to change, then choose when. Outside the area and those seconds the clip is put back exactly as it was." : "Drag over the part to change.") : "Say what to change. Everything else stays as it is."}</p>}
        <div ref={stage} className={marking ? "improve-stage improve-stage-marking" : "improve-stage"} style={{ "--improve-aspect": String(aspect) } as CSSProperties}
          {...handlers}>
          {clip
            ? <video ref={video} src={`/api/media/${target.assetId}`} controls={!marking} playsInline preload="metadata" muted={marking} aria-label={target.name} onLoadedMetadata={e => { const v = e.currentTarget; shape(v.videoWidth, v.videoHeight); const d = v.duration; if (Number.isFinite(d) && d > 0) { setLength(sec(d)); setFrom(cur => Math.min(cur, sec(d))); } }} />
            : <img src={`/api/media/${target.assetId}`} alt={target.name} draggable={false} onLoad={e => shape(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight)} />}
          {marking && box ? <AreaBox box={box} /> : null}
        </div>
        {marking ? <AreaControls box={box} onClear={() => setBox(null)} onNudge={nudge} /> : null}
        {timed ? <>
          {clip ? <div className="improve-span">
            <label className="grid gap-1 text-sm" htmlFor="improve-scrub">Frame · {sec(video.current?.currentTime ?? 0)} s
              <input id="improve-scrub" type="range" min={0} max={length} step={0.1} defaultValue={0} onChange={e => { if (video.current) video.current.currentTime = Number(e.target.value); }} />
            </label>
            <div className="batch-grid">
              <div><FieldLabel htmlFor="improve-from">{free ? "At (seconds)" : "From (seconds)"}</FieldLabel>
                <input id="improve-from" className="field w-full" type="number" min={0} max={length} step={0.1} value={sec(from)} onChange={e => setFrom(Math.min(Math.max(0, Number(e.target.value) || 0), length))} />
                <button type="button" className="btn-quiet min-h-11" onClick={() => setFrom(sec(video.current?.currentTime ?? 0))}>{free ? "Use this frame" : "Start at this frame"}</button></div>
              {free ? null : <div><FieldLabel htmlFor="improve-to">To (seconds)</FieldLabel>
                <input id="improve-to" className="field w-full" type="number" min={0} max={length} step={0.1} value={sec(to)} onChange={e => setTo(Math.min(Math.max(0, Number(e.target.value) || 0), length))} />
                <button type="button" className="btn-quiet min-h-11" onClick={() => setTo(sec(video.current?.currentTime ?? length))}>End at this frame</button></div>}
            </div>
            <p className="text-sm" role="status" data-improve-span-says="">{free ? (freeProblem ?? (kind === "cut" ? `The clip ends at ${sec(from)} s. It becomes ${sec(from)} s long.` : `The picture holds still from ${sec(from)} s to the end. The clip keeps its length and its sound.`))
              : motion ? (motionProblem ?? cannotRemake ?? (spanOk ? `Makes ${sec(from)}–${sec(to)} s again, starting on the clip's own frame at ${sec(from)} s${to < length - 0.05 ? ` and arriving on its frame at ${sec(to)} s` : ""}. The rest of the clip stays as it is. A line spoken in those seconds keeps its sound, but the mouth may not match.` : "Choose at least half a second."))
              : spanOk ? (from <= 0.05 && to >= length - 0.05 ? "Changes the whole clip." : `Changes ${sec(from)}–${sec(to)} s. The rest of the clip stays as it is.`) : "Choose at least half a second."}</p>
          </div> : null}
        </> : null}
        {free ? null : <div>
          <FieldLabel htmlFor="improve-change">{motion ? "What should happen in those seconds" : "What should change"}</FieldLabel>
          <textarea id="improve-change" className="field-area min-h-20 w-full text-sm" maxLength={changeMax} value={change} placeholder={motion ? "For example: she slows and rests her arms on the pool edge" : clip ? "For example: her jacket is red" : "For example: turn the phone screen on"} onChange={e => setChange(e.target.value)} />
          <p className="text-xs text-muted">{change.length}/{changeMax}</p>
        </div>}
        <p className="text-sm text-muted">{free ? "Made on this computer. No model, no charge. It comes back as a new take of this shot." : motion ? "Made on the model this take was made on, so it looks the same. It comes back as a new take of this shot." : `Only this take is sent. The people, product and place it shows are kept by name. ${clip ? "It comes back as a new take of this shot, at the clip's own size and length." : "It comes back as a new picture take, in the same shape."}`}</p>
        {!clip && sizes && resolution ? <SizeSelect id="improve-size" label="Size" sizes={sizes.values} value={resolution} onChange={setSize} disabled={sending} free={freeSize.upTo ? { upTo: freeSize.upTo, locked: freeSize.locked } : null} labels={sizes.labels} /> : null}
        {lengthProblem ? <p className="text-sm" role="alert">{lengthProblem}</p> : null}
        {free ? <p className="price-line font-mono text-xs text-muted" data-price-line="">Free</p> : cannotRemake ? null : freeSize.needsCredit ? <p className="price-line font-mono text-xs text-muted" data-price-line="" data-needs-credit="">Larger sizes need credit · <a className="underline underline-offset-2 hover:text-[color:var(--text)]" href="/settings/plan">Add credit</a></p> : <PriceLine estimate={estimate} freeLeft={freeSize.freeLeft} />}
        {error ? <p className="text-sm" role="alert">{error}</p> : null}
      </div>
    </Sheet>
  );
}
