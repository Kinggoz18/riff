"use client";

import { useState } from "react";
import { jobModel, sentDiff, stylePack, type FrozenCompile, type ReferenceUse } from "@riff/core";
import { deployment } from "@/brand";
import { QaBlock, type QaView } from "../qa/qa-block";

/**
 * The pictures a take sent: the list its job saved as the request went out, a style's built-in cover included, or, for a take
 * saved before that list was kept, the pictures that were attached.
 */
export function picturesSent(job: { payload?: { references?: ReferenceUse[] }; result?: unknown } | null | undefined): ReferenceUse[] | undefined {
  const saved = (job?.result as { referenceSnapshot?: { references?: unknown } } | null | undefined)?.referenceSnapshot?.references;
  return Array.isArray(saved) ? (saved as ReferenceUse[]) : job?.payload?.references;
}

/** A style's built-in cover is named as that style's picture; every other picture keeps its cast name or its number. */
function pictureName(use: ReferenceUse, index: number): string {
  const pack = use.source.type === "reference" && use.source.id.startsWith("builtin-style:") ? stylePack(use.source.id.slice("builtin-style:".length)) : null;
  return use.character || (pack ? `${pack.label} style picture` : `Picture ${index + 1}`);
}

/** The saved take is the authority here; later project edits cannot change this view. */
export function TakeSent({ words = "", prompt = "", model, compile, references = [] }: { words?: string; prompt?: string; model?: string; compile?: FrozenCompile; references?: ReferenceUse[] }) {
  return <div className="kit-take-sent" data-sent-panel>
    <p className="label">What was sent</p>
    <p className="harness-diff" data-diff>{sentDiff(words, prompt || words).map((part, index) => part.kind === "added" ? <ins key={index}>{part.text}</ins> : part.kind === "removed" ? <del key={index}>{part.text}</del> : <span key={index}>{part.text}</span>)}</p>
    {compile?.added?.length ? <><p className="label">What Riff added, and why</p><ul aria-label="What Riff added, and why" data-added-why>{compile.added.map((text, index) => <li key={`${index}-${text.slice(0, 24)}`}><span>{text}</span>{compile.why?.[index] ? <span className="text-muted"> · {compile.why[index]}</span> : null}</li>)}</ul></> : null}
    {model ? <p className="font-mono">{jobModel(deployment, model)}</p> : null}
    {references.length ? <ul aria-label="Pictures sent">{references.map((use, index) => <li key={`${use.source.id}-${index}`}><span>{pictureName(use, index)}</span><span className="text-muted"> · {use.role}</span></li>)}</ul> : null}
    {compile?.negative ? <><p className="label">Avoid</p><p>{compile.negative}</p></> : null}
    {[...(compile?.notes ?? []), ...(compile?.flags ?? [])].map((note, i) => <p key={i} className="text-muted">{note}</p>)}
    {compile?.excludedCast?.length ? <p className="text-muted">Left out: {compile.excludedCast.join(", ")}.</p> : null}
  </div>;
}

export function TakeReview({ jobId, status, qa, onChange, onReshoot, onScore, onHd, onImprove, disabled, approved = false, canApprove = true, readOnly = false }: { approved?: boolean; canApprove?: boolean; readOnly?: boolean; jobId: string; status: string; qa?: QaView | null; onChange: () => void | Promise<void>; onReshoot?: () => void; onScore?: () => void; onHd?: () => void; /** Improve this finished take: describe a change or mark an area. */ onImprove?: () => void; disabled?: boolean }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function decide(action: string) {
    setBusy(true); setError(null);
    try {
      const response = await fetch(`/api/jobs/${encodeURIComponent(jobId)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }) });
      if (!response.ok) { const body = await response.json() as { message?: string }; throw new Error(body.message ?? "That could not be saved."); }
      await onChange();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "That could not be saved."); }
    finally { setBusy(false); }
  }
  const locked = busy || disabled;
  return <div className="kit-take-review">
    {qa ? <QaBlock qa={qa} onKeep={readOnly ? undefined : () => void decide("keep-take")} onUse={readOnly ? undefined : () => void decide("use-take")} onReshoot={onReshoot} onScoreAgain={onScore} reshootDisabled={locked} showReshootEstimate={false} /> : null}
    {!readOnly && canApprove && status === "succeeded" && !approved && (!qa || qa.status === "pass") ? <button type="button" className="btn-outline label min-h-11 px-4" disabled={locked} onClick={() => void decide("use-take")}>Use this take</button> : null}
    {onImprove && status === "succeeded" ? <button type="button" className="btn-quiet min-h-11" disabled={locked} onClick={onImprove}>Improve</button> : null}
    {onReshoot && (!qa || !["fail", "held"].includes(qa.status) || qa.autoReshoot) ? <button type="button" data-dialog-initial="" className="btn-quiet min-h-11" disabled={locked} onClick={onReshoot}>Reshoot</button> : null}
    {onHd && (approved || qa?.status === "approved") ? <button type="button" className="btn-quiet min-h-11" disabled={locked} onClick={onHd}>Make it HD</button> : null}
    {error ? <p role="alert">{error}</p> : null}
  </div>;
}
