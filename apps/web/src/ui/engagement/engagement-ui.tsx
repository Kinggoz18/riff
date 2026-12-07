"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { EventTool, Question, TipKey } from "@riff/core";
import { PlanFrom } from "@/ui/plan-price";
import { answer, collapseStart, dismiss, markAsked, refreshEngagement, useEngagement } from "./use-engagement";

/**
 * The quiet parts of engagement: the getting-started list on Home, a line in place, a short question, and the header's
 * Add credit chip. None of them is a dialog, none covers the work, and each can be put away.
 */

function CheckIcon() {
  return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>;
}

function CloseIcon() {
  return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17" /></svg>;
}

/** Home's getting-started list: a row of steps under the prompt, or, once folded, a chip in the corner of Home. */
export function StartList() {
  const view = useEngagement();
  const start = view?.start;
  if (!start) return null;
  const done = start.steps.filter((step) => step.done).length;
  const count = `${done} of ${start.steps.length}`;
  if (start.collapsed) {
    return (
      <div className="eng-start-chip" role="region" aria-label="Get started">
        <button type="button" className="eng-start-chip-open" onClick={() => void collapseStart(false)} aria-label={`Get started, ${count} done. Show the list`}>
          <span className="eng-ring" aria-hidden="true" style={{ "--done": done / start.steps.length } as React.CSSProperties} />
          {start.title}
          <span className="text-muted font-mono">{done}/{start.steps.length}</span>
        </button>
        <button type="button" className="eng-x" aria-label="Don't show Get started again" title="Don't show again" onClick={() => void dismiss("start")}><CloseIcon /></button>
      </div>
    );
  }
  return (
    <section aria-label={start.title} data-page-section="" className="home-recent eng-start">
      <header>
        <h2 className="label">{start.title} <span className="eng-count">{count}</span></h2>
        <button type="button" className="home-text-link" onClick={() => void collapseStart(true)}>Hide</button>
      </header>
      <ol className="eng-steps">
        {start.steps.map((step) => (
          <li key={step.key} data-done={step.done || undefined}>
            {step.done ? (
              <span className="eng-step"><span className="eng-step-mark" aria-hidden="true"><CheckIcon /></span><span className="eng-step-label">{step.label}</span><span className="sr-only"> (done)</span></span>
            ) : (
              <Link prefetch={false} href={step.href} className="eng-step"><span className="eng-step-mark" aria-hidden="true" /><span className="eng-step-label">{step.label}</span></Link>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}

/** Where a plan suggestion's link goes: the plans themselves, on the Plan screen. */
const SEE_PLANS = "/settings/plan?view=plans";

/**
 * One line in place, when its tip applies: its words, its link, and a way to put it away. On the free plan a tip may
 * suggest a plan: its benefit from the plan record and its price through the one price component, with See plans as the
 * only link. `keys` share one place: the first that applies is shown, never two.
 */
/**
 * One tip line: the words, then its links and the dismiss button kept together, so they wrap as one. `seePlans` is off
 * where the screen already has its own "See plans" beside the line (the Plan screen).
 */
export function TipLine({ tipKey, keys, className = "", seePlans = true }: { tipKey?: TipKey; keys?: readonly TipKey[]; className?: string; seePlans?: boolean }) {
  const view = useEngagement();
  const wanted = keys ?? (tipKey ? [tipKey] : []);
  const tip = wanted.map((key) => view?.tips.find((row) => row.key === key)).find((row) => row !== undefined);
  // A plan is never suggested while a job of the person's is running.
  if (!tip || (tip.plan && view?.busy)) return null;
  return (
    <div className={`eng-tip ${className}`} role="status" data-tip={tip.key}>
      <span>
        {tip.text}
        {tip.plan ? <> {tip.plan.benefit}{tip.plan.prices ? <>, <PlanFrom plan={tip.plan} /></> : null}.</> : null}
      </span>
      <span className="eng-tip-actions">
        {tip.links.map((link) => <Link key={link.href} prefetch={false} href={link.href} className="home-text-link">{link.label}</Link>)}
        {tip.plan ? (seePlans ? <Link prefetch={false} href={SEE_PLANS} className="home-text-link" data-see-plans="">See plans</Link> : null) : tip.action ? <Link prefetch={false} href={tip.action.href} className="home-text-link">{tip.action.label}</Link> : null}
        <button type="button" className="eng-x" aria-label="Dismiss" title="Dismiss" onClick={() => void dismiss(tip.key)}><CloseIcon /></button>
      </span>
    </div>
  );
}

/** Whether a tip applies now, for a screen that places it itself. */
export function useTip(tipKey: TipKey) {
  return useEngagement()?.tips.find((row) => row.key === tipKey) ?? null;
}

/**
 * A short question about one job, in the place it is about. Shown only when no job of the person's is running, and one
 * at a time; answering or putting it away ends it.
 */
export function QuestionBlock({ questionKey, jobId = null }: { questionKey: Question["key"]; jobId?: string | null }) {
  const view = useEngagement();
  const question = view && !view.busy ? view.questions.find((q) => q.key === questionKey && (jobId === null || q.jobId === null || q.jobId === jobId)) ?? null : null;
  const asked = useRef(false);
  // The state was read when the page opened; a job that has just ended may have a question now, so read it again once.
  useEffect(() => { if (jobId) refreshEngagement(); }, [jobId]);
  useEffect(() => {
    if (question && !asked.current) {
      asked.current = true;
      markAsked(question.key, question.jobId);
    }
  }, [question]);
  if (!question) return null;
  return <QuestionForm question={question} jobId={jobId ?? question.jobId} />;
}

export function QuestionForm({ question, jobId, onDone, compact = false }: { question: Question; jobId: string | null; onDone?: () => void; compact?: boolean }) {
  const [score, setScore] = useState<number | null>(null);
  const [text, setText] = useState("");
  const [state, setState] = useState<"ask" | "sending" | "thanks" | "error">("ask");
  const form = question.form;
  async function send(input: { score?: number | null; choice?: string | null; text?: string | null }) {
    setState("sending");
    const ok = await answer({ key: question.key, jobId, ...input });
    setState(ok ? "thanks" : "error");
    if (ok) onDone?.();
  }
  if (state === "thanks") return <p className="eng-question eng-thanks" role="status">Thanks. That helps.</p>;
  return (
    <form className={compact ? "eng-question eng-question-compact" : "eng-question"} aria-label={question.text} onSubmit={(event) => { event.preventDefault(); void send(form.kind === "score" ? { score, text: text.trim() || null } : { text: text.trim() || null }); }}>
      <div className="eng-question-head">
        <p className="eng-question-text">{question.text}</p>
        {onDone ? null : <button type="button" className="eng-x" aria-label="Not now" title="Not now" onClick={() => void dismiss(question.key, jobId)}><CloseIcon /></button>}
      </div>
      {form.kind === "score" ? (
        <>
          <div className="eng-scale" role="radiogroup" aria-label={question.text}>
            <span className="eng-scale-end">{form.low}</span>
            {[1, 2, 3, 4, 5].map((n) => (
              <button key={n} type="button" role="radio" aria-checked={score === n} className="eng-scale-dot" onClick={() => setScore(n)}>{n}</button>
            ))}
            <span className="eng-scale-end">{form.high}</span>
          </div>
          {score !== null ? (
            <div className="eng-question-row">
              <input className="field cut-sm eng-question-input" value={text} maxLength={2000} placeholder={form.comment} aria-label={form.comment} onChange={(event) => setText(event.target.value)} />
              <button type="submit" className="btn-primary cut label min-h-11 px-4" disabled={state === "sending"}>Send</button>
            </div>
          ) : null}
        </>
      ) : form.kind === "yes-no" ? (
        <div className="eng-question-row">
          <button type="button" className="btn-outline cut label min-h-11 px-5" disabled={state === "sending"} onClick={() => void send({ choice: "yes" })}>Yes</button>
          <button type="button" className="btn-outline cut label min-h-11 px-5" disabled={state === "sending"} onClick={() => void send({ choice: "no" })}>No</button>
        </div>
      ) : form.kind === "choice" ? (
        <div className="eng-question-row eng-choices">
          {form.choices.map((choice) => (
            <button key={choice.key} type="button" className="btn-outline cut label min-h-11 px-4" disabled={state === "sending"} onClick={() => void send({ choice: choice.key })}>{choice.label}</button>
          ))}
        </div>
      ) : (
        <div className="eng-question-row">
          <input className="field cut-sm eng-question-input" value={text} maxLength={2000} placeholder={form.placeholder} aria-label={question.text} onChange={(event) => setText(event.target.value)} />
          <button type="submit" className="btn-primary cut label min-h-11 px-4" disabled={state === "sending" || !text.trim()}>Send</button>
        </div>
      )}
      {state === "error" ? <p className="eng-question-error" role="alert">That didn't send. Try again.</p> : null}
    </form>
  );
}

/**
 * The header's Add credit chip: shown only when credit is running low, that is, the person has some but not enough for one
 * typical job of the tool in use (a picture on pictures, a clip on video), and a free picture doesn't cover it either.
 * With no credit at all, the tools already say so where the person acts ("Videos need credit · Add credit"), so the chip
 * stays away and the screen says it once.
 */
export function CreditChip({ tool }: { tool: EventTool | null }) {
  const view = useEngagement();
  const tip = view?.tips.find((row) => row.key === "low-balance");
  const credit = view?.credit;
  if (!tip || !credit) return null;
  const video = tool === "create-video" || tool === "recast" || tool === "editor";
  const typical = video ? credit.videoMicroUsd : credit.imageMicroUsd;
  if (typical === null) return null;
  if (!video && credit.freeImagesLeft > 0) return null;
  if (credit.availableMicroUsd <= 0 || credit.availableMicroUsd >= typical) return null;
  return <Link prefetch={false} href={tip.action?.href ?? "/settings/plan"} className="eng-credit-chip" data-credit-chip="">{tip.text}</Link>;
}
