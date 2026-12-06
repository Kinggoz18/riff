"use client";

import { useCallback, useEffect, useState } from "react";
import { FieldLabel } from "./fields";
import { SaveBar, SettingsBody, savePatch, useSettingsSnapshot } from "./settings-state";

export function SettingsAdvanced() {
  const { snap, setSnap, loadErr, setLoadErr } = useSettingsSnapshot();
  const [autoRoute, setAutoRoute] = useState(false);
  const [retention, setRetention] = useState(14);
  const [autoTag, setAutoTag] = useState(true);
  const [mcpSpend, setMcpSpend] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (snap) {
      setAutoRoute(snap.routingMode === "auto");
      setRetention(snap.retentionDays);
      setAutoTag(snap.autoTagNewItems);
      setMcpSpend(snap.mcpSpend === true);
    }
  }, [snap]);

  const save = useCallback(() => {
    void savePatch({ retentionDays: retention, autoTagNewItems: autoTag, mcpSpend, routingMode: autoRoute ? "auto" : "settings" }, setBusy, setSaved, setLoadErr, setSnap);
  }, [retention, autoTag, mcpSpend, autoRoute, setLoadErr, setSnap]);

  return (
    <SettingsBody snap={snap} loadErr={loadErr}>
      {snap ? (
        <>
          <div className="grid gap-2">
            <label className="settings-switch">
              <input type="checkbox" checked={autoRoute} onChange={event => setAutoRoute(event.target.checked)} />
              <span>Choose models for me</span>
            </label>
            <p className="text-muted">Create and Planner choose a model for each shot. A model you pick in Create takes priority. Recast uses your saved picks.</p>
          </div>
          <div>
            <FieldLabel htmlFor="retention">Delete failed jobs and temp files after</FieldLabel>
            <div className="flex items-center gap-3">
              <input
                id="retention"
                type="number"
                min={1}
                max={3650}
                className="field cut-sm w-28 shrink-0 font-mono"
                value={retention}
                onChange={(e) => setRetention(Number(e.target.value))}
              />
              <span className="text-sm text-muted">days</span>
            </div>
          </div>
          <label className="flex min-h-11 items-center gap-3">
            <input
              type="checkbox"
              checked={autoTag}
              onChange={(e) => setAutoTag(e.target.checked)}
              className="h-5 w-5 accent-[var(--hot)]"
            />
            <span className="text-sm">Auto-tag new items</span>
          </label>
          <label className="flex min-h-11 items-center gap-3">
            <input type="checkbox" checked={mcpSpend} onChange={(e) => setMcpSpend(e.target.checked)} className="h-5 w-5 accent-[var(--hot)]" />
            <span className="text-sm">Let other apps start paid jobs (MCP)</span>
          </label>
          <p className="-mt-2 text-muted">Connected apps must name a spending limit. Your budget caps still apply. Apps can read your library and estimates either way.</p>
          <SaveBar busy={busy} saved={saved} onSave={save} />
          <ForgetLearned />
        </>
      ) : null}
    </SettingsBody>
  );
}

/** Clears the local record of which takes you kept, used and reshot. It only helps Riff learn on this computer. */
function ForgetLearned() {
  const [state, setState] = useState<"idle" | "confirm" | "working" | "done" | "error">("idle");
  const [removed, setRemoved] = useState(0);
  async function forget() {
    setState("working");
    try {
      const res = await fetch("/api/harness/verdicts", { method: "DELETE" });
      const body = (await res.json().catch(() => ({}))) as { removed?: number };
      if (!res.ok) { setState("error"); return; }
      setRemoved(body.removed ?? 0);
      setState("done");
    } catch { setState("error"); }
  }
  return (
    <div className="grid gap-2 border-t border-hairline pt-4" data-forget-learned>
      <p className="label text-xs text-muted">What Riff learned</p>
      <p className="text-sm text-muted">Riff keeps a private list of which takes you kept, used and reshot, so it can tune its suggestions. It never leaves this computer.</p>
      {state === "confirm" ? (
        <div className="flex flex-wrap items-center gap-3" role="group" aria-label="Forget what Riff learned">
          <p className="text-sm">Forget it all? This cannot be undone.</p>
          <button type="button" className="btn-outline cut-sm min-h-11 px-4 text-sm" onClick={() => void forget()}>Forget</button>
          <button type="button" className="min-h-11 px-3 text-sm text-muted" onClick={() => setState("idle")}>Cancel</button>
        </div>
      ) : (
        <button type="button" className="btn-outline cut-sm min-h-11 w-fit px-4 text-sm" disabled={state === "working"} onClick={() => setState("confirm")}>Forget what Riff learned</button>
      )}
      {state === "done" ? <p className="text-sm" role="status">{removed === 0 ? "Nothing to forget." : `Forgot ${removed} ${removed === 1 ? "entry" : "entries"}.`}</p> : null}
      {state === "error" ? <p className="text-sm" role="alert">That could not be cleared. Try again.</p> : null}
    </div>
  );
}
