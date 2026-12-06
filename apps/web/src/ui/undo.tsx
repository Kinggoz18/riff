"use client";

import { useSyncExternalStore } from "react";
import { CloseIcon } from "./nav-icons";

/** One Undo at a time. A new change replaces the offer for the last one, as in most editors. */
type Offer = { id: number; message: string; undo: () => unknown };

const UNDO_MS = 8000;
let current: Offer | null = null;
let seq = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();
const publish = () => listeners.forEach(notify => notify());

function clear(id?: number) {
  if (id !== undefined && current?.id !== id) return;
  if (timer) clearTimeout(timer);
  timer = null;
  current = null;
  publish();
}

/**
 * Removing a cast member, rule or picture, Snap to beats, Draft it again, Apply to all shots, an aspect change and
 * Restore defaults run at once. This offers to write the previous value back for about eight seconds.
 */
export function offerUndo(message: string, undo: () => unknown) {
  if (timer) clearTimeout(timer);
  const id = ++seq;
  current = { id, message, undo };
  timer = setTimeout(() => clear(id), UNDO_MS);
  publish();
}

export function UndoToast() {
  const offer = useSyncExternalStore(notify => { listeners.add(notify); return () => { listeners.delete(notify); }; }, () => current, () => null);
  return (
    <div className="undo-region" role="status" aria-live="polite">
      {offer ? (
        <div className="undo-toast" key={offer.id}>
          <span>{offer.message}</span>
          <button type="button" className="btn-quiet undo-action" onClick={() => { const { undo, id } = offer; clear(id); void undo(); }}>Undo</button>
          <button type="button" className="kit-icon" aria-label="Dismiss" title="Dismiss" onClick={() => clear(offer.id)}><CloseIcon /></button>
        </div>
      ) : null}
    </div>
  );
}
