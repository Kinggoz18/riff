"use client";

import { CONTENT_REPORT_REASONS, MAX_REPORT_NOTE, type ContentReportReason } from "@riff/core";
import { useState } from "react";
import { deployment } from "@/brand";
import { sendJson, type Fail } from "@/settings/api";
import { ErrorLine } from "@/ui/fields";

/**
 * Report a work that someone else made (the Terms' report button). A quiet line under the work's one action opens, in the
 * same column, why and an optional note; it is sent with the person's account. Only where the deployment receives reports.
 */
export function ContentReport({ workId }: { workId: string }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<ContentReportReason | null>(null);
  const [note, setNote] = useState("");
  const [state, setState] = useState<"idle" | "busy" | "sent">("idle");
  const [error, setError] = useState<Fail | null>(null);
  if (deployment.support !== "inbox") return null;
  if (state === "sent") return <p className="content-report-done text-xs text-muted" role="status">Reported. We'll email you to confirm.</p>;
  if (!open) return <button type="button" className="btn-quiet content-report-open min-h-11 w-full text-xs" onClick={() => setOpen(true)}>Report</button>;

  async function send() {
    if (!reason) return;
    setState("busy");
    setError(null);
    const got = await sendJson("/api/support/content", "POST", { workId, reason, note: note.trim() || null });
    if (got.ok) setState("sent");
    else { setState("idle"); setError({ message: got.message, hint: got.hint }); }
  }

  return (
    <form className="content-report" aria-label="Report this" onSubmit={(event) => { event.preventDefault(); void send(); }}>
      <p className="field-label">Why are you reporting this?</p>
      <div role="radiogroup" aria-label="Why are you reporting this?">
        {CONTENT_REPORT_REASONS.map(([id, label]) => (
          <label key={id} className="content-report-reason text-sm">
            <input type="radio" name="report-reason" value={id} checked={reason === id} disabled={state === "busy"} onChange={() => setReason(id)} />
            {label}
          </label>
        ))}
      </div>
      <textarea className="content-report-note" rows={3} maxLength={MAX_REPORT_NOTE} placeholder="Anything we should know (optional)" aria-label="Anything we should know (optional)" value={note} disabled={state === "busy"} onChange={(e) => setNote(e.target.value)} />
      {error ? <ErrorLine message={error.message} hint={error.hint} /> : null}
      <div className="content-report-actions">
        <button type="button" className="btn-quiet min-h-11" disabled={state === "busy"} onClick={() => { setOpen(false); setError(null); }}>Cancel</button>
        <button type="submit" className="btn-outline cut label min-h-11 px-4 text-xs" disabled={!reason || state === "busy"}>{state === "busy" ? "Sending…" : "Send report"}</button>
      </div>
      {!reason ? <p className="text-xs text-muted">Pick a reason to send it.</p> : null}
    </form>
  );
}
