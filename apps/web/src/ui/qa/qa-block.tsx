"use client";

import { qaReshootLine, qaWhyLine } from "@riff/core";
import { PriceLine } from "@/ui/price-line";
import { useEstimate } from "@/ui/use-estimate";

export type QaView = {
  reason?: string;
  status: "running" | "pass" | "fail" | "held" | "approved" | "unreadable" | "capped";
  identity: number | null;
  style: number | null;
  motion: number | null;
  take: number;
  maxReshoots: number;
  floor: number;
  autoReshoot: boolean;
  motionWarning?: boolean;
  adherence?: Record<string, boolean | null>;
  realism?: number | null;
  /** Free checks made on this computer: short findings and a word for how much the take moves. */
  measures?: { lines: string[]; motion: string } | { error: string };
  /** The checker watched the whole clip, not frames. */
  sawClip?: boolean;
  /** A dead head or tail cut from the Planner cut. The Planner offers to undo it. */
  trim?: { inMs: number; outMs: number | null; line: string };
  progress: { fraction: number; label: string; etaSec: number | null } | null;
};

/** A decision on the take that is being saved: its button says so and every decision waits. */
export type QaAction = "keep" | "use" | "score";

const CHECK_NAMES: Record<string, string> = { shotType: "Shot size", cast: "Who is in it", camera: "Camera move", endState: "How it ends", rules: "Rules", product: "Product" };

function digits(n: number | null): string {
  if (n === null) return "—";
  if (n >= 100) return "100";
  return String(n).padStart(2, "0");
}

export function QaBlock({
  qa,
  onKeep,
  onUse,
  onReshoot,
  reshootDisabled = false,
  reshootLabel = "Reshoot",
  scoreAgainLabel = "Score again",
  showReshootEstimate = true,
  onScoreAgain,
  busy = null,
}: {
  qa: QaView;
  onKeep?: () => void;
  onUse?: () => void;
  onReshoot?: () => void;
  reshootDisabled?: boolean;
  reshootLabel?: string;
  scoreAgainLabel?: string;
  showReshootEstimate?: boolean;
  onScoreAgain?: () => void;
  /** The running action: "keep", "use" and "score" name a button here, which says so; any other value only holds them. */
  busy?: QaAction | (string & {}) | null;
}) {
  const percent = Math.round((qa.progress?.fraction ?? 0) * 100);
  const reshootEstimate = useEstimate({ kind: "reshoot", durationSec: 4 });
  // A take with no cast or style pictures is scored on movement, realism and what was asked.
  const noPictures = qa.identity === null && qa.style === null && qa.motion !== null && qa.status !== "running";
  const why = qa.reason ?? (
    qa.identity !== null && qa.style !== null && (qa.status === "fail" || qa.status === "held")
      ? qaWhyLine({ identity: qa.identity, style: qa.style, floor: qa.floor, motion: qa.motionWarning ? qa.motion : null })
      : noPictures && (qa.status === "fail" || qa.status === "held") ? `Movement scored ${digits(qa.motion)}, under ${qa.floor}.` : null);
  const reshooting = qa.status === "fail" && qa.autoReshoot;
  return (
    <section className="mt-6" aria-label="QA">
      <h3 className="label text-sm">QA</h3>
      {qa.status === "running" ? (
        <p className="mt-2 font-mono text-xs text-muted">Scoring · {percent}%</p>
      ) : null}
      {(qa.identity !== null && qa.style !== null) || noPictures ? (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          {qa.identity !== null ? <p className="font-mono text-sm">Identity {digits(qa.identity)}</p> : null}
          {qa.style !== null ? <p className="font-mono text-sm">Style {digits(qa.style)}</p> : null}
          {qa.status === "pass" ? (
            <span className="badge-volt-line cut-sm label px-2 py-1 text-[11px]">Ready</span>
          ) : null}
          {qa.status === "fail" && !qa.autoReshoot ? (
            <span className="badge-blood cut-sm label px-2 py-1 text-[11px]">Failed</span>
          ) : null}
          {qa.status === "held" ? (
            <span className="badge-steel cut-sm label px-2 py-1 text-[11px]">Needs you</span>
          ) : null}
          {qa.status === "approved" ? (
            <span className="badge-volt-line cut-sm label px-2 py-1 text-[11px]">Ready</span>
          ) : null}
        </div>
      ) : null}
      {qa.motion !== null ? <p className="mt-2 font-mono text-xs text-muted">Motion {digits(qa.motion)}</p> : null}
      {noPictures ? <p className="mt-1 text-xs text-muted">No cast or style pictures, so movement, realism and what was asked are scored.</p> : null}
      {qa.sawClip ? <p className="mt-1 text-xs text-muted">Watched the whole clip.</p> : null}
      {qa.measures ? (
        <div className="mt-3" data-qa-measures="">
          <h4 className="label text-xs">Checked on this computer, free</h4>
          {"error" in qa.measures ? <p className="mt-1 text-sm">{qa.measures.error}</p> : (
            <ul className="qa-checks" aria-label="Checked on this computer">
              {qa.measures.lines.length ? qa.measures.lines.map((line) => <li key={line} className="qa-check-bad">{line}</li>) : <li className="text-muted">No dead time, blank frames or stray cuts.</li>}
              <li className="text-muted">{qa.measures.motion}</li>
            </ul>
          )}
        </div>
      ) : null}
      {qa.adherence ? (
        <ul className="qa-checks" aria-label="What the shot asked for">
          {Object.entries(qa.adherence).map(([field, ok]) => (
            <li key={field}><span className="qa-check-name">{CHECK_NAMES[field] ?? field}</span> <span className={ok === false ? "qa-check-bad" : "text-muted"}>{ok === true ? "✓ Done" : ok === false ? "✗ Missed" : "n/a"}</span></li>
          ))}
          {qa.realism !== null && qa.realism !== undefined ? <li><span className="qa-check-name">Looks real</span> <span className="font-mono">{digits(qa.realism)}</span></li> : null}
        </ul>
      ) : null}
      {qa.motionWarning && qa.status !== "fail" && qa.status !== "held" ? (
        <p className="mt-2 text-sm" data-motion-warning="">Motion is weak, under {qa.floor}. Reshoot if the movement matters.</p>
      ) : null}
      {why ? (
        <p className="mt-2 text-sm">
          {why}
          {reshooting ? ` ${qaReshootLine({ take: Math.min(qa.take + 1, qa.maxReshoots + 1), maxReshoots: qa.maxReshoots })}` : null}
        </p>
      ) : null}
      {qa.status === "unreadable" && !qa.reason ? (
        <p className="mt-2 text-sm">
          The score could not be read. <span className="text-muted">Score this take again.</span>
        </p>
      ) : null}
      {qa.status === "capped" ? (
        <p className="mt-2 text-sm">Over the cap. Raise it in Settings, or wait.</p>
      ) : null}
      <div className="mt-3 flex flex-wrap gap-2">
        {(qa.status === "fail" || qa.status === "held") && !qa.autoReshoot && onReshoot ? (
          <button type="button" data-dialog-initial="" className="btn-outline cut label inline-flex min-h-11 items-center px-4 text-xs" disabled={reshootDisabled || Boolean(busy)} onClick={onReshoot}>
            {reshootLabel}
          </button>
        ) : null}
        {qa.status === "fail" && !qa.autoReshoot && onReshoot && showReshootEstimate ? <PriceLine estimate={reshootEstimate} /> : null}
        {qa.status === "fail" && onKeep ? (
          <button
            type="button"
            className={
              reshooting
                ? "label inline-flex min-h-11 items-center px-4 text-xs text-muted"
                : "btn-outline cut label inline-flex min-h-11 items-center px-4 text-xs"
            }
            disabled={Boolean(busy)}
            aria-busy={busy === "keep" || undefined}
            onClick={onKeep}
          >
            {busy === "keep" ? "Keeping…" : "Keep this take"}
          </button>
        ) : null}
        {(qa.status === "held" || qa.status === "unreadable" || qa.status === "capped") && onUse ? (
          <button type="button" className="btn-outline cut label inline-flex min-h-11 items-center px-4 text-xs" disabled={Boolean(busy)} aria-busy={busy === "use" || undefined} onClick={onUse}>
            {busy === "use" ? "Using…" : "Use this take"}
          </button>
        ) : null}
        {qa.status === "unreadable" && onScoreAgain ? (
          <button type="button" className="btn-outline cut label inline-flex min-h-11 items-center px-4 text-xs" disabled={Boolean(busy)} aria-busy={busy === "score" || undefined} onClick={onScoreAgain}>
            {busy === "score" ? "Scoring…" : scoreAgainLabel}
          </button>
        ) : null}
      </div>
    </section>
  );
}
