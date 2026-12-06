"use client";

import { offerUndo } from "@/ui/undo";
import type { SceneSpec } from "@riff/core";

export type BlockingMode = "off" | "model" | "manual";
/** `reviewFirst`: stop after the model drafts the layout so it can be looked at before the take. `revise`: check the draft against its own frames. */
export type BlockingState = { mode: BlockingMode; scene: SceneSpec | null; reviewFirst?: boolean; revise?: boolean };
export const BLOCKING_OFF: BlockingState = { mode: "off", scene: null };

/** Shots on Model drafts it that have no layout yet: these are drafted before they are rendered or reshot. */
export function needsLayout(shot: { spec?: unknown }): boolean {
  const spec = (shot.spec ?? {}) as { blocking?: unknown; scene?: unknown };
  return spec.blocking === "model" && !spec.scene;
}

/**
 * Block the shot, where the shot is described: one switch, then who makes the layout and, for the model, whether to stop and look
 * at it first. Nothing here spends; Let it rip does, with the drafting call in its price.
 */
/** `options`: offer Show me the layout first and Check the draft (Create). A saved shot drafts on demand instead (Draft the layout now). */
/** `part`: just the switch (Create's composer row), just the choices (Create's layout canvas), or both (a shot's inspector). */
export function BlockingSwitch({ state, onChange, disabled, options = true, part = "all" }: { state: BlockingState; onChange: (next: BlockingState) => void; disabled: boolean; options?: boolean; part?: "all" | "toggle" | "choices" }) {
  const on = state.mode !== "off";
  // The model always drafts the layout. A layout it already drafted is kept when blocking is turned off and on again.
  const setMode = (mode: BlockingMode) => onChange({ ...state, mode: mode === "manual" ? "model" : mode });
  return <div className="blocking-switch" data-blocking-switch={part}>
    {part === "toggle" ? <button type="button" className="kit-icon blocking-toggle" aria-pressed={on} aria-label="3D layout: Block the shot" title="Block the shot: draft a 3D layout so you can check the action before the take" disabled={disabled} onClick={() => setMode(on ? "off" : "model")}>
      <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round"><path d="M12 3 4 7.5v9L12 21l8-4.5v-9L12 3Z" /><path d="M4 7.5 12 12l8-4.5M12 12v9" /></svg><span className="blocking-toggle-text">3D layout</span>
    </button> : part === "all" ? <button type="button" className={on ? "camera-chip camera-chip-on" : "camera-chip"} aria-pressed={on} disabled={disabled} onClick={() => setMode(on ? "off" : "model")}>Block the shot</button> : null}
    {on && part !== "toggle" ? <>
      {options && !state.scene ? <>
        <label className="harness-check"><input type="checkbox" checked={state.reviewFirst !== false} disabled={disabled} onChange={(event) => onChange({ ...state, reviewFirst: event.target.checked })} /> Show me the layout first</label>
        <label className="harness-check"><input type="checkbox" checked={state.revise === true} disabled={disabled} onChange={(event) => onChange({ ...state, revise: event.target.checked })} /> Check the draft</label>
      </> : null}
      {state.scene && part !== "choices" ? <button type="button" className="btn-quiet min-h-11" disabled={disabled} onClick={() => { onChange({ ...state, scene: null }); offerUndo("The layout will be drafted again.", () => onChange(state)); }}>Draft it again</button> : null}
    </> : null}
  </div>;
}

export type DraftRequest = { prompt: string; aspect: string; durationSec: number; castNames: string[]; presetId: string | null; shotType: string };

/**
 * Drafts a layout with the planner and waits for it. One text call (two more with `revise`). Resolves the scene, or throws an
 * Error whose message is a plain sentence for the person.
 */
const DRAFT_FAILED = "The layout could not be drafted. Your shot is unchanged. Try again, or turn blocking off.";
const PENDING_KEY = "riff.blocking.pending";

/** The scene job a screen is waiting on, kept for this tab so coming back from another screen shows it is still being blocked. */
export function readPendingDraft(scope: string): { id: string; reviewFirst: boolean } | null {
  try {
    const row = JSON.parse(sessionStorage.getItem(`${PENDING_KEY}:${scope}`) ?? "null") as { scope?: string; id?: string; reviewFirst?: boolean } | null;
    return row && row.scope === scope && typeof row.id === "string" ? { id: row.id, reviewFirst: row.reviewFirst !== false } : null;
  } catch { return null; }
}
export function writePendingDraft(scope: string, pending: { id: string; reviewFirst: boolean } | null): void {
  try { if (pending) sessionStorage.setItem(`${PENDING_KEY}:${scope}`, JSON.stringify({ scope, ...pending })); else sessionStorage.removeItem(`${PENDING_KEY}:${scope}`); } catch { /* storage may be unavailable */ }
}

/** `shotId`: a saved shot's layout. The server then saves the drafted scene onto that shot itself. */
export async function draftScene(request: DraftRequest, opts: { groupId: string; revise?: boolean; signal?: AbortSignal; onJob?: (id: string) => void; shotId?: string }): Promise<SceneSpec> {
  const failed = DRAFT_FAILED;
  const res = await fetch("/api/blocking/scene", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...request, groupId: opts.groupId, ...(opts.revise ? { revise: true } : {}), ...(opts.shotId ? { shotId: opts.shotId } : {}) }), ...(opts.signal ? { signal: opts.signal } : {}) });
  const body = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
  if (!res.ok || !body.id) throw new Error(body.message ?? failed);
  opts.onJob?.(body.id);
  return waitForScene(body.id, opts.signal);
}

/** Waits on a scene job that is already running (also after a return to the screen). */
export async function waitForScene(id: string, signal?: AbortSignal): Promise<SceneSpec> {
  // Waits for the job itself to end, not a fixed count: a draft can sit queued behind other work before its own time limit starts.
  const giveUpAt = Date.now() + 20 * 60_000;
  for (let tries = 0; Date.now() < giveUpAt; tries += 1) {
    await new Promise((resolve) => setTimeout(resolve, tries === 0 ? 600 : tries < 60 ? 1000 : 3000));
    if (signal?.aborted) throw new Error("Stopped.");
    try {
      const job = (await (await fetch(`/api/jobs/${encodeURIComponent(id)}`, { cache: "no-store" })).json()) as { status?: string; error?: { message?: string; hint?: string } | null; result?: { scene?: { spec: SceneSpec | null; line: string | null } } };
      if (job.status === "succeeded") { if (job.result?.scene?.spec) return job.result.scene.spec; throw new Error(job.result?.scene?.line ?? DRAFT_FAILED); }
      // Only a Stop with no error is "stopped"; a job that ended on an error says what went wrong.
      if (job.status === "cancelled" && !job.error?.message) throw new Error("The layout draft was stopped. Your shot is unchanged.");
      if (job.status === "failed" || job.status === "cancelled") throw new Error(job.error?.message ? `The layout could not be drafted: ${job.error.message}${job.error.hint ? ` ${job.error.hint}` : ""}` : DRAFT_FAILED);
    } catch (err) {
      if (err instanceof Error && err.message !== "Failed to fetch" && !(err instanceof SyntaxError) && !(err instanceof TypeError)) throw err;
    }
  }
  throw new Error("The layout is still being drafted. It will show in Activity when it is done.");
}
