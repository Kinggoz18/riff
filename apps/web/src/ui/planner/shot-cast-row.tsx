"use client";

import { AS_FRAMED, LOOK_ROOM } from "@riff/core";
import { useId, useState } from "react";
import type { LooksPatch, Subjects } from "./shot-cast";

/** One of the cast in a shot: whether they are in it, and how they look there when that is not as usual. */
export function ShotCastRow({ name, person, inShot, always, looks, carriesFrom, open, onOpen, onTick, onLooks, onUsual }: {
  name: string;
  /** A product looks as its picture has it, in every shot. */
  person: boolean;
  inShot: boolean; always: boolean;
  looks: Pick<Subjects[number], "changed" | "turns"> | undefined;
  /** The number of the shot this one carries on from. They begin as it left them, so only what they turn into is set here. */
  carriesFrom: number | null;
  open: boolean; onOpen: (open: boolean) => void; onTick: (on: boolean) => void; onLooks: (patch: LooksPatch) => void; onUsual: () => void;
}) {
  const id = useId(), [adding, setAdding] = useState(false);
  const start = looks?.changed ?? "", end = typeof looks?.turns === "string" ? looks.turns : "", differs = Boolean(start || looks?.turns), changes = Boolean(looks?.turns) || adding;
  const area = (key: "changed" | "turns", label: string, value: string, hint: string) => <div>
    <label className="field-label" htmlFor={`${id}-${key}`}>{label}</label>
    <textarea key={value} id={`${id}-${key}`} className="field-area shot-look-area" rows={2} maxLength={LOOK_ROOM} defaultValue={value} placeholder={hint} onBlur={event => { const next = event.target.value.trim(); if (next !== value) onLooks({ [key]: next || null }); }} />
  </div>;
  return <div>
    <div className="shot-cast-line">
      <label><input type="checkbox" checked={always || inShot} disabled={always} onChange={event => onTick(event.target.checked)} /><span>{name}{always ? " · Always" : ""}</span></label>
      {person && (always || inShot) ? <button type="button" className="shot-look-toggle" data-different={differs || undefined} aria-expanded={open} onClick={() => onOpen(!open)}><span className="sr-only">{name}: </span>{differs ? "Different" : "Usual look"}<svg aria-hidden width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="m3 4.5 3 3 3-3" /></svg></button> : null}
    </div>
    {open && person && (always || inShot) ? <div className="shot-look">
      {carriesFrom === null ? area("changed", changes ? "At the start" : "How they look in this shot", start, "As usual. Or say what is different.")
        : <p className="shot-look-note">Starts as shot {carriesFrom} left them{start && start !== AS_FRAMED ? <>: <span>{start.replace(/[.\s]+$/, "")}</span></> : null}.</p>}
      {changes ? area("turns", "By the end", end, "Say what they turn into.") : null}
      {differs && carriesFrom === null ? <p className="shot-look-note">Only the face comes from their Cast picture.</p> : null}
      {!changes || (differs && carriesFrom === null) ? <div className="shot-look-more">
        {changes ? null : <button type="button" className="btn-quiet" onClick={() => setAdding(true)}>Add a change partway</button>}
        {differs && carriesFrom === null ? <button type="button" className="btn-quiet" onClick={() => { setAdding(false); onUsual(); }}>Back to usual look</button> : null}
      </div> : null}
    </div> : null}
  </div>;
}
