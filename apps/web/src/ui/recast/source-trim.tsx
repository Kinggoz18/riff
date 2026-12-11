"use client";

import { useEffect, useRef, useState } from "react";
import { recastLengthLimits, type RecastLengthLimits } from "@riff/core";
import { ControlledVideo } from "@/ui/player-controls";

type Source = { assetId: string; name: string; durationSec: number; hasAudio?: boolean };

/**
 * Cut [inSec, outSec) of an owned clip into a new clip through the trim job, and wait for it. The new clip is saved to
 * Assets; the original stays. Nothing is spent.
 */
export async function cutSourceRange(opts: { assetId: string; name: string; inSec: number; outSec: number; signal: AbortSignal }): Promise<{ assetId: string } | { error: string }> {
  const res = await fetch("/api/recast/source/trim", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ assetId: opts.assetId, name: opts.name, trimInMs: Math.round(opts.inSec * 1000), trimOutMs: Math.round(opts.outSec * 1000) }),
    signal: opts.signal,
  });
  const job = (await res.json().catch(() => ({}))) as { id?: string; message?: string; hint?: string };
  if (!res.ok || !job.id) return { error: `${job.message ?? "The clip could not be cut."} ${job.hint ?? ""}`.trim() };
  for (let i = 0; i < 600 && !opts.signal.aborted; i++) {
    const got = await fetch(`/api/jobs/${job.id}`, { cache: "no-store", signal: opts.signal });
    const row = (await got.json().catch(() => ({}))) as { status?: string; result?: { assetId?: string } | null; error?: { message?: string; hint?: string } | null };
    if (row.status === "succeeded" && row.result?.assetId) return { assetId: row.result.assetId };
    if (row.status === "failed" || row.status === "cancelled") return { error: `${row.error?.message ?? "The clip could not be cut."} ${row.error?.hint ?? ""}`.trim() };
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  return { error: "The clip could not be cut. Try again." };
}
const round = (value: number) => Math.round(value * 10) / 10;
const tc = (sec: number) => `${String(Math.floor(sec / 60)).padStart(2, "0")}:${(sec % 60).toFixed(1).padStart(4, "0")}`;

/**
 * The source clip with In and Out. Using a range cuts a new clip through the trim job and makes it the source;
 * the original stays in Assets. Nothing is spent.
 */
export function SourceTrim({ source, disabled, onTrimmed, lengths = recastLengthLimits(null, null) }: { source: Source; disabled: boolean; onTrimmed: (next: Source) => void; /** The lengths the Recast model takes. */ lengths?: RecastLengthLimits }) {
  const MIN_SEC = lengths.minSec;
  const MAX_SEC = lengths.maxSec;
  const total = round(source.durationSec || 0);
  const [inSec, setIn] = useState(0);
  const [outSec, setOut] = useState(Math.min(total, MAX_SEC));
  const [state, setState] = useState<{ kind: "idle" } | { kind: "cutting" } | { kind: "error"; message: string }>({ kind: "idle" });
  const video = useRef<HTMLVideoElement>(null);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => { setIn(0); setOut(Math.min(total, MAX_SEC)); setState({ kind: "idle" }); }, [source.assetId, total, MAX_SEC]);
  useEffect(() => () => abort.current?.abort(), []);

  const length = round(outSec - inSec);
  const whole = inSec <= 0.05 && outSec >= total - 0.05;
  const issue = outSec <= inSec ? "Set In before Out." : length < MIN_SEC ? `Keep at least ${MIN_SEC} seconds.` : length > MAX_SEC ? `Keep ${MAX_SEC} seconds or less.` : null;

  function seek(sec: number) {
    if (video.current) video.current.currentTime = sec;
  }
  function setInAt(value: number) {
    const next = Math.max(0, Math.min(round(value), total));
    setIn(next);
    seek(next);
  }
  function setOutAt(value: number) {
    const next = Math.max(0, Math.min(round(value), total));
    setOut(next);
    seek(next);
  }

  async function cut() {
    if (issue || whole || state.kind === "cutting") return;
    const request = new AbortController();
    abort.current = request;
    setState({ kind: "cutting" });
    const name = `${source.name} ${inSec.toFixed(1)}–${outSec.toFixed(1)} s`;
    try {
      const cut = await cutSourceRange({ assetId: source.assetId, name, inSec, outSec, signal: request.signal });
      if ("error" in cut) { setState({ kind: "error", message: cut.error }); return; }
      setState({ kind: "idle" });
      onTrimmed({ assetId: cut.assetId, name, durationSec: length, hasAudio: source.hasAudio });
    } catch {
      if (!request.signal.aborted) setState({ kind: "error", message: "The clip could not be cut. Check your connection and try again." });
    } finally {
      if (abort.current === request) abort.current = null;
    }
  }

  const busy = disabled || state.kind === "cutting";
  const left = total > 0 ? (inSec / total) * 100 : 0;
  const right = total > 0 ? 100 - (outSec / total) * 100 : 0;
  return (
    <div className="recast-trim">
      <ControlledVideo videoRef={video} label="Reference video" src={`/api/media/${source.assetId}`} poster={`/api/media/${source.assetId}?poster=1`} className="recast-reference cut-sm" />
      <div className="recast-trim-track" aria-hidden="true">
        <span className="recast-trim-keep" style={{ left: `${left}%`, right: `${right}%` }} />
      </div>
      <div className="recast-trim-sliders">
        <input type="range" aria-label="In" min={0} max={total} step={0.1} value={inSec} disabled={busy} onChange={event => setInAt(Number(event.target.value))} />
        <input type="range" aria-label="Out" min={0} max={total} step={0.1} value={outSec} disabled={busy} onChange={event => setOutAt(Number(event.target.value))} />
      </div>
      <div className="recast-trim-row">
        <span className="label text-xs text-muted">Trim</span>
        <label className="sr-only" htmlFor="recast-trim-in">In (seconds)</label>
        <input id="recast-trim-in" className="field cut-sm w-24 font-mono text-xs" type="number" min={0} max={total} step={0.1} value={inSec} disabled={busy} onChange={event => setInAt(Number(event.target.value) || 0)} />
        <span className="text-muted" aria-hidden="true">–</span>
        <label className="sr-only" htmlFor="recast-trim-out">Out (seconds)</label>
        <input id="recast-trim-out" className="field cut-sm w-24 font-mono text-xs" type="number" min={0} max={total} step={0.1} value={outSec} disabled={busy} onChange={event => setOutAt(Number(event.target.value) || 0)} />
        <span className="ml-auto font-mono text-xs text-[color:var(--steel-text)]" title={`Recast takes ${MIN_SEC} to ${MAX_SEC} seconds`}>{tc(length)} · {MIN_SEC}–{MAX_SEC} s</span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn-outline cut label inline-flex min-h-11 items-center px-4 text-xs" disabled={busy || Boolean(issue) || whole} onClick={() => void cut()}>
          {state.kind === "cutting" ? "Cutting…" : "Use this range"}
        </button>
        <p className="text-xs text-muted" role="status">
          {state.kind === "error" ? state.message : issue ?? (whole ? "Using the whole clip." : "Makes a new clip from this range. The original stays in Assets.")}
        </p>
      </div>
    </div>
  );
}
