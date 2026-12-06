"use client";

import { useEffect, useState } from "react";
import { DRAFT_TAKES_MAX, toolShown } from "@riff/core";
import { deployment } from "@/brand";
import { Select } from "./select";
import { SaveBar, SettingsBody, savePatch, useSettingsSnapshot } from "./settings-state";

const TAKE_CHOICES = Array.from({ length: DRAFT_TAKES_MAX }, (_, i) => ({ value: String(i + 1), label: i === 0 ? "1 take" : `${i + 1} takes, best one kept` }));

type Mode = "careful" | "fast";
// What each choice does depends on the deployment: without the Planner there is no plan to review, and where reshoots are
// never automatic a failed take waits for the person (`deployment.ts`).
const CAN_PLAN = toolShown(deployment, "planner");
const MODES: Array<{ id: Mode; label: string; detail: string }> = [
  { id: "careful", label: "Careful", detail: `${CAN_PLAN ? "Riff plans in steps, reviews each plan, checks every picture and take" : "Riff checks every picture and take"}${deployment.autoReshoots ? ", and remakes one that fails." : ". A take that fails is remade only when you ask."} Each check is a paid call, shown in the price before anything is made.` },
  { id: "fast", label: "Fast", detail: `${CAN_PLAN ? "One planning call and no checks." : "No checks."} Nothing is remade unless you ask.` },
];

export function SettingsQuality() {
  const { snap, setSnap, loadErr, setLoadErr } = useSettingsSnapshot();
  const [mode, setMode] = useState<Mode | "own">("own");
  const [draftTakes, setDraftTakes] = useState("1");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!snap) return;
    setMode(snap.qa.mode ?? "own");
    setDraftTakes(String(snap.qa.draftTakes ?? 1));
  }, [snap]);

  return (
    <SettingsBody snap={snap} loadErr={loadErr}>
      {snap ? <>
        <div className="settings-quality-switches" role="radiogroup" aria-label="How careful Riff is">
          {MODES.map(item => <label key={item.id} className="settings-switch" data-quality-mode={item.id}>
            <input type="radio" name="quality-mode" checked={mode === item.id} onChange={() => setMode(item.id)} />
            <span><span className="label text-xs">{item.label}</span><span className="block text-xs text-muted">{item.detail}</span></span>
          </label>)}
        </div>
        {mode === "own" ? <p className="mt-2 text-xs text-muted" data-quality-own="">Riff is using the checks you chose before. They stay until you pick one of these.</p> : null}
        {CAN_PLAN ? <div className="mt-4">
          <label htmlFor="draft-takes" className="label text-xs">Drafts of each Planner shot</label>
          <Select id="draft-takes" value={draftTakes} options={TAKE_CHOICES} onChange={setDraftTakes} />
          <p className="mt-1 text-xs text-muted">Each take is paid for. A shot the next one continues from gets one.</p>
        </div> : null}
        <SaveBar busy={busy} saved={saved} onSave={() => void savePatch({ qa: { ...(mode === "own" ? {} : { mode }), draftTakes: Number(draftTakes) } }, setBusy, setSaved, setLoadErr, setSnap)} />
      </> : null}
    </SettingsBody>
  );
}
