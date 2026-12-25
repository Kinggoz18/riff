"use client";

import { useState, type ReactNode } from "react";
import { Sheet } from "../dialog";

export const andList = (names: readonly string[]) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0] ?? "");

export type BriefWay = "update" | "again";
/** "scene 2", "scenes 2 and 4": the changed parts of a script by their numbers, in the words the script itself uses. */
export function partsName(at: readonly number[], what: string): string {
  return `${what}${at.length === 1 ? "" : "s"} ${andList(at.map(n => String(n + 1)))}`;
}

/**
 * The brief beside the board, with the two ways on from it. `changed` are the parts of the script that differ from the plan;
 * `replannable` the same ones where they can be planned again alone; `parts` is null for a brief that has no scenes.
 */
export function BriefPanel({ text, onText, parts, changed, replannable, shotCount, replacedShots, wait, againWait = null, price, run, onClose }: {
  text: string; onText: (text: string) => void; parts: string | null; changed: readonly number[]; replannable: readonly number[] | null; shotCount: number; replacedShots: number;
  wait: string | null; /** What starting again alone waits for. */ againWait?: string | null; price: ReactNode; run: (way: BriefWay, label: string, disabled: boolean) => ReactNode; onClose: () => void;
}) {
  const [picked, setPicked] = useState<BriefWay | null>(null);
  const way: BriefWay = !replannable ? "again" : picked ?? "update";
  const kept = shotCount - replacedShots;
  const updateLine = !parts ? null : replannable ? `${partsName(replannable, parts).replace(/^./, c => c.toUpperCase())} ${replannable.length === 1 ? "is" : "are"} planned again. ${kept ? `The other ${kept === 1 ? "shot stays" : `${kept} shots stay`} as ${kept === 1 ? "it is" : "they are"}. ` : ""}Clips already made stay in Assets.`
    : changed.length ? `This change reaches the whole film, so it has to start again.` : `Change a ${parts} above to use this.`;
  const ways: Array<{ id: BriefWay; name: string; line: string; off: boolean }> = [
    ...(updateLine ? [{ id: "update" as const, name: "Update only what changed", line: updateLine, off: !replannable }] : []),
    { id: "again", name: "Start again", line: "Plans the whole film in a new project, with the same cast, look and sound. This plan stays as it is.", off: false },
  ];
  const waits = wait ?? (way === "again" ? againWait : null);
  const label = way === "update" && replannable && parts ? `Update ${partsName(replannable, parts)}` : "Start again";
  return <Sheet title="Brief" size="md" className="plan-brief-sheet" onClose={onClose} footer={run(way, label, Boolean(waits) || !text.trim())}>
    <label className="sr-only" htmlFor="edit-script">Brief or script</label>
    <textarea id="edit-script" className="field-area" value={text} placeholder="Describe the short you want to make." onChange={event => onText(event.target.value)} />
    <div role="radiogroup" aria-label="What to do with the brief" className="plan-brief-ways">{ways.map(row => <button key={row.id} type="button" role="radio" aria-checked={way === row.id} disabled={row.off} onClick={() => setPicked(row.id)}><b>{row.name}</b><span>{row.line}</span></button>)}</div>
    {price}
    {waits ? <p role="status">{waits}</p> : null}
  </Sheet>;
}
