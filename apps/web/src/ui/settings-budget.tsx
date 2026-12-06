"use client";

import { useCallback, useEffect, useState } from "react";
import { deployment } from "@/brand";
import { FieldLabel } from "./fields";
import { SaveBar, SettingsBody, savePatch, useSettingsSnapshot } from "./settings-state";

export function SettingsBudget() {
  // An deployment with fixed caps shows them; there is nothing to change (`deployment.ts`).
  if (deployment.budget !== "settings") return <FixedBudget caps={deployment.budget} />;
  return <EditableBudget />;
}

function FixedBudget({ caps }: { caps: { perJobCalls: number; perJobRetries: number } }) {
  return (
    <div className="flex flex-col gap-3" data-budget-fixed="">
      <dl className="grid gap-3 sm:grid-cols-2">
        <div><dt className="label text-xs text-muted">Calls in one job</dt><dd className="font-mono">{caps.perJobCalls}</dd></div>
        <div><dt className="label text-xs text-muted">Automatic retries after a provider error</dt><dd className="font-mono">{caps.perJobRetries}</dd></div>
      </dl>
      <p className="text-sm text-muted">These limits are the same for everyone. A failed run is not charged, so a retry never costs twice. A reshoot happens only when you ask for one.</p>
    </div>
  );
}

function EditableBudget() {
  const { snap, setSnap, loadErr, setLoadErr } = useSettingsSnapshot();
  const [jobCalls, setJobCalls] = useState(8);
  const [projectCalls, setProjectCalls] = useState(40);
  const [jobRetries, setJobRetries] = useState(3);
  const [projectRetries, setProjectRetries] = useState(12);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!snap) return;
    setJobCalls(snap.budget?.perJobCalls ?? 8);
    setProjectCalls(snap.budget?.perProjectCalls ?? 40);
    setJobRetries(snap.budget?.perJobRetries ?? 3);
    setProjectRetries(snap.budget?.perProjectRetries ?? 12);
  }, [snap]);

  const save = useCallback(() => {
    void savePatch(
      { budget: { perJobCalls: jobCalls, perProjectCalls: projectCalls, perJobRetries: jobRetries, perProjectRetries: projectRetries } },
      setBusy,
      setSaved,
      setLoadErr,
      setSnap,
    );
  }, [jobCalls, projectCalls, jobRetries, projectRetries, setLoadErr, setSnap]);

  return (
    <SettingsBody snap={snap} loadErr={loadErr}>
      {snap ? (
        <>
          <div>
            <FieldLabel htmlFor="job-calls">Job calls</FieldLabel>
            <input id="job-calls" type="number" min={0} step={1} className="field cut-sm w-28 shrink-0 font-mono" value={jobCalls} onChange={(e) => setJobCalls(Number(e.target.value))} />
          </div>
          <div>
            <FieldLabel htmlFor="job-retries">Job retries</FieldLabel>
            <input id="job-retries" type="number" min={0} step={1} className="field cut-sm w-28 shrink-0 font-mono" value={jobRetries} onChange={(e) => setJobRetries(Number(e.target.value))} />
          </div>
          <details className="disclosure">
            <summary className="label text-xs text-muted">Project caps</summary>
            <div className="disclosure-body">
              <div>
                <FieldLabel htmlFor="project-calls">Project calls</FieldLabel>
                <input
                  id="project-calls"
                  type="number"
                  min={0}
                  step={1}
                  className="field cut-sm w-28 shrink-0 font-mono"
                  value={projectCalls}
                  onChange={(e) => setProjectCalls(Number(e.target.value))}
                />
              </div>
              <div>
                <FieldLabel htmlFor="project-retries">Project retries</FieldLabel>
                <input
                  id="project-retries"
                  type="number"
                  min={0}
                  step={1}
                  className="field cut-sm w-28 shrink-0 font-mono"
                  value={projectRetries}
                  onChange={(e) => setProjectRetries(Number(e.target.value))}
                />
              </div>
            </div>
          </details>
          <SaveBar busy={busy} saved={saved} onSave={save} />
        </>
      ) : null}
    </SettingsBody>
  );
}
