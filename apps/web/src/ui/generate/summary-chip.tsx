"use client";

import type { Estimate } from "@riff/core";
import type { ReactNode } from "react";
import { Sheet } from "@/ui/dialog";
import { PriceLine } from "@/ui/price-line";

/** Same words, same seed, another model. The take lands in the strip so the two can be flipped between. */
export function CompareDialog({ open, onClose, models, estimate, freeLeft = null, canRun, busy, hint, onRun }: {
  open: boolean;
  onClose: () => void;
  models: ReactNode;
  estimate: Estimate | null;
  /** Free generations left, when the chosen model is a free one. */
  freeLeft?: number | null;
  canRun: boolean;
  busy: boolean;
  hint: string | null;
  onRun: () => void;
}) {
  if (!open) return null;
  return (
    <Sheet title="Compare models" size="md" onClose={onClose} footer={<>
      <button type="button" className="btn-quiet" data-dialog-initial="" onClick={onClose}>Cancel</button>
      <button type="button" className="btn-primary cut-sm btn-sized harness-go" disabled={!canRun || busy} onClick={onRun}>Let it rip</button>
    </>}>
      <p className="text-sm text-muted">Pick another model. Riff makes one more take with the same words and seed, so you can flip between the two.</p>
      {models}
      <PriceLine estimate={estimate} freeLeft={freeLeft} />
      {hint ? <p className="text-sm text-muted" role="status">{hint}</p> : null}
    </Sheet>
  );
}
