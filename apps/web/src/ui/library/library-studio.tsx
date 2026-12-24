"use client";

import Link from "next/link";
import { TipLine } from "@/ui/engagement/engagement-ui";
import { useRouter } from "next/navigation";
import { useCallback, useDeferredValue, useEffect, useRef, useState } from "react";
import type { AssetProject } from "@riff/core";
import { assertLibraryImages, isRiffError, REFERENCE_KIND_LABELS, rosterCutout, type ReferenceKind } from "@riff/core";
import { deployment } from "@/brand";

import { getJson, sendJson } from "@/settings/api";
import { useModelRoster } from "@/settings/roster";
import { AddToEdit } from "@/ui/add-to-edit";
import { ConfirmDialog } from "@/ui/dialog";
import { Menu } from "@/ui/kit/menu";
import { ErrorLine, FieldLabel } from "@/ui/fields";
import { queueMotionOnly } from "@/ui/generate/handoff";
import { uploadImage } from "@/ui/image-upload";
import { Card, EmptyState, useAppFrame } from "@/ui/kit";
import { MediaActions } from "@/ui/media-actions";
import { MediaPreviewButton } from "@/ui/media-preview";
import { PageControls, useCursorPages } from "@/ui/page-controls";
import { UploadStatus } from "@/ui/upload-status";
import { AssetActionsMenu, CutoutDialog, ExportDialog, type AssetTile } from "./asset-actions";
import { AssetDuration, AssetPicture, AssetUses, ProjectAssetActions } from "./asset-details";
import { assetsHref, type AssetFilter } from "./filters";
import { ASSET_PRIMARY, LibraryWorkspace } from "./library-workspace";
import { postUpload } from "@/ui/upload-file";
import { downloadSelected, type DownloadItem } from "./download-selected";
import { FilmGroups, FilmHeader, filmRowName, filmRows, filmShow, groupOf, ProjectCards, type Film, type FilmShow } from "./project-assets";

/** Days a deleted file waits in Trash; 0 where deleting removes it at once. */
const TRASH_DAYS = deployment.trashDays;
const MAX_DOWNLOAD_FILES = deployment.bulkDownload.maxFiles;

export type LibraryRow = {
  id: string;
  kind: ReferenceKind;
  name: string;
  notes: string;
  assetIds: string[];
  tags?: string[];
  createdAt: string;
  updatedAt: string;
};

export type GeneratedRow = Omit<LibraryRow, "kind" | "tags"> & {
  kind: "still" | "clip";
  tags: string[];
  durationSec?: number | null;
  width?: number | null;
  height?: number | null;
  hasPoster?: boolean;
  source?: string;
};

type VisualRow = LibraryRow | GeneratedRow;
type AssetRow = VisualRow | { id: string; kind: "audio" | "avatar"; name: string; assetIds: string[]; durationSec?: number | null };
type MediaDetails = Pick<GeneratedRow, "id" | "name" | "createdAt" | "durationSec" | "width" | "height" | "source" | "hasPoster" | "tags"> & { kind: "image" | "video" };
const KINDS: ReferenceKind[] = ["character", "location", "style", "object"];
const blankReference = () => ({ name: "", kind: "character" as ReferenceKind, notes: "", assetIds: [] as string[] });
const isVisual = (row: AssetRow): row is VisualRow => row.kind !== "audio" && row.kind !== "avatar";
const isMedia = (row: VisualRow): row is GeneratedRow => row.kind === "still" || row.kind === "clip";
const labelFor = (row: AssetRow) => isVisual(row) && !isMedia(row) ? `${row.name} ${REFERENCE_KIND_LABELS[row.kind]}` : row.name;

function deletePath(row: VisualRow) {
  const id = encodeURIComponent(row.id);
  return isMedia(row) ? `/api/library/generated/${id}?includeUploads=1` : `/api/library/references/${id}`;
}

function referenceIssue(form: ReturnType<typeof blankReference>) {
  if (!form.name.trim() || form.name.trim().length > 80) return "Add a name of 80 characters or fewer.";
  if (form.notes.length > 2000) return "Use 2000 characters or fewer for notes.";
  try { assertLibraryImages(form.kind, form.assetIds.length); }
  catch (error) { return isRiffError(error) ? error.message : "Add images before saving."; }
  return null;
}

export function LibraryStudio({ filter, project = null, initialShow, initialId, initialNew, initialQuery }: { /** One film's files, opened from its card. */ project?: string | null; initialShow?: string; filter: Exclude<AssetFilter, "audio" | "cast" | "trash">; initialId: string | null; initialNew: boolean; initialQuery: string }) {
  const { ready: rosterReady, roster } = useModelRoster();
  const router = useRouter();
  const frame = useAppFrame();
  const uploadFile = useRef<HTMLInputElement>(null);
  const uploadLock = useRef(false);
  const [query, setQuery] = useState(initialQuery);
  const search = useDeferredValue(query.trim());
  const pager = useCursorPages(search);
  const [rows, setRows] = useState<AssetRow[]>([]);
  const [film, setFilm] = useState<Film | null>(null);
  const [show, setShow] = useState<FilmShow>(filmShow(initialShow));
  const [open, setOpen] = useState<string | null>(null);
  const [projects, setProjects] = useState<AssetProject[]>([]);
  // The address keeps the film and what is shown of it.
  const at = project ? { project, ...(show === "all" ? {} : { show }) } : {};
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [revision, reload] = useState(0);
  const [selectedId, setSelectedId] = useState(initialNew ? null : initialId);
  const [outsidePage, setOutsidePage] = useState<VisualRow | null>(null);
  const [creating, setCreating] = useState(initialNew);
  const [form, setForm] = useState(blankReference);
  const formIssue = referenceIssue(form);
  const [editId, setEditId] = useState<string | null>(null);
  const [uploading, setUploading] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<{ message: string; hint?: string } | null>(null);
  const [zipping, setZipping] = useState<{ state: "checking" | "saving"; files: number } | null>(null);
  const [exporting, setExporting] = useState<AssetTile | null>(null);
  const [cutting, setCutting] = useState<AssetTile | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<VisualRow[]>([]);
  const [confirm, setConfirm] = useState<VisualRow[] | null>(null);
  const refresh = useCallback(() => reload(value => value + 1), []);
  const { accept, cursor } = pager;

  useEffect(() => {
    if (project) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ filter, q: search });
    if (cursor) params.set("cursor", cursor);
    setLoading(true);
    void getJson<{ items: AssetRow[]; nextCursor: string | null }>(`/api/library/collection?${params}`, { signal: controller.signal }).then(got => {
      if (controller.signal.aborted) return;
      setLoadError(!got.ok);
      if (got.ok) { setRows(got.data.items); accept(got.data.nextCursor); }
      setLoading(false);
    }).catch(() => { if (!controller.signal.aborted) { setLoadError(true); setLoading(false); } });
    return () => controller.abort();
  }, [filter, project, search, cursor, revision, accept]);

  // A film's files are read together: they are grouped, not paged.
  const linked = useRef(initialId);
  useEffect(() => {
    if (!project) return;
    const controller = new AbortController();
    setLoading(true);
    void getJson<Film>(`/api/library/projects/${encodeURIComponent(project)}`, { signal: controller.signal }).then(got => {
      if (controller.signal.aborted) return;
      setLoadError(!got.ok);
      if (got.ok) { setFilm(got.data); setRows(got.data.items); if (linked.current) { setOpen(groupOf(got.data, linked.current)); linked.current = null; } }
      setLoading(false);
    }).catch(() => { if (!controller.signal.aborted) { setLoadError(true); setLoading(false); } });
    return () => controller.abort();
  }, [project, revision]);
  const home = filter === "all" && !project;
  useEffect(() => {
    if (!home) return;
    const controller = new AbortController();
    void getJson<{ items: AssetProject[] }>("/api/library/projects", { signal: controller.signal }).then(got => { if (!controller.signal.aborted && got.ok) setProjects(got.data.items); }).catch(() => undefined);
    return () => controller.abort();
  }, [home, revision]);

  const onPage = rows.find(row => row.id === selectedId);
  useEffect(() => {
    if (!selectedId || onPage || creating || loading) return;
    const controller = new AbortController();
    const endpoint = selectedId.startsWith("ref_") ? "references" : "generated";
    const path = `/api/library/${endpoint}/${encodeURIComponent(selectedId)}`;
    const options = { signal: controller.signal };
    if (endpoint === "references") {
      void getJson<LibraryRow>(path, options).then(got => { if (!controller.signal.aborted) setOutsidePage(got.ok ? got.data : null); });
    } else {
      void getJson<MediaDetails>(path, options).then(got => {
        if (controller.signal.aborted) return;
        const row = got.ok ? got.data : null;
        setOutsidePage(row ? { ...row, kind: row.kind === "video" ? "clip" : "still", assetIds: [row.id], updatedAt: row.createdAt, notes: "" } : null);
      });
    }
    return () => controller.abort();
  }, [selectedId, onPage, creating, loading]);

  const candidate = onPage ?? (outsidePage?.id === selectedId ? outsidePage : null);
  const selected = candidate && isVisual(candidate) ? candidate : null;
  const selectedKey = selected?.id;
  const { ready, update } = frame;
  useEffect(() => {
    if (selectedKey && !creating && ready) update({ inspector: true, tab: "settings" }, false);
  }, [selectedKey, creating, ready, update]);

  const gridHref = assetsHref(filter, { ...at, q: search });
  function closeSelection() {
    setSelectedId(null);
    update({ inspector: false }, false);
  }
  function goGrid() {
    setCreating(false);
    setEditId(null);
    setError(null);
    closeSelection();
    router.replace(gridHref, { scroll: false });
  }
  function goRow(row: AssetRow) {
    setCreating(false);
    setError(null);
    if (!isVisual(row)) {
      router.push(assetsHref(row.kind === "audio" ? "audio" : "cast", { id: row.id }));
      return;
    }
    setSelectedId(row.id);
    setOutsidePage(row);
    update({ inspector: true, tab: "settings" }, false);
    router.replace(assetsHref(filter, { ...at, q: search, id: row.id }), { scroll: false });
  }
  function goNew(reference?: LibraryRow) {
    closeSelection();
    setError(null);
    setEditId(reference?.id ?? null);
    setForm(reference ? { name: reference.name, kind: reference.kind, notes: reference.notes, assetIds: reference.assetIds } : blankReference());
    setCreating(true);
    if (!reference) router.replace(assetsHref(filter, { new: "1", q: search }), { scroll: false });
  }
  function changeQuery(value: string) {
    setQuery(value);
    setPicked([]);
    setSelecting(false);
  }
  function commitSearch() {
    router.replace(assetsHref(filter, { ...at, q: query.trim(), id: selectedId ?? undefined }), { scroll: false });
  }

  async function addImages(list: FileList | null) {
    if (!list?.length || uploadLock.current) return;
    uploadLock.current = true;
    setBusy(true);
    setError(null);
    try {
      for (const [index, file] of [...list].entries()) {
        setUploading(`Uploading ${index + 1} of ${list.length} · ${file.name}`);
        const result = await uploadImage(file);
        if (!result.ok) { setError({ message: result.message, hint: result.hint }); return; }
        setForm(current => ({ ...current, assetIds: [...current.assetIds, result.assetId] }));
      }
    } finally { setBusy(false); setUploading(null); uploadLock.current = false; }
  }

  async function saveReference() {
    if (formIssue || busy) return;
    setBusy(true); setSaving(true);
    setError(null);
    const path = `/api/library/references${editId ? `/${encodeURIComponent(editId)}` : ""}`;
    try {
      const got = await sendJson<LibraryRow>(path, editId ? "PUT" : "POST", form);
      if (!got.ok) { setError({ message: got.message, hint: got.hint }); return; }
      goRow(got.data);
      refresh();
    } finally { setBusy(false); setSaving(false); }
  }

  async function uploadMedia(file?: File) {
    if (!file || uploadLock.current) return;
    uploadLock.current = true;
    setError(null);
    setUploading(`Uploading ${file.name}…`);
    try {
      const response = await postUpload(file);
      const result = await response.json() as { assetId?: string; message?: string; hint?: string };
      if (!response.ok || !result.assetId) { setError({ message: result.message ?? "The file could not be uploaded.", hint: result.hint }); return; }
      const kind = file.type.startsWith("audio/") ? "audio" : file.type.startsWith("video/") ? "video" : "stills";
      const name = file.name.replace(/\.[^.]+$/, "").slice(0, 80);
      if (name && kind !== "audio") await sendJson(`/api/library/generated/${encodeURIComponent(result.assetId)}`, "PUT", { name });
      if (kind === filter || filter === "all" && kind !== "audio") {
        setSelectedId(result.assetId);
        router.replace(assetsHref(filter, { id: result.assetId }), { scroll: false });
        refresh();
      } else router.push(assetsHref(kind, { id: result.assetId }));
    } catch { setError({ message: "The file could not be uploaded. Try again." }); }
    finally { setUploading(null); uploadLock.current = false; }
  }

  function togglePick(row: VisualRow) {
    setPicked(current => current.some(item => item.id === row.id) ? current.filter(item => item.id !== row.id) : [...current, row]);
  }
  function leaveSelection() { setSelecting(false); setPicked([]); }
  const downloadItems: DownloadItem[] = picked.flatMap(row => isMedia(row) ? [{ id: row.id, name: row.name }] : row.assetIds.map(id => ({ id, name: row.name })));
  const tooMany = downloadItems.length > MAX_DOWNLOAD_FILES;
  async function downloadPicked() {
    setError(null);
    const files = downloadItems.length;
    const outcome = await downloadSelected(downloadItems, state => setZipping(state ? { state, files } : null));
    if (!outcome.ok) setError({ message: outcome.message, hint: outcome.hint });
  }
  async function deleteItems() {
    if (!confirm?.length || busy) return;
    setBusy(true);
    setError(null);
    const failed: VisualRow[] = [];
    try {
      for (const row of confirm) {
        const got = await sendJson(deletePath(row), "DELETE");
        if (!got.ok) { failed.push(row); setError({ message: got.message, hint: got.hint }); }
      }
      if (confirm.some(row => row.id === selectedId) && !failed.some(row => row.id === selectedId)) goGrid();
      setConfirm(null);
      setPicked(failed);
      if (!failed.length) leaveSelection();
      refresh();
      // The Trash filter appears once Trash holds something.
      if (TRASH_DAYS > 0 && confirm.some(isMedia)) router.refresh();
    } finally { setBusy(false); }
  }

  const listed: AssetRow[] = film ? filmRows(film, show, search) : rows;
  const eligible = listed.filter(isVisual);
  const shown = selecting ? eligible : listed;
  // A film's files stand grouped until they are narrowed, searched or picked from.
  const grouped = film && show === "all" && !search && !selecting;
  const cards = home && !search && !selecting && pager.page === 1 ? projects : [];
  function changeShow(next: FilmShow) { setShow(next); setPicked([]); router.replace(assetsHref(filter, { project: project!, ...(next === "all" ? {} : { show: next }), q: search }), { scroll: false }); }
  const pickedIds = new Set(picked.map(row => row.id));
  const allPicked = eligible.length > 0 && eligible.every(row => pickedIds.has(row.id));
  // Clips have only the model way to remove a background: where the service offers no model for it, the action is not shown.
  const clipCutout = rosterReady && rosterCutout(roster, "video") !== null;
  const tile: AssetTile | null = selected?.assetIds[0] ? { assetId: selected.assetIds[0], name: selected.name, kind: selected.kind === "clip" ? "video" : "image", ...(!isMedia(selected) ? { referenceId: selected.id } : {}) } : null;
  const deleteNoun = confirm?.length === 1 ? (confirm[0]?.kind === "clip" ? "clip" : confirm[0]?.kind === "still" ? "still" : "reference") : null;
  const primary = project ? <Link className="btn-outline cut label min-h-11 px-4 inline-flex items-center" href={`/planner?project=${encodeURIComponent(project)}`}><span className="asset-wide-label">Open in&nbsp;</span>Planner</Link> : creating ? <button type="button" className={ASSET_PRIMARY} disabled={busy || Boolean(formIssue)} aria-busy={saving || undefined} onClick={() => void saveReference()}>{saving ? "Saving…" : "Save"}</button> : filter === "all"
    ? <Menu label="Upload" groups={[{ items: [{ label: "Choose media", onSelect: () => uploadFile.current?.click() }, { label: "New reference", onSelect: () => goNew() }] }]} trigger={props => <button {...props} type="button" className={ASSET_PRIMARY} disabled={Boolean(uploading)}>Upload</button>} />
    : <button type="button" className={ASSET_PRIMARY} disabled={Boolean(uploading)} onClick={() => filter === "references" ? goNew() : uploadFile.current?.click()}>Upload</button>;

  return <>
    <LibraryWorkspace filter={filter} form={creating} query={query} onQuery={creating ? undefined : changeQuery} onSearch={commitSearch} primary={primary}
      views={project ? <FilmHeader title={film?.project.title ?? ""} show={show} onShow={changeShow} /> : undefined} below={project ? <FilmHeader narrow title="" show={show} onShow={changeShow} /> : undefined}
      more={!creating ? <Menu label="Asset tools" groups={[{ items: [{ label: "Select items", disabled: eligible.length ? null : "Nothing here can be selected.", onSelect: () => { closeSelection(); setSelecting(true); } }, { label: "Refresh", onSelect: refresh }] }]} trigger={props => <button {...props} type="button" className="kit-icon" aria-label="Asset tools" title="Asset tools">⋯</button>} /> : null}
      details={selected && !creating ? <div className="asset-details">
        {tile ? <MediaPreviewButton assetId={tile.assetId} kind={tile.kind} name={selected.name} className="asset-preview"><AssetPicture key={tile.assetId} id={tile.assetId} video={tile.kind === "video"} hasPoster={isMedia(selected) ? selected.hasPoster : true} /></MediaPreviewButton> : null}
        <div className="asset-detail-title"><p>{film && isMedia(selected) ? filmRowName(film, film.items.find(row => row.id === selected.id) ?? selected) : selected.name}</p><AssetActionsMenu name={selected.name} onDelete={() => setConfirm([selected])} onExport={tile ? () => setExporting(tile) : undefined} onRemoveBackground={tile && (tile.kind !== "video" || clipCutout) ? () => setCutting(tile) : undefined} /></div>
        {isMedia(selected) ? <MediaActions key={selected.id} assetId={selected.id} kind={selected.kind === "clip" ? "video" : "image"} initialName={selected.name} preview={false} onRenamed={name => {
          setRows(current => current.map(row => row.id === selected.id ? { ...row, name } : row));
          setFilm(current => current && { ...current, items: current.items.map(row => row.id === selected.id ? { ...row, name, named: true } : row) });
          setOutsidePage({ ...selected, name });
        }} /> : <button type="button" className="btn-quiet justify-self-start min-h-11" onClick={() => goNew(selected)}>Edit reference</button>}
        <p className="label text-muted">{isMedia(selected) ? selected.kind === "clip" ? "Video" : "Still" : REFERENCE_KIND_LABELS[selected.kind]} {isMedia(selected) && selected.width && selected.height ? ` · ${selected.width} × ${selected.height}` : ""} {isMedia(selected) ? <AssetDuration seconds={selected.durationSec} /> : null}</p>
        {selected.notes ? <p>{selected.notes}</p> : null}
        {selected.tags?.length ? <ul className="asset-tags" aria-label="Tags">{selected.tags.map(tag => <li key={tag}>{tag}</li>)}</ul> : null}
        {selected.assetIds.length > 1 ? <ul className="asset-views" aria-label="Reference pictures">{selected.assetIds.slice(1).map(id => <li key={id}><MediaPreviewButton assetId={id} name={selected.name} className="asset-preview"><AssetPicture id={id} /></MediaPreviewButton></li>)}</ul> : null}
        <AssetUses ids={[selected.id, ...selected.assetIds.filter(id => id !== selected.id)]} />
        <div className="asset-detail-links">
          {tile?.kind === "image" ? <ProjectAssetActions key={selected.id} name={selected.name} id={selected.id} source={isMedia(selected) ? "asset" : "reference"} assetIds={selected.assetIds} notes={selected.notes} product={selected.kind === "object"} /> : null}
          {isMedia(selected) ? selected.kind === "clip" ? <>
            <button type="button" className="btn-quiet" onClick={() => { queueMotionOnly(selected.id, selected.name); router.push("/generate?section=motion"); }}>Use in Create</button>
            <AddToEdit key={selected.id} assetId={selected.id} disabled={busy} />
          </> : <Link className="btn-quiet" href={`/generate?output=still&section=look&refAsset=${encodeURIComponent(selected.id)}`}>Use in Create</Link> : <>
            <Link className="btn-quiet" href={`/generate?output=still&ref=${encodeURIComponent(selected.id)}`}>Make a still</Link>
            <Link className="btn-quiet" href={`/generate?output=still&section=look&use=edit&ref=${encodeURIComponent(selected.id)}`}>Make a view</Link>
          </>}
          {tile ? <a className="btn-quiet" href={`/api/media/${tile.assetId}?download=1`}>Download</a> : null}
        </div>
      </div> : undefined}>
      {creating ? <ReferenceForm form={form} setForm={setForm} issue={formIssue} onFiles={addImages} onSave={saveReference} onCancel={goGrid} busy={busy} uploading={uploading} error={error} editing={Boolean(editId)} /> : <>
        <input type="file" ref={uploadFile} hidden aria-label="Upload media" accept={filter === "video" ? "video/mp4,video/quicktime,video/webm" : filter === "stills" ? "image/png,image/jpeg,image/webp" : "image/png,image/jpeg,image/webp,video/mp4,video/quicktime,video/webm,audio/mpeg,audio/wav,audio/mp4,.m4a"} onChange={event => { void uploadMedia(event.target.files?.[0]); event.target.value = ""; }} />
        <UploadStatus message={uploading ?? (zipping ? zipping.state === "checking" ? "Getting your download ready…" : `Downloading ${zipping.files} ${zipping.files === 1 ? "file" : "files"} as a zip. You can keep working.` : null)} />
        {error ? <ErrorLine message={error.message} hint={error.hint} /> : null}
        <TipLine tipKey="storage" className="eng-assets-note" />
        {selecting ? <div className="asset-bulk" role="group" aria-label="Asset selection"><p role="status">{picked.length} selected</p><button type="button" className="btn-quiet" onClick={() => setPicked(current => allPicked ? current.filter(row => !eligible.some(item => item.id === row.id)) : [...current.filter(row => !eligible.some(item => item.id === row.id)), ...eligible])}>{allPicked ? "Clear selection" : "Select page"}</button><button type="button" className="btn-quiet" disabled={!picked.length || tooMany || Boolean(zipping)} onClick={() => void downloadPicked()}>{tooMany ? `Pick ${MAX_DOWNLOAD_FILES} or fewer to download` : "Download selected"}</button><button type="button" className="btn-quiet" disabled={!picked.length || busy} onClick={() => setConfirm(picked)}>Delete selected</button><button type="button" className="btn-quiet" onClick={leaveSelection}>Cancel</button></div> : null}
        {loadError ? <EmptyState action={<button type="button" className="btn-quiet" onClick={refresh}>Try again</button>}>Assets could not be loaded.</EmptyState> : loading && !rows.length ? <EmptyState><span role="status">Loading assets…</span></EmptyState> : grouped && film.items.length ? <FilmGroups film={film} open={open} onOpen={setOpen} selectedId={selectedId} onSelect={goRow} /> : shown.length || cards.length ? <>{cards.length ? <ProjectCards projects={cards} /> : null}{shown.length ? <section className="asset-section" aria-label={cards.length ? undefined : "Assets"} aria-labelledby={cards.length ? "asset-loose" : undefined}>{cards.length ? <h2 id="asset-loose">Not in a project <span>Made in Create, or uploaded</span></h2> : null}<ul className="asset-grid" aria-label="Assets">
          {shown.map(row => <li key={row.id} className="min-w-0">
            <Card name={film && isVisual(row) ? filmRowName(film, row as Film["items"][number]) : row.name} label={film && isVisual(row) ? filmRowName(film, row as Film["items"][number]) : labelFor(row)} selected={selecting ? pickedIds.has(row.id) : row.id === selectedId} picture={row.kind === "audio" ? <span className="asset-picture-placeholder" aria-hidden="true">Audio</span> : <AssetPicture key={row.assetIds[0]} id={row.assetIds[0]} video={row.kind === "clip"} hasPoster={row.kind === "clip" ? row.hasPoster : true} />} overlay={row.kind === "clip" || row.kind === "audio" ? <AssetDuration seconds={row.durationSec} /> : null} onClick={() => selecting ? isVisual(row) && togglePick(row) : goRow(row)} />
          </li>)}
        </ul></section> : null}</> : <EmptyState>
          {search ? "No matches." : project ? show === "all" ? "This project has no files yet." : "Nothing of this kind yet." : filter === "references" ? <><p>No references yet.</p><p>Add a character, a place, or a style pack.</p></> : filter === "video" ? "No videos yet." : filter === "stills" ? "No stills yet." : "No assets yet."}
        </EmptyState>}
        {!loadError && (pager.hasPrev || pager.hasNext) ? <PageControls page={pager.page} hasPrev={pager.hasPrev} hasNext={pager.hasNext} busy={loading} onPrev={pager.goPrev} onNext={pager.goNext} /> : null}
      </>}
    </LibraryWorkspace>
    {exporting ? <ExportDialog asset={exporting} onClose={() => setExporting(null)} /> : null}
    {cutting ? <CutoutDialog asset={cutting} onClose={() => setCutting(null)} onSaved={refresh} /> : null}
    {confirm && TRASH_DAYS > 0 && confirm.every(isMedia) ? <ConfirmDialog title={confirm.length === 1 ? "Move to Trash?" : `Move ${confirm.length} items to Trash?`} action={busy ? "Moving…" : "Move to Trash"} busy={busy} onConfirm={() => void deleteItems()} onCancel={() => setConfirm(null)}>
      <p className="text-muted">{confirm.length === 1 ? "It stays" : "They stay"} in Trash for {TRASH_DAYS} days and {confirm.length === 1 ? "doesn't" : "don't"} count toward your storage.</p>
    </ConfirmDialog> : confirm ? <ConfirmDialog title={deleteNoun ? `Delete this ${deleteNoun}?` : `Delete ${confirm.length} items?`} action={busy ? "Deleting…" : "Delete"} tone="danger" busy={busy} onConfirm={() => void deleteItems()} onCancel={() => setConfirm(null)}>
      <p className="text-muted">{TRASH_DAYS > 0 && confirm.some(isMedia) ? `Pictures and clips go to Trash for ${TRASH_DAYS} days. ` : ""}Existing takes keep their saved inputs. Project links to deleted media may need updating.</p>
    </ConfirmDialog> : null}
  </>;
}

function ReferenceForm({ form, setForm, issue, onFiles, onSave, onCancel, busy, uploading, error, editing }: {
  form: ReturnType<typeof blankReference>;
  setForm: React.Dispatch<React.SetStateAction<ReturnType<typeof blankReference>>>;
  issue: string | null;
  onFiles: (files: FileList | null) => Promise<void>;
  onSave: () => Promise<void>;
  onCancel: () => void;
  busy: boolean;
  uploading: string | null;
  error: { message: string; hint?: string } | null;
  editing: boolean;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  return <form className="asset-form" onSubmit={event => { event.preventDefault(); if (!issue) void onSave(); }}>
    <h2 className="text-sm font-semibold">{editing ? "Edit reference" : "New reference"}</h2>
    <div><FieldLabel htmlFor="ref-name">Name</FieldLabel><input id="ref-name" className="field w-full" value={form.name} maxLength={80} onChange={event => setForm(current => ({ ...current, name: event.target.value }))} /></div>
    <div><p className="label text-muted">Kind</p><div className="kit-view-switch" role="tablist" aria-label="Kind">{KINDS.map(kind => <button key={kind} type="button" role="tab" aria-selected={form.kind === kind} onClick={() => setForm(current => ({ ...current, kind }))}>{REFERENCE_KIND_LABELS[kind]}</button>)}</div></div>
    <div><FieldLabel htmlFor="ref-notes">Notes</FieldLabel><textarea id="ref-notes" className="field-area w-full font-mono" rows={4} maxLength={2000} value={form.notes} onChange={event => setForm(current => ({ ...current, notes: event.target.value }))} /></div>
    <div>
      <input type="file" ref={fileRef} className="sr-only" aria-label="Reference images" accept="image/png,image/jpeg,image/webp" multiple onChange={event => { void onFiles(event.target.files); event.target.value = ""; }} />
      <button type="button" className="btn-outline min-h-11 px-4" disabled={busy} onClick={() => fileRef.current?.click()}>Add images</button>
      <p className="text-muted">PNG, JPEG or WebP · under 20 MB each. {form.kind === "style" ? "3 to 7 images per style pack." : "1 to 12 images per reference."}</p>
      <UploadStatus message={uploading} />
    </div>
    {form.assetIds.length ? <ul className="asset-views" aria-label="Reference pictures">{form.assetIds.map(id => <li key={id}>
      <MediaPreviewButton assetId={id} name="Reference picture" className="asset-preview"><AssetPicture id={id} /></MediaPreviewButton>
      <button type="button" className="btn-quiet" disabled={busy} onClick={() => setForm(current => ({ ...current, assetIds: current.assetIds.filter(asset => asset !== id) }))}>Remove</button>
    </li>)}</ul> : null}
    {issue ? <p role="status" className="text-muted">{issue}</p> : null}
    {error ? <ErrorLine message={error.message} hint={error.hint} /> : null}
    <button type="button" className="btn-quiet justify-self-start" onClick={onCancel}>Cancel</button>
  </form>;
}
