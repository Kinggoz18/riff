"use client";

import { sentDiff } from "@riff/core";
import { useEffect, useRef, useState } from "react";
import { Sheet } from "@/ui/dialog";
import { PriceLine } from "@/ui/price-line";
import { useEstimate } from "@/ui/use-estimate";

type TailorState = { phase: "idle" } | { phase: "confirm" } | { phase: "working"; id: string } | { phase: "done"; prompt: string; changed: boolean; line: string | null; room: number | null } | { phase: "error"; message: string };
const FAILED = "Tailor didn't finish. Your direction is unchanged.";

/**
 * Shown when a Recast direction is longer than the room Riff's lines leave. One text call takes out what Riff already
 * tells the model and keeps the person's goal and their own rules, within the room. It asks first with its price, then
 * shows what it took out; nothing changes until the person accepts it.
 */
export function TailorButton({ prompt, room, body, onAccept, disabled }: { prompt: string; /** The exact room when the clip has been looked at; null before, and Tailor works it out itself. */ room: number | null; body: Record<string, unknown>; onAccept: (prompt: string) => void; disabled?: boolean }) {
  const [state, setState] = useState<TailorState>({ phase: "idle" });
  const estimate = useEstimate(state.phase === "confirm" ? { kind: "plan", count: 1 } : null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (state.phase !== "working" || !state.id) return;
    const id = state.id;
    let stopped = false, tries = 0;
    const poll = async () => {
      if (stopped) return;
      tries += 1;
      try {
        const res = await fetch(`/api/jobs/${encodeURIComponent(id)}`, { cache: "no-store" });
        const job = (await res.json()) as { status?: string; payload?: { tailor?: { maxChars?: number } }; error?: { message?: string; hint?: string }; result?: { tailor?: { prompt: string; changed: boolean; line: string | null } } };
        if (job.status === "succeeded" && job.result?.tailor) { setState({ phase: "done", ...job.result.tailor, room: typeof job.payload?.tailor?.maxChars === "number" ? job.payload.tailor.maxChars : null }); return; }
        if (job.status === "failed" || job.status === "cancelled") { const why = [job.error?.message, job.error?.hint].filter(Boolean).join(" "); setState({ phase: "error", message: `${FAILED}${why ? ` ${why}` : ""}` }); return; }
      } catch { /* try again */ }
      if (tries > 120) { setState({ phase: "error", message: FAILED }); return; }
      timer.current = setTimeout(() => { void poll(); }, 1000);
    };
    timer.current = setTimeout(() => { void poll(); }, 600);
    return () => { stopped = true; clearTimeout(timer.current); };
  }, [state]);

  async function start() {
    setState({ phase: "working", id: "" });
    try {
      const res = await fetch("/api/recast/tailor", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, prompt }) });
      const data = (await res.json()) as { id?: string; message?: string; hint?: string };
      if (!res.ok || !data.id) { setState({ phase: "error", message: [data.message ?? FAILED, data.hint].filter(Boolean).join(" ") }); return; }
      setState({ phase: "working", id: data.id });
    } catch { setState({ phase: "error", message: FAILED }); }
  }

  const close = () => { if (state.phase !== "working") setState({ phase: "idle" }); };
  return (
    <>
      <button type="button" className="text-link" data-recast-tailor="" disabled={disabled || state.phase === "working"} onClick={() => setState({ phase: "confirm" })}>Tailor it to fit</button>
      {state.phase !== "idle" ? <Sheet title={state.phase === "done" ? "Tailored direction" : "Tailor your direction"} size="md" onClose={close} footer={
        state.phase === "confirm" ? <>
          <button type="button" className="btn-quiet" data-dialog-initial="" onClick={close}>Cancel</button>
          <button type="button" className="btn-primary cut-sm btn-sized" onClick={() => void start()}>Tailor it</button>
        </> : state.phase === "done" && state.changed && !state.line ? <>
          <button type="button" className="btn-quiet" onClick={close}>Keep mine</button>
          <button type="button" className="btn-primary cut-sm btn-sized" onClick={() => { onAccept(state.prompt); setState({ phase: "idle" }); }}>Use this</button>
        </> : state.phase === "working" ? null : <button type="button" className="btn-quiet" data-dialog-initial="" onClick={close}>Close</button>
      }>
        {state.phase === "confirm" ? <div className="harness-confirm" role="group" aria-label="Tailor">
          <p className="text-sm">Riff takes out what it already tells the model and keeps your goal and your own rules, {room === null ? "to fit the room this clip leaves" : `in ${room} characters or fewer`}. Nothing changes until you choose.</p>
          <PriceLine estimate={estimate} />
        </div> : null}
        {state.phase === "working" ? <p className="harness-note" role="status">Tailoring…</p> : null}
        {state.phase === "error" ? <p className="harness-note" role="alert">{state.message}</p> : null}
        {state.phase === "done" ? <div className="harness-confirm" role="group" aria-label="Tailored direction">
          {state.line || !state.changed ? <p className="text-sm" role="status">{state.line ?? "Nothing to take out. Your direction is unchanged."}</p> : <>
            <p className="text-sm text-muted">{prompt.length} to {state.prompt.length} characters{state.room !== null ? `, within the ${state.room} this clip leaves` : ""}. Struck out is what was taken out.</p>
            <p className="harness-diff" data-diff>{sentDiff(prompt, state.prompt).map((part, i) => part.kind === "added" ? <ins key={i} className="diff-added">{part.text}</ins> : part.kind === "removed" ? <del key={i} className="diff-removed">{part.text}</del> : <span key={i}>{part.text}</span>)}</p>
          </>}
        </div> : null}
      </Sheet> : null}
    </>
  );
}
