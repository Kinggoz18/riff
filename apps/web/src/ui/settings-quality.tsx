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

  // Where the service owns the settings, Quality is the person's own, kept with their account (`snap.choices`).
  const own = snap?.choices ?? null;
  const carefulOff = own ? !own.carefulOffered : false;

  useEffect(() => {
    if (!snap) return;
    setMode(snap.choices?.qa ?? snap.qa.mode ?? "own");
    setDraftTakes(String(snap.qa.draftTakes ?? 1));
  }, [snap]);

  return (
    <SettingsBody snap={snap} loadErr={loadErr}>
      {snap ? <>
        <div className="settings-quality-switches" role="radiogroup" aria-label="How careful Riff is">
          {MODES.map(item => <label key={item.id} className={`settings-switch${item.id === "careful" && carefulOff ? " opacity-50" : ""}`} data-quality-mode={item.id}>
            <input type="radio" name="quality-mode" checked={mode === item.id} disabled={item.id === "careful" && carefulOff} onChange={() => { setMode(item.id); setSaved(false); }} />
            <span><span className="label text-xs">{item.label}</span><span className="block text-xs text-muted">{item.detail}</span></span>
          </label>)}
        </div>
        {carefulOff ? <p className="mt-2 text-xs text-muted" data-quality-careful-off="">Careful is not offered right now, so Riff runs Fast.</p> : null}
        {own ? <p className="mt-2 text-xs text-muted" data-quality-own-choice="">Your choice, kept with your account. It applies to your next job; a job already started keeps its checks.</p> : null}
        {mode === "own" ? <p className="mt-2 text-xs text-muted" data-quality-own="">Riff is using the checks you chose before. They stay until you pick one of these.</p> : null}
        {CAN_PLAN && !own ? <div className="mt-4">
          <label htmlFor="draft-takes" className="label text-xs">Drafts of each Planner shot</label>
          <Select id="draft-takes" value={draftTakes} options={TAKE_CHOICES} onChange={setDraftTakes} />
          <p className="mt-1 text-xs text-muted">Each take is paid for. A shot the next one continues from gets one.</p>
        </div> : null}
        <SaveBar busy={busy} saved={saved} onSave={() => void (own
          ? savePatch({ qa: mode === "own" ? own.qa : mode }, setBusy, setSaved, setLoadErr, setSnap, "/api/settings/choices")
          : savePatch({ qa: { ...(mode === "own" ? {} : { mode }), draftTakes: Number(draftTakes) } }, setBusy, setSaved, setLoadErr, setSnap))} />
      </> : null}
    </SettingsBody>
  );
}
