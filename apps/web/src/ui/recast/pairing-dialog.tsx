"use client";

import type { ReactNode } from "react";
import { Sheet } from "@/ui/dialog";
import { Select } from "@/ui/select";

export type PairingRow = { key: string; name: string; face: string | null; found: boolean };
export type PairingCast = { name: string; thumb: string | null };

/**
 * "Who becomes whom?", asked once before a Recast with two or more characters starts and before anything is paid for.
 * Each row is a person from the clip beside the character who replaces them: pictures, one question, one main
 * button. Two characters swap with one button; with more, each row picks its character and the two trade places.
 */
export function PairingDialog({ rows, cast, busy, price, onSwap, onConfirm, onCancel }: { rows: PairingRow[]; cast: PairingCast[]; busy: boolean; price?: ReactNode; onSwap: (a: number, b: number) => void; onConfirm: () => void; onCancel: () => void }) {
  const name = (index: number) => cast[index]?.name ?? rows[index]?.name ?? "Character";
  const missing = rows.map((row, index) => (row.found ? null : name(index))).filter((row): row is string => row !== null);
  return (
    <Sheet title="Who becomes whom?" size="sm" onClose={onCancel} footer={<>
      <button type="button" className="btn-quiet" data-dialog-initial="" disabled={busy} onClick={onCancel}>Cancel</button>
      <button type="button" className="btn-primary cut-sm btn-sized" disabled={busy} onClick={onConfirm}>Looks right</button>
    </>}>
      <div className="recast-pairing" data-recast-pairing-ask="" aria-busy={busy}>
        <p className="text-muted">Each person in your clip, and who they become.</p>
        <ul className="recast-pairing-rows">
          {rows.map((row, index) => (
            <li key={row.key} className="recast-pairing-row" data-recast-pairing-row={name(index)}>
              {row.face ? <img className="recast-pairing-pic" src={row.face} alt={`The person who becomes ${name(index)}`} /> : <span className="recast-pairing-pic recast-pairing-none" role="img" aria-label={row.found ? `The person who becomes ${name(index)}` : `No one found for ${name(index)}`}>?</span>}
              <span className="recast-pairing-arrow" aria-hidden="true">→</span>
              {cast[index]?.thumb ? <img className="recast-pairing-pic" src={cast[index]!.thumb!} alt="" /> : <span className="recast-pairing-pic recast-pairing-none" aria-hidden="true">{name(index).slice(0, 2)}</span>}
              {rows.length > 2 ? (
                <Select id={`recast-pairing-${index}`} ariaLabel={`Who this person becomes, now ${name(index)}`} value={String(index)} disabled={busy} options={rows.map((_, other) => ({ value: String(other), label: name(other) }))} onChange={value => { const other = Number(value); if (other !== index) onSwap(index, other); }} />
              ) : <span className="recast-pairing-name">{name(index)}</span>}
            </li>
          ))}
        </ul>
        {rows.length === 2 ? <button type="button" className="btn-outline cut label min-h-11 self-start px-4 text-xs" disabled={busy} onClick={() => onSwap(0, 1)}>{busy ? "Swapping…" : "Swap them"}</button> : null}
        {missing.length ? <p className="text-muted" data-recast-pairing-missing="">Riff could not find a person in the clip for {missing.join(" or ")}.</p> : null}
        {price}
      </div>
    </Sheet>
  );
}
