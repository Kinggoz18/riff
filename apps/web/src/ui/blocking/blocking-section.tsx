"use client";

import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import type { SceneSpec } from "@riff/core";
import { PriceLine } from "@/ui/price-line";
import { Select } from "@/ui/select";
import { useEstimate } from "@/ui/use-estimate";
import { BlockingSwitch, draftScene, readPendingDraft, waitForScene, writePendingDraft, type BlockingState, type DraftRequest } from "./blocking-switch";

export { BLOCKING_OFF, type BlockingMode, type BlockingState } from "./blocking-switch";

// three.js and the layout editor load only when a shot is blocked, so the screens stay light.
const LayoutBody = lazy(() => import("./layout-body"));

/**
 * Blocking for a saved shot (Planner and Editor inspectors): the switch, then the layout itself (3D view and its settings) once
 * there is one. A shot on Model drafts it with no layout is drafted when it is rendered or reshot, in the same action.
 */
export function BlockingSection({ state, onChange, build, disabled, note, request, groupId, shotId, staged }: {
  state: BlockingState;
  onChange: (next: BlockingState) => void;
  build: () => SceneSpec;
  disabled: boolean;
  note?: ReactNode;
  /** What the model drafts from, for Draft the layout now. */
  request: DraftRequest;
  groupId: string;
  /** The saved shot: the server saves the drafted scene onto it, and a draft still running when the screen was left is picked up again. */
  shotId?: string;
  /** Staged shots to start from for free: the menu, the one the plan chose, and how to build one for this shot. */
  staged?: { options: Array<{ value: string; label: string }>; chosen: string; build: (id: string) => SceneSpec | null };
}) {
  const [stagedId, setStagedId] = useState<string | null>(null);
  const [drafting, setDrafting] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const live = useRef(true);
  const latest = useRef({ state, onChange });
  latest.current = { state, onChange };
  const scope = shotId ? `shot:${shotId}` : null;
  useEffect(() => {
    live.current = true;
    const pending = scope ? readPendingDraft(scope) : null;
    if (pending && scope) {
      setDrafting(true); setFailed(null);
      void waitForScene(pending.id).then(scene => {
        writePendingDraft(scope, null);
        if (!live.current) return;
        const { state: now, onChange: change } = latest.current;
        if (!now.scene) change({ ...now, scene });
      }).catch(err => {
        writePendingDraft(scope, null);
        if (live.current) setFailed(err instanceof Error ? err.message : "The layout could not be drafted.");
      }).finally(() => { if (live.current) setDrafting(false); });
    }
    return () => { live.current = false; };
  }, [scope]);
  const waiting = state.mode === "model" && !state.scene;
  const estimate = useEstimate(waiting ? { kind: "plan", count: 1 } : null);
  async function draftNow() {
    setDrafting(true); setFailed(null);
    try {
      const scene = await draftScene(request, { groupId, ...(shotId ? { shotId, onJob: (id: string) => writePendingDraft(`shot:${shotId}`, { id, reviewFirst: true }) } : {}) });
      if (scope) writePendingDraft(scope, null);
      // The server already saved it onto the shot; this keeps the open view in step. Where the shot's own copy came first, it may
      // hold changes made since, and stays. After leaving, the shot's own copy is used.
      const { state: now, onChange: change } = latest.current;
      if (live.current && !now.scene) change({ ...now, scene });
    }
    catch (err) { if (scope) writePendingDraft(scope, null); if (live.current) setFailed(err instanceof Error ? err.message : "The layout could not be drafted."); }
    finally { if (live.current) setDrafting(false); }
  }
  return <div className="blocking-section-summary" data-blocking-section>
    <BlockingSwitch state={state} onChange={onChange} disabled={disabled || drafting} options={false} />
    {waiting ? <>
      <p className="text-muted">Rendering drafts the layout from the shot's words first, in the same action. To look at it before that, draft it now.</p>
      <div className="blocking-draft-now"><button type="button" className="btn-outline min-h-11 px-4" disabled={disabled || drafting || !request.prompt.trim()} onClick={() => void draftNow()}>{drafting ? "Blocking the shot…" : "Draft the layout now"}</button><PriceLine estimate={estimate} compact /></div>
      {failed ? <p className="text-muted" role="alert">{failed}</p> : null}
      {staged?.options.length ? <div className="blocking-draft-now" data-staged-start>
        <Select id="staged-shot" ariaLabel="Staged shot" value={stagedId ?? staged.chosen} emptyLabel="Choose a staged shot…" options={staged.options} onChange={setStagedId} />
        <button type="button" className="btn-outline min-h-11 px-4" disabled={disabled || drafting || !(stagedId ?? staged.chosen)} onClick={() => { const scene = staged.build(stagedId ?? staged.chosen); if (scene) onChange({ ...state, scene }); }}>Start from a staged shot</button>
        <span className="price-line font-mono text-xs text-muted">Free</span>
      </div> : null}
    </> : null}
    {note}
    {state.mode !== "off" && state.scene ? <Suspense fallback={<p className="text-muted" role="status">Loading the layout…</p>}><LayoutBody scene={state.scene} onChange={(scene) => onChange({ ...state, scene })} onReset={build} disabled={disabled} /></Suspense> : null}
  </div>;
}
