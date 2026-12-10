"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { getJson, sendJson } from "@/settings/api";
import { ConfirmDialog, Sheet } from "@/ui/dialog";
import { Menu } from "@/ui/kit/menu";
import { ErrorLine } from "@/ui/fields";
import { Card, EmptyState, useAppFrame } from "@/ui/kit";
import { PageControls, useCursorPages } from "@/ui/page-controls";
import { UploadStatus } from "@/ui/upload-status";
import { AssetActionsMenu } from "./asset-actions";
import { AssetDuration, AssetUses } from "./asset-details";
import { assetsHref } from "./filters";
import { ASSET_PRIMARY, LibraryWorkspace } from "./library-workspace";
import { postUpload } from "@/ui/upload-file";
import { deployment } from "@/brand";

type AudioRow = { id: string; name: string; durationSec: number | null; bytes: number; contentType: string; createdAt: string };

export function AudioStudio({ initialId, initialQuery }: { initialId: string | null; initialQuery: string }) {
  const router = useRouter();
  const { ready, update } = useAppFrame();
  const [items, setItems] = useState<AudioRow[]>([]);
  const [query, setQuery] = useState(initialQuery);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [error, setError] = useState<{ message: string; hint?: string } | null>(null);
  const [uploading, setUploading] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState(initialId);
  const [outsidePage, setOutsidePage] = useState<AudioRow | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const uploadingFile = useRef(false);
  const { cursor, accept, page, hasPrev, hasNext, goPrev, goNext } = useCursorPages(query.trim());
  const request = useRef(0);

  const load = useCallback(async () => {
    const current = ++request.current;
    const params = new URLSearchParams({ q: query.trim() });
    if (cursor) params.set("cursor", cursor);
    setLoading(true);
    try {
      const got = await getJson<{ items: AudioRow[]; nextCursor: string | null }>(`/api/library/audio?${params}`);
      if (current !== request.current) return;
      setFailed(!got.ok);
      if (got.ok) { setItems(got.data.items); accept(got.data.nextCursor); }
    } catch { if (current === request.current) setFailed(true); }
    finally { if (current === request.current) setLoading(false); }
  }, [query, cursor, accept]);
  useEffect(() => { void load(); return () => { request.current++; }; }, [load]);

  const onPage = items.find(row => row.id === selectedId);
  const selected = onPage ?? (outsidePage?.id === selectedId ? outsidePage : null);
  const selectedKey = selected?.id;
  useEffect(() => {
    if (!selectedId || onPage || loading) return;
    const controller = new AbortController();
    void getJson<AudioRow>(`/api/library/audio/${encodeURIComponent(selectedId)}`, { signal: controller.signal }).then(got => {
      if (!controller.signal.aborted) setOutsidePage(got.ok ? got.data : null);
    });
    return () => controller.abort();
  }, [selectedId, onPage, loading]);
  useEffect(() => { if (ready && selectedKey) update({ inspector: true, tab: "settings" }, false); }, [ready, selectedKey, update]);

  function select(row: AudioRow) {
    setSelectedId(row.id);
    setOutsidePage(row);
    setError(null);
    update({ inspector: true, tab: "settings" }, false);
    router.replace(assetsHref("audio", { id: row.id, q: query.trim() }), { scroll: false });
  }

  async function upload(file?: File) {
    if (!file || uploadingFile.current) return;
    uploadingFile.current = true;
    setUploading(`Uploading ${file.name}…`);
    setError(null);
    try {
      const res = await postUpload(file);
      const body = await res.json() as { message?: string; hint?: string };
      if (!res.ok) setError({ message: body.message ?? "The sound could not be saved.", hint: body.hint });
      else await load();
    } catch { setError({ message: "The sound could not be uploaded. Try again." }); }
    finally { uploadingFile.current = false; setUploading(null); }
  }

  async function rename() {
    if (!renaming || busy) return;
    setBusy(true);
    setError(null);
    try {
      const got = await sendJson<{ name: string }>(`/api/library/audio/${encodeURIComponent(renaming.id)}`, "PUT", { name: renaming.name });
      if (!got.ok) { setError({ message: got.message, hint: got.hint }); return; }
      setOutsidePage(row => row?.id === renaming.id ? { ...row, name: got.data.name } : row);
      setRenaming(null);
      await load();
    } finally { setBusy(false); }
  }

  async function remove(id: string) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const got = await sendJson(`/api/library/audio/${encodeURIComponent(id)}`, "DELETE");
      setConfirmId(null);
      if (!got.ok) { setError({ message: got.message, hint: got.hint }); return; }
      setSelectedId(null);
      setOutsidePage(null);
      update({ inspector: false }, false);
      router.replace(assetsHref("audio", { q: query.trim() }), { scroll: false });
      await load();
      // The Trash filter appears once Trash holds something.
      if (deployment.trashDays > 0) router.refresh();
    } finally { setBusy(false); }
  }

  return <>
    <LibraryWorkspace filter="audio" query={query} onQuery={setQuery} onSearch={() => router.replace(assetsHref("audio", { q: query.trim(), id: selectedId ?? undefined }), { scroll: false })}
      primary={<button type="button" className={ASSET_PRIMARY} disabled={Boolean(uploading)} onClick={() => fileRef.current?.click()}>Upload</button>}
      more={<Menu label="Asset tools" groups={[{ items: [{ label: "Refresh", onSelect: () => void load() }] }]} trigger={props => <button {...props} type="button" className="kit-icon" aria-label="Asset tools" title="Asset tools">⋯</button>} />}
      details={selected ? <div className="asset-details">
        <div className="asset-detail-title"><p>{selected.name}</p><AssetActionsMenu name={selected.name} onDelete={() => setConfirmId(selected.id)} /></div>
        <audio controls preload="none" src={`/api/media/${selected.id}`} className="w-full" aria-label={`Play ${selected.name}`} />
        <p className="font-mono text-muted"><AssetDuration seconds={selected.durationSec} /> · {(selected.bytes / 1024 / 1024).toFixed(1)} MB</p>
        <AssetUses ids={[selected.id]} />
        <div className="asset-detail-links"><button type="button" className="btn-quiet" onClick={() => setRenaming({ id: selected.id, name: selected.name })}>Rename</button><a className="btn-quiet" href={`/api/media/${selected.id}?download=1`}>Download</a></div>
      </div> : undefined}>
      <input type="file" ref={fileRef} hidden aria-label="Upload a sound" accept="audio/mpeg,audio/wav,audio/x-wav,audio/mp4,audio/x-m4a,audio/aac,.mp3,.wav,.m4a" onChange={event => { void upload(event.target.files?.[0]); event.target.value = ""; }} />
      <UploadStatus message={uploading} />
      {error ? <ErrorLine message={error.message} hint={error.hint} /> : null}
      {failed ? <EmptyState action={<button type="button" className="btn-quiet" onClick={() => void load()}>Try again</button>}>Sounds could not be loaded.</EmptyState> : loading && !items.length ? <EmptyState><span role="status">Loading sounds…</span></EmptyState> : items.length ? <ul className="asset-grid" aria-label="Sounds">
        {items.map(row => <li key={row.id}><Card name={row.name} selected={row.id === selectedId} picture={<span className="asset-picture-placeholder" aria-hidden="true">Audio</span>} overlay={<AssetDuration seconds={row.durationSec} />} onClick={() => select(row)} /></li>)}
      </ul> : <EmptyState>{query.trim() ? "No matches." : <><p>No sounds yet.</p><p>Add an MP3, WAV or M4A under 30 MB and 10 minutes.</p></>}</EmptyState>}
      {hasPrev || hasNext ? <PageControls page={page} hasPrev={hasPrev} hasNext={hasNext} busy={loading} onPrev={goPrev} onNext={goNext} /> : null}
    </LibraryWorkspace>
    {renaming ? <Sheet title="Rename sound" size="sm" onClose={() => setRenaming(null)} footer={<>
      <button type="button" className="btn-quiet" disabled={busy} onClick={() => setRenaming(null)}>Cancel</button>
      <button type="submit" form="audio-rename" className="btn-primary cut-sm btn-sized" disabled={!renaming.name.trim() || busy} aria-busy={busy || undefined}>{busy ? "Saving…" : "Save"}</button>
    </>}>
      <form id="audio-rename" className="grid gap-2" onSubmit={event => { event.preventDefault(); void rename(); }}>
        <label htmlFor="audio-name" className="label text-muted">Name</label>
        <input id="audio-name" className="field w-full" maxLength={80} value={renaming.name} onChange={event => setRenaming({ ...renaming, name: event.target.value })} data-dialog-initial="" />
        {error ? <ErrorLine message={error.message} hint={error.hint} /> : null}
      </form>
    </Sheet> : null}
    {confirmId && deployment.trashDays > 0 ? <ConfirmDialog title="Move to Trash?" action={busy ? "Moving…" : "Move to Trash"} busy={busy} onConfirm={() => void remove(confirmId)} onCancel={() => setConfirmId(null)}>
      <p>It stays in Trash for {deployment.trashDays} days and doesn't count toward your storage.</p>
    </ConfirmDialog> : confirmId ? <ConfirmDialog title="Delete this sound?" action="Delete" busyAction="Deleting…" tone="danger" busy={busy} onConfirm={() => void remove(confirmId)} onCancel={() => setConfirmId(null)}>
      <p>An edit that uses it will ask you to remove it from the sound track before it exports.</p>
    </ConfirmDialog> : null}
  </>;
}
