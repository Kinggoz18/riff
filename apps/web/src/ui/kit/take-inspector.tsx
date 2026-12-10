"use client";

import { useState } from "react";
import { jobModel, sentDiff, stylePack, type FrozenCompile, type ReferenceUse } from "@riff/core";
import { deployment } from "@/brand";
import { QaBlock, type QaAction, type QaView } from "../qa/qa-block";
import { useBusy } from "../use-busy";

/** A style's built-in cover is named as that style's picture; every other picture keeps its cast name or its number. */
function pictureName(use: ReferenceUse, index: number): string {
  const pack = use.source.type === "reference" && use.source.id.startsWith("builtin-style:") ? stylePack(use.source.id.slice("builtin-style:".length)) : null;
  return use.character || (pack ? `${pack.label} style picture` : `Picture ${index + 1}`);
}

const plainNote = (text: string) => text.trim().replace(/[.\s]+$/, "").toLowerCase();

/**
 * The notes under what was sent, each once. A note that only repeats the reason already shown beside a line Riff added is
 * left out: the compiler records that reason in both places, and every added rule would otherwise print it again.
 */
export function sentNotes(compile?: Pick<FrozenCompile, "notes" | "flags" | "why">): string[] {
  const shown = new Set((compile?.why ?? []).map(plainNote));
  const seen = new Set<string>();
  return [...(compile?.notes ?? []), ...(compile?.flags ?? [])].filter((note) => {
    const key = plainNote(note);
    if (!key || shown.has(key) || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** The lines Riff added, in runs that share a reason, so each reason is said once, above its lines. */
export function addedByReason(added: readonly string[], why?: readonly string[]): Array<{ reason: string | null; lines: string[] }> {
  const groups: Array<{ reason: string | null; lines: string[] }> = [];
  added.forEach((text, index) => {
    const reason = why?.[index] || null;
    const last = groups[groups.length - 1];
    if (last && last.reason === reason) last.lines.push(text);
    else groups.push({ reason, lines: [text] });
  });
  return groups;
}

/** The saved take is the authority here; later project edits cannot change this view. */
export function TakeSent({ words = "", prompt = "", model, compile, references = [] }: { words?: string; prompt?: string; model?: string; compile?: FrozenCompile; references?: ReferenceUse[] }) {
  return <div className="kit-take-sent" data-sent-panel>
    <p className="label">What was sent</p>
    <p className="harness-diff" data-diff>{sentDiff(words, prompt || words).map((part, index) => part.kind === "added" ? <ins key={index}>{part.text}</ins> : part.kind === "removed" ? <del key={index}>{part.text}</del> : <span key={index}>{part.text}</span>)}</p>
    {compile?.added?.length ? <><p className="label">What Riff added, and why</p><ul aria-label="What Riff added, and why" data-added-why>{addedByReason(compile.added, compile.why).map((group, index) => <li key={`${index}-${group.reason ?? ""}`}>{group.reason ? <p className="text-muted">{group.reason}</p> : null}<ul>{group.lines.map((text, line) => <li key={line}>{text}</li>)}</ul></li>)}</ul></> : null}
    {model ? <p className="font-mono">{jobModel(deployment, model)}</p> : null}
    {references.length ? <ul aria-label="Pictures sent">{references.map((use, index) => <li key={`${use.source.id}-${index}`}><span>{pictureName(use, index)}</span><span className="text-muted"> · {use.role}</span></li>)}</ul> : null}
    {compile?.negative ? <><p className="label">Avoid</p><p>{compile.negative}</p></> : null}
    {sentNotes(compile).map((note) => <p key={note} className="text-muted">{note}</p>)}
    {compile?.excludedCast?.length ? <p className="text-muted">Left out: {compile.excludedCast.join(", ")}.</p> : null}
  </div>;
}

export function TakeReview({ jobId, status, qa, onChange, onReshoot, onScore, onHd, onImprove, disabled, approved = false, canApprove = true, readOnly = false }: { approved?: boolean; canApprove?: boolean; readOnly?: boolean; jobId: string; status: string; qa?: QaView | null; onChange: () => void | Promise<void>; onReshoot?: () => void; onScore?: () => void; onHd?: () => void; /** Improve this finished take: describe a change or mark an area. */ onImprove?: () => void; disabled?: boolean }) {
  const [error, setError] = useState<string | null>(null);
  const { busy, run } = useBusy<QaAction>();
  function decide(action: "keep-take" | "use-take") {
    void run(action === "keep-take" ? "keep" : "use", async () => {
      setError(null);
      try {
        const response = await fetch(`/api/jobs/${encodeURIComponent(jobId)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }) });
        if (!response.ok) { const body = await response.json().catch(() => ({})) as { message?: string }; throw new Error(body.message ?? "That could not be saved."); }
        await onChange();
      } catch (cause) { setError(cause instanceof Error ? cause.message : "That could not be saved."); }
    });
  }
  const locked = Boolean(busy) || disabled;
  return <div className="kit-take-review">
    {qa ? <QaBlock qa={qa} busy={busy} onKeep={readOnly ? undefined : () => decide("keep-take")} onUse={readOnly ? undefined : () => decide("use-take")} onReshoot={onReshoot} onScoreAgain={onScore} reshootDisabled={locked} showReshootEstimate={false} /> : null}
    {!readOnly && canApprove && status === "succeeded" && !approved && (!qa || qa.status === "pass") ? <button type="button" className="btn-outline label min-h-11 px-4" disabled={locked} aria-busy={busy === "use" || undefined} onClick={() => decide("use-take")}>{busy === "use" ? "Using…" : "Use this take"}</button> : null}
    {onImprove && status === "succeeded" ? <button type="button" className="btn-quiet min-h-11" disabled={locked} onClick={onImprove}>Improve</button> : null}
    {onReshoot && (!qa || !["fail", "held"].includes(qa.status) || qa.autoReshoot) ? <button type="button" data-dialog-initial="" className="btn-quiet min-h-11" disabled={locked} onClick={onReshoot}>Reshoot</button> : null}
    {onHd && (approved || qa?.status === "approved") ? <button type="button" className="btn-quiet min-h-11" disabled={locked} onClick={onHd}>Make it HD</button> : null}
    {error ? <p role="alert">{error}</p> : null}
  </div>;
}
