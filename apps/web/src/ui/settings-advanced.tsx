"use client";

import { useCallback, useEffect, useState } from "react";
import { FieldLabel } from "./fields";
import { ForgetLearned } from "./forget-learned";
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
          <ForgetLearned layout="advanced" />
        </>
      ) : null}
    </SettingsBody>
  );
}
