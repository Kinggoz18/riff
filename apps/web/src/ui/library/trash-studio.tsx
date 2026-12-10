"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { deployment } from "@/brand";
import { getJson, sendJson } from "@/settings/api";
import { ConfirmDialog } from "@/ui/dialog";
import { ErrorLine } from "@/ui/fields";
import { Card, EmptyState, useAppFrame } from "@/ui/kit";
import { PageControls, useCursorPages } from "@/ui/page-controls";
import { AssetDuration, AssetPicture } from "./asset-details";
import { assetsHref } from "./filters";
import { ASSET_PRIMARY, LibraryWorkspace } from "./library-workspace";

type TrashRow = {
  id: string;
  kind: "still" | "clip" | "audio";
  name: string;
  durationSec: number | null;
  width: number | null;
  height: number | null;
  hasPoster: boolean;
  bytes: number;
  trashedAt: string;
  daysLeft: number;
};

const KIND_LABEL: Record<TrashRow["kind"], string> = { still: "Still", clip: "Video", audio: "Sound" };
const daysWord = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;

/**
 * Assets, Trash: deleted files wait here for the deployment's days, out of every list and storage count. Each can be
 * restored, or removed for good at once; Empty trash removes them all.
 */
export function TrashStudio({ initialId }: { initialId: string | null }) {
  const router = useRouter();
  const { ready, update } = useAppFrame();
  const [items, setItems] = useState<TrashRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [error, setError] = useState<{ message: string; hint?: string } | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState(initialId);
  const [asking, setAsking] = useState<"empty" | "delete" | null>(null);
  const [busy, setBusy] = useState(false);
  const [running, setRunning] = useState<"restore" | "delete" | "empty" | null>(null);
  const { cursor, accept, page, hasPrev, hasNext, goPrev, goNext } = useCursorPages("");
  const request = useRef(0);

  const load = useCallback(async () => {
    const current = ++request.current;
    setLoading(true);
    try {
      const got = await getJson<{ items: TrashRow[]; nextCursor: string | null }>(`/api/library/trash${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`);
      if (current !== request.current) return;
      setFailed(!got.ok);
      if (got.ok) { setItems(got.data.items); accept(got.data.nextCursor); }
    } catch { if (current === request.current) setFailed(true); }
    finally { if (current === request.current) setLoading(false); }
  }, [cursor, accept]);
  useEffect(() => { void load(); return () => { request.current++; }; }, [load]);

  const selected = items.find(row => row.id === selectedId) ?? null;
  const selectedKey = selected?.id;
  useEffect(() => { if (ready && selectedKey) update({ inspector: true, tab: "settings" }, false); }, [ready, selectedKey, update]);

  function select(row: TrashRow) {
    setSelectedId(row.id);
    setError(null);
    setDone(null);
    update({ inspector: true, tab: "settings" }, false);
    router.replace(assetsHref("trash", { id: row.id }), { scroll: false });
  }

  function clearSelection() {
    setSelectedId(null);
    update({ inspector: false }, false);
    router.replace(assetsHref("trash"), { scroll: false });
  }

  async function act(action: "restore" | "delete" | "empty", id?: string): Promise<boolean> {
    if (busy) return false;
    setBusy(true); setRunning(action);
    setError(null);
    setDone(null);
    try {
      const got = await sendJson(`/api/library/trash/${action}`, "POST", id ? { id } : {});
      if (!got.ok) { setError({ message: got.message, hint: got.hint }); return false; }
      return true;
    } finally { setBusy(false); setRunning(null); }
  }

  async function restore(row: TrashRow) {
    if (!(await act("restore", row.id))) return;
    clearSelection();
    setDone(`${row.name} is back in Assets.`);
    await load();
    router.refresh();
  }

  async function deleteNow(row: TrashRow) {
    if (!(await act("delete", row.id))) return;
    setAsking(null);
    clearSelection();
    setDone(`${row.name} is deleted for good.`);
    await load();
    router.refresh();
  }

  async function empty() {
    if (!(await act("empty"))) return;
    setAsking(null);
    clearSelection();
    setDone("Trash is empty.");
    await load();
    router.refresh();
  }

  return <>
    <LibraryWorkspace filter="trash"
      primary={<button type="button" className={ASSET_PRIMARY} disabled={busy || (!loading && !items.length)} onClick={() => { if (items.length) setAsking("empty"); }}>Empty trash</button>}
      details={selected ? <div className="asset-details">
        {selected.kind === "audio" ? null : <div className="asset-preview"><AssetPicture key={selected.id} id={selected.id} video={selected.kind === "clip"} hasPoster={selected.hasPoster} trashed /></div>}
        <div className="asset-detail-title"><p>{selected.name}</p></div>
        <p className="label text-muted">{KIND_LABEL[selected.kind]}{selected.width && selected.height ? ` · ${selected.width} × ${selected.height}` : ""} <AssetDuration seconds={selected.durationSec} /></p>
        <p className="text-xs text-muted">Gone in {daysWord(selected.daysLeft)}. Restore it to use it again.</p>
        <div className="asset-detail-links">
          <button type="button" className="btn-outline cut label min-h-11 w-fit px-5 text-sm" disabled={busy} aria-busy={running === "restore" || undefined} onClick={() => void restore(selected)}>{running === "restore" ? "Restoring…" : "Restore"}</button>
          <button type="button" className="btn-quiet" disabled={busy} onClick={() => setAsking("delete")}>Delete now</button>
        </div>
      </div> : undefined}>
      <div className="eng-assets-note grid gap-1">
        <p className="text-xs text-muted">Files here are deleted for good after {daysWord(deployment.trashDays)}.</p>
        {done ? <p className="text-sm" role="status">{done}</p> : null}
      </div>
      {error ? <ErrorLine message={error.message} hint={error.hint} /> : null}
      {failed ? <EmptyState action={<button type="button" className="btn-quiet" onClick={() => void load()}>Try again</button>}>Trash could not be loaded.</EmptyState> : loading && !items.length ? <EmptyState><span role="status">Loading Trash…</span></EmptyState> : items.length ? <ul className="asset-grid" aria-label="Trash">
        {items.map(row => <li key={row.id} className="min-w-0">
          <Card name={row.name} label={`${row.name}, gone in ${daysWord(row.daysLeft)}`} selected={row.id === selectedId}
            picture={row.kind === "audio" ? <span className="asset-picture-placeholder" aria-hidden="true">Audio</span> : <AssetPicture key={row.id} id={row.id} video={row.kind === "clip"} hasPoster={row.hasPoster} trashed />}
            overlay={row.kind === "clip" || row.kind === "audio" ? <AssetDuration seconds={row.durationSec} /> : null}
            meta={<span className="whitespace-nowrap text-muted">{daysWord(row.daysLeft)} left</span>}
            onClick={() => select(row)} />
        </li>)}
      </ul> : <EmptyState>Trash is empty.</EmptyState>}
      {hasPrev || hasNext ? <PageControls page={page} hasPrev={hasPrev} hasNext={hasNext} busy={loading} onPrev={goPrev} onNext={goNext} /> : null}
    </LibraryWorkspace>
    {asking === "empty" ? <ConfirmDialog title="Empty Trash?" action={busy ? "Deleting…" : "Empty trash"} tone="danger" busy={busy} onCancel={() => setAsking(null)} onConfirm={() => void empty()}>
      <p>{hasNext ? "Every file in Trash is" : items.length === 1 ? "1 file is" : `${items.length} files are`} deleted for good. This can't be undone.</p>
    </ConfirmDialog> : null}
    {asking === "delete" && selected ? <ConfirmDialog title="Delete for good?" action={busy ? "Deleting…" : "Delete now"} tone="danger" busy={busy} onCancel={() => setAsking(null)} onConfirm={() => void deleteNow(selected)}>
      <p>{selected.name} is deleted for good. This can't be undone.</p>
    </ConfirmDialog> : null}
  </>;
}
