"use client";

import { sentDiff } from "@riff/core";
import { useEffect, useRef, useState } from "react";
import { PriceLine } from "@/ui/price-line";
import { Sheet } from "@/ui/dialog";
import { useEstimate } from "@/ui/use-estimate";

export type HarnessState = { sendAsWritten: boolean; photoreal: boolean; shotType: string; /** Tie this take to the open project: its place, pinned cast and rules, for what the prompt leaves open. Off unless chosen. */ useProject?: boolean };
export const HARNESS_DEFAULT: HarnessState = { sendAsWritten: false, photoreal: false, shotType: "" };

type ImproveState = { phase: "idle" } | { phase: "confirm" } | { phase: "working"; id: string } | { phase: "done"; prompt: string; changed: boolean; line: string | null } | { phase: "error"; message: string };

/**
 * The words under the prompt: what Riff adds in one quiet line, a link to what is sent, the shot options, and Improve.
 * Improve costs one text call, so it asks first with its price, then waits for Accept before it changes anything.
 */
export function ImproveButton({ prompt, model, onAccept, groupId, disabled, media = "video", shotId, projectId }: {
  prompt: string; model: string | null; onAccept: (prompt: string) => void; groupId: string; disabled: boolean;
  /** A picture prompt or a clip prompt: Improve writes each its own way. */
  media?: "video" | "image";
  /** A Planner shot: Improve knows its people, product and place, and keeps its labelled lines. */
  shotId?: string;
  /** The project whose cast and place Improve keeps, for a Create prompt. */
  projectId?: string | null;
}) {
  const [improve, setImprove] = useState<ImproveState>({ phase: "idle" });
  const estimate = useEstimate(improve.phase === "confirm" ? { kind: "plan", count: 1 } : null);

  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (improve.phase !== "working") return;
    const id = improve.id;
    let stopped = false;
    let tries = 0;
    const poll = async () => {
      if (stopped) return;
      tries += 1;
      try {
        const res = await fetch(`/api/jobs/${encodeURIComponent(id)}`, { cache: "no-store" });
        const job = (await res.json()) as { status?: string; error?: { message?: string; hint?: string }; result?: { improve?: { prompt: string; changed: boolean; line: string | null } } };
        if (job.status === "succeeded" && job.result?.improve) { setImprove({ phase: "done", ...job.result.improve }); return; }
        if (job.status === "failed" || job.status === "cancelled") { const why = [job.error?.message, job.error?.hint].filter(Boolean).join(" "); setImprove({ phase: "error", message: `Improve didn't finish. Your prompt is unchanged.${why ? ` ${why}` : ""}` }); return; }
      } catch { /* try again */ }
      if (tries > 120) { setImprove({ phase: "error", message: "Improve didn't finish. Your prompt is unchanged." }); return; }
      timer.current = setTimeout(() => { void poll(); }, 1000);
    };
    timer.current = setTimeout(() => { void poll(); }, 600);
    return () => { stopped = true; clearTimeout(timer.current); };
  }, [improve]);

  async function start() {
    setImprove({ phase: "working", id: "" });
    try {
      const res = await fetch("/api/improve", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prompt, modelId: model, groupId, media, ...(shotId ? { shotId } : {}), ...(projectId ? { projectId } : {}) }) });
      const body = (await res.json()) as { id?: string; message?: string };
      if (!res.ok || !body.id) { setImprove({ phase: "error", message: body.message ?? "Improve didn't finish. Your prompt is unchanged." }); return; }
      setImprove({ phase: "working", id: body.id });
    } catch {
      setImprove({ phase: "error", message: "Improve didn't finish. Your prompt is unchanged." });
    }
  }

  return (
    <>
      <button type="button" className="create-improve btn-quiet" aria-label="Improve" title="Improve prompt" disabled={disabled || !prompt.trim() || improve.phase === "working"} onClick={() => setImprove({ phase: "confirm" })}>✦ <span>Improve</span></button>
      {improve.phase !== "idle" ? <Sheet title={improve.phase === "done" ? "Improved prompt" : "Improve prompt"} size="md" onClose={() => { if (improve.phase !== "working") setImprove({ phase: "idle" }); }} footer={
        improve.phase === "confirm" ? <>
          <button type="button" className="btn-quiet" data-dialog-initial="" onClick={() => setImprove({ phase: "idle" })}>Cancel</button>
          <button type="button" className="btn-primary cut-sm btn-sized harness-go" onClick={() => void start()}>Let it rip</button>
        </> : improve.phase === "done" && !improve.line && improve.changed ? <>
          <button type="button" className="btn-quiet" onClick={() => setImprove({ phase: "idle" })}>Keep mine</button>
          <button type="button" className="btn-primary cut-sm btn-sized harness-go" onClick={() => { onAccept(improve.prompt); setImprove({ phase: "idle" }); }}>Accept</button>
        </> : improve.phase === "working" ? null
          : <button type="button" className="btn-quiet" data-dialog-initial="" onClick={() => setImprove({ phase: "idle" })}>Close</button>
      }>
        {improve.phase === "confirm" ? <div className="harness-confirm" role="group" aria-label="Improve">
          <p className="text-sm">Improve rewrites your prompt with one text call, keeping the people, product and place it shows, within this model's length. Nothing changes until you accept.</p>
          <PriceLine estimate={estimate} />
        </div> : null}
        {improve.phase === "working" ? <p className="harness-note" role="status">Improving…</p> : null}
        {improve.phase === "error" ? <p className="harness-note" role="alert">{improve.message}</p> : null}
        {improve.phase === "done" ? <div className="harness-confirm" role="group" aria-label="Improved prompt">
          {improve.line ? <p className="text-sm" role="status">{improve.line}</p>
            : improve.changed ? <p className="harness-diff" data-diff>{sentDiff(prompt, improve.prompt).map((part, i) => <DiffSpan key={i} part={part} />)}</p>
              : <p className="text-sm" role="status">Nothing to add. Your prompt is unchanged.</p>}
        </div> : null}
      </Sheet> : null}
    </>
  );
}

function DiffSpan({ part }: { part: { text: string; kind: "same" | "added" | "removed" } }) {
  if (part.kind === "added") return <ins className="diff-added">{part.text}</ins>;
  if (part.kind === "removed") return <del className="diff-removed">{part.text}</del>;
  return <>{part.text}</>;
}
