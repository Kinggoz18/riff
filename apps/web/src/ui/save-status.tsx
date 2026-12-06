"use client";
import { useEffect, useState, useSyncExternalStore } from "react";
import { ConfirmDialog } from "./dialog";
import type { OrderedSave } from "./ordered-save";

export function useSaveState<P extends object>(queue: OrderedSave<P>, previewing = false) {
  const state = useSyncExternalStore(queue.subscribe, queue.snapshot, queue.snapshot);
  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => { if (queue.dirty || previewing) { event.preventDefault(); event.returnValue = ""; } };
    let continuing: HTMLAnchorElement | null = null;
    let navigating = false;
    const beforeLink = (event: MouseEvent) => {
      const target = event.target;
      const anchor = target instanceof Element ? target.closest<HTMLAnchorElement>("a[href]") : null;
      if (!anchor || anchor === continuing || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || anchor.target || anchor.download || (!queue.dirty && !previewing)) return;
      const next = new URL(anchor.href, window.location.href);
      if (next.origin !== window.location.origin || (next.pathname === window.location.pathname && next.search === window.location.search)) return;
      event.preventDefault(); event.stopImmediatePropagation();
      if (navigating) return;
      if (previewing) return;
      navigating = true;
      void queue.flush().then(ok => {
        navigating = false;
        if (ok && anchor.isConnected) { continuing = anchor; anchor.click(); continuing = null; }
      });
    };
    document.addEventListener("click", beforeLink, true);
    window.addEventListener("beforeunload", beforeUnload);
    return () => { document.removeEventListener("click", beforeLink, true); window.removeEventListener("beforeunload", beforeUnload); };
  }, [queue, previewing]);
  return state;
}

export function SaveStatus<P extends object>({ queue, onReload, previewing = false }: { queue: OrderedSave<P>; previewing?: boolean; onReload?: () => Promise<unknown> | void }) {
  const state = useSaveState(queue, previewing);
  const [confirm, setConfirm] = useState(false);
  const [reloading, setReloading] = useState(false);
  async function reload(discard = false) {
    if (reloading) return;
    if (discard && !queue.discard()) return;
    setConfirm(false); setReloading(true);
    try { await onReload?.(); } finally { setReloading(false); }
  }
  return <div className="flex min-w-0 flex-wrap items-center gap-2 text-muted" data-save-state={previewing ? "dirty" : state}>
    <span role="status" className="kit-saved">{state === "saved" && !previewing && !reloading ? <i aria-hidden="true" /> : null}{reloading ? "Reloading…" : previewing ? "Unsaved changes" : state === "saved" ? "Saved" : state === "saving" ? "Saving…" : state === "dirty" ? "Unsaved changes" : "Save failed"}</span>
    {state === "failed" ? <><span role="alert">{queue.error} Your changes are still here.</span><button type="button" disabled={reloading} className="btn-outline cut min-h-11 px-3" onClick={() => void queue.flush(true)}>Save again</button>
      {onReload ? <><button type="button" disabled={reloading} className="btn-outline cut min-h-11 px-3" onClick={() => void reload()}>Reload edit</button><button type="button" disabled={reloading} className="btn-outline cut min-h-11 px-3" onClick={() => setConfirm(true)}>Discard unsaved changes</button></> : null}
    </> : null}
    {confirm ? <ConfirmDialog title="Discard unsaved changes?" action="Discard changes" tone="danger" onCancel={() => setConfirm(false)} onConfirm={() => void reload(true)}><p>Only edits waiting to save are removed.</p></ConfirmDialog> : null}
  </div>;
}
