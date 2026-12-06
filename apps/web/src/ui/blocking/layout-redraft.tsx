"use client";

import { useState } from "react";
import { Sheet } from "@/ui/dialog";
import { PriceLine } from "@/ui/price-line";
import { useEstimate } from "@/ui/use-estimate";

/**
 * Redraft a layout from the words, with an optional note on what to change ("pillar closer to the left"). The button sits in
 * the canvas header beside Layout and Takes and opens a popup that says what it replaces and shows its price before anything is spent.
 */
export function LayoutRedraft({ disabled, onRedraft }: { disabled: boolean; onRedraft: (note: string) => void }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const estimate = useEstimate(open ? { kind: "plan", count: 1 } : null);
  const close = () => { setOpen(false); setNote(""); };
  return <>
    <button type="button" className="camera-chip" disabled={disabled} onClick={() => setOpen(true)} data-layout-redraft-open>Redraft layout</button>
    {open ? <Sheet title="Redraft layout" size="sm" onClose={close} footer={<>
      <button type="button" className="btn-quiet" onClick={close}>Cancel</button>
      <button type="submit" form="layout-redraft-form" className="btn-primary cut-sm btn-sized" disabled={disabled}>Redraft layout</button>
    </>}>
      <form id="layout-redraft-form" className="grid gap-2" data-layout-redraft onSubmit={(event) => { event.preventDefault(); onRedraft(note.trim()); close(); }}>
        <label htmlFor="layout-redraft-note" className="label">What should change? (optional)</label>
        <input id="layout-redraft-note" className="field w-full" maxLength={200} value={note} placeholder="Pillar closer to the left" onChange={(event) => setNote(event.target.value)} data-dialog-initial="" />
        <p className="text-muted">This replaces the current layout, including any edits you made.</p>
        <PriceLine estimate={estimate} compact />
      </form>
    </Sheet> : null}
  </>;
}
