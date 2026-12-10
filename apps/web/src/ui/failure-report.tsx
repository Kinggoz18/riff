"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { MAX_FAILURE_NOTE, failureIssueUrl, failureReportText, type FailureReport as Report } from "@riff/core";
import { deployment } from "@/brand";
import { getJson, sendJson, type Fail } from "@/settings/api";
import { answer, markAsked, useEngagement } from "./engagement/use-engagement";
import { ErrorLine } from "./fields";

const QUESTION = "Tell us what you were trying to make.";

/**
 * Under a failed take, one box in the question's style: what they were trying to make (optional), whether to include their
 * prompt and pictures, and one action. Where the deployment has a support inbox (`deployment.support` is "inbox"), Send to
 * Riff makes a ticket with the job attached and their words as its first message, and answers the failed-job question when
 * it is waiting. The free app sends nothing by itself: the same box opens a filled-in issue on the public repository, or
 * copies the report.
 *
 * `fold`: where the box sits on a stage that may be too short for it (Create on a phone), it waits behind one quiet
 * "Tell us what happened" button under the failure message, so the first view is never a box cut off at the stage's edge.
 * The stage decides by its height (CSS): on a tall stage the button is hidden and the box shows as it is. Opening it
 * brings the whole box into view, its send button included.
 */
export function FailureReport({ jobId, fold = false }: { jobId: string; fold?: boolean }) {
  const inbox = deployment.support === "inbox";
  const view = useEngagement();
  const question = view?.questions.find((q) => q.key === "failed-job" && (q.jobId === null || q.jobId === jobId)) ?? null;
  const asked = useRef(false);
  const [note, setNote] = useState("");
  const [withPrompt, setWithPrompt] = useState(false);
  const [state, setState] = useState<"idle" | "busy" | "sent" | "copied">("idle");
  const [error, setError] = useState<Fail | null>(null);
  // The free app's report, read ahead so Report on GitHub is a plain link the browser opens at once.
  const [report, setReport] = useState<Report | null>(null);
  const [open, setOpen] = useState(false);
  const formId = useId();
  const form = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (!open) return;
    // The stage scrolls; "nearest" moves only as far as needed, so the whole box, its send button included, is in view.
    form.current?.scrollIntoView({ block: "nearest" });
    form.current?.querySelector<HTMLInputElement>("input:not([type=checkbox])")?.focus({ preventScroll: true });
  }, [open]);

  useEffect(() => {
    if (question && !asked.current) {
      asked.current = true;
      markAsked(question.key, question.jobId);
    }
  }, [question]);

  useEffect(() => {
    if (inbox) return;
    let live = true;
    void getJson<{ report: Report }>(`/api/support/failure/${encodeURIComponent(jobId)}${withPrompt ? "?prompt=1" : ""}`).then((got) => {
      if (live && got.ok) setReport(got.data.report);
    });
    return () => { live = false; };
  }, [inbox, jobId, withPrompt]);

  async function send(event: FormEvent) {
    event.preventDefault();
    if (!inbox || state === "busy") return;
    setState("busy");
    setError(null);
    const words = note.trim();
    const got = await sendJson(`/api/support/failure/${encodeURIComponent(jobId)}`, "POST", { includePrompt: withPrompt, note: words || null });
    if (!got.ok) { setState("idle"); setError({ message: got.message, hint: got.hint }); return; }
    // The same words answer the failed-job question, when it is waiting, so it is not asked again.
    if (question && words) void answer({ key: question.key, jobId: question.jobId ?? jobId, text: words });
    setState("sent");
  }

  async function copyText() {
    if (!report) return;
    try {
      await navigator.clipboard.writeText(failureReportText(report, note));
      setState("copied");
    } catch {
      setError({ message: "The report could not be copied.", hint: "Use Report on GitHub instead." });
    }
  }

  if (state === "sent") return <p className="eng-question eng-thanks failure-report-done" role="status">Sent. Thank you.</p>;
  const busy = state === "busy";
  const box = (
    <form ref={form} id={formId} className="eng-question failure-report" aria-label={QUESTION} onSubmit={(event) => void send(event)}>
      <div className="eng-question-head">
        <p className="eng-question-text">{QUESTION}</p>
      </div>
      <input className="field cut-sm eng-question-input" value={note} maxLength={MAX_FAILURE_NOTE} placeholder="Optional" aria-label={QUESTION} disabled={busy} onChange={(e) => setNote(e.target.value)} />
      <div className="eng-question-row failure-report-row">
        <label className="failure-report-check text-xs text-muted">
          <input type="checkbox" checked={withPrompt} disabled={busy} onChange={(e) => setWithPrompt(e.target.checked)} />
          Include my prompt and pictures
        </label>
        {inbox ? (
          <button type="submit" className="btn-primary cut label min-h-11 px-4" disabled={busy}>{busy ? "Sending…" : "Send to Riff"}</button>
        ) : (
          <span className="failure-report-actions">
            <button type="button" className="btn-quiet min-h-11" disabled={!report} onClick={() => void copyText()}>{state === "copied" ? "Copied" : "Copy report"}</button>
            <a className="btn-primary cut label min-h-11 inline-flex items-center px-4" href={report ? failureIssueUrl(report, { note }) : undefined} aria-disabled={!report} target="_blank" rel="noopener noreferrer">Report on GitHub</a>
          </span>
        )}
      </div>
      {error ? <ErrorLine message={error.message} hint={error.hint} /> : null}
    </form>
  );
  if (!fold) return box;
  return (
    <div className="failure-report-fold" data-open={open || undefined}>
      <button type="button" className="btn-quiet min-h-11 failure-report-open" aria-expanded={open} aria-controls={formId} onClick={() => setOpen(true)}>Tell us what happened</button>
      {box}
    </div>
  );
}
