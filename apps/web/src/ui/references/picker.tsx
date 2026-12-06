"use client";

import { Dialog } from "../dialog";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import {
  defaultRoleForKind,
  isStartFrameType,
  REFERENCE_KIND_LABELS,
  REFERENCE_ROLE_LABELS,
  START_FRAME_MAX_BYTES,
  type ReferenceKind,
  type ReferenceRole,
  type ReferenceUse,
} from "@riff/core";
import { MediaPreviewButton } from "@/ui/media-preview";
import { UploadStatus } from "@/ui/upload-status";
import { FieldLabel } from "@/ui/fields";
import { Select } from "@/ui/select";
import type { LibraryRow } from "@/ui/library/library-studio";
import type { AvatarRow } from "@/ui/library/avatars-studio";
import { fetchAllPages } from "@/settings/fetch-pages";
import { getJson } from "@/settings/api";

const PAGE = 50;
type RefPage = { items: LibraryRow[]; nextCursor: string | null };
const refsPath = (q: string, cursor?: string) => `/api/library/references?limit=${PAGE}${q ? `&q=${encodeURIComponent(q)}` : ""}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;

const ROLE_OPTIONS = (Object.keys(REFERENCE_ROLE_LABELS) as ReferenceRole[]).map((value) => ({
  value,
  label: REFERENCE_ROLE_LABELS[value],
}));

type Tab = "library" | "uploads" | "avatars";

type Chosen = {
  use: ReferenceUse;
  name: string;
  kind: ReferenceKind | "upload" | "avatar";
  imageCount: number;
};

function imageCountOf(row: Chosen): number {
  return Math.max(1, row.imageCount);
}

export function Picker({
  open,
  modelCap,
  initial,
  onUse,
  onClose,
  startRole = "identity",
}: {
  open: boolean;
  modelCap: number;
  initial: ReferenceUse[];
  /** The role a picture picked by upload or from the stills made here starts with: Product for a product slot. */
  startRole?: ReferenceRole;
  onUse: (next: ReferenceUse[]) => void;
  onClose: () => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const initialRef = useRef(initial);
  initialRef.current = initial;
  const [tab, setTab] = useState<Tab>("library");
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<LibraryRow[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [moreBusy, setMoreBusy] = useState(false);
  const [avatars, setAvatars] = useState<AvatarRow[]>([]);
  const [loadErr, setLoadErr] = useState(false);
  const [chosen, setChosen] = useState<Chosen[]>([]);
  const [uploads, setUploads] = useState<Array<{ id: string; name: string; fingerprint?: string }>>([]);
  // Stills made in the app (a Create picture, a Planner still) are offered beside uploads: no download and upload again.
  const [stills, setStills] = useState<Array<{ id: string; name: string }>>([]);
  useEffect(() => {
    if (!open) return;
    let live = true;
    void getJson<{ items: Array<{ id: string; kind: string; name: string; assetIds: string[] }> }>("/api/library/collection?filter=stills&q=").then((got) => {
      if (live && got.ok) setStills(got.data.items.filter((row) => row.kind === "still" && row.assetIds[0]).map((row) => ({ id: row.assetIds[0]!, name: row.name || "Still" })));
    });
    return () => { live = false; };
  }, [open]);
  const [capMsg, setCapMsg] = useState(false);
  const [frontOnly, setFrontOnly] = useState(false);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState<string | null>(null);
  const uploadRequest = useRef<AbortController | null>(null);
  useEffect(() => () => uploadRequest.current?.abort(), []);
  const [fileErr, setFileErr] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setLoadErr(false);
    setTab("library");
    setQuery("");
    setCapMsg(false);
    setFrontOnly(false);
    setFileErr(null);
    void Promise.all([
      getJson<RefPage>(refsPath("")),
      fetchAllPages<AvatarRow>("/api/library/avatars"),
    ]).then(async ([refs, avs]) => {
      if (cancelled) return;
      if (!refs.ok) {
        setLoading(false);
        setLoadErr(true);
        setRows([]);
        setNextCursor(null);
        setAvatars([]);
        return;
      }
      setLoadErr(false);
      setRows(refs.data.items);
      setNextCursor(refs.data.nextCursor);
      const avatarItems = avs.ok ? avs.items : [];
      setAvatars(avatarItems);
      // Chosen references that are not on the first page are looked up by id, so names and image counts stay right.
      const known = new Map<string, LibraryRow>(refs.data.items.map((r) => [r.id, r]));
      const missing = initialRef.current.filter((use) => use.source.type === "reference" && !known.has(use.source.id));
      await Promise.all(missing.map(async (use) => {
        const got = await getJson<LibraryRow>(`/api/library/references/${encodeURIComponent(use.source.id)}`);
        if (got.ok) known.set(use.source.id, got.data);
      }));
      if (cancelled) return;
      setLoading(false);
      const next: Chosen[] = initialRef.current.map((use) => {
        if (use.source.type === "reference") {
          const row = known.get(use.source.id);
          return {
            use,
            name: row?.name ?? "Missing reference",
            kind: row?.kind ?? "character",
            imageCount: row?.assetIds.length ?? 1,
          };
        }
        if (use.source.type === "avatar") {
          const row = avatarItems.find((r) => r.id === use.source.id);
          const count = row ? (row.locked ? Math.max(1, row.views.filter((v) => v.assetId).length) : 1) : 1;
          return { use, name: row?.name ?? "Missing reference", kind: "avatar", imageCount: count };
        }
        return { use, name: "Upload", kind: "upload", imageCount: 1 };
      });
      setChosen(next);
      setUploads(prev => {
        const missingUploads = next.filter(row => row.use.source.type === "asset" && !prev.some(up => up.id === row.use.source.id));
        return [...prev, ...missingUploads.map(row => ({ id: row.use.source.id, name: row.name }))];
      });
    });
    return () => { cancelled = true; uploadRequest.current?.abort(); };
  }, [open]);


  const filtered = rows;
  const firstSearch = useRef(true);
  useEffect(() => {
    if (!open) { firstSearch.current = true; return; }
    if (firstSearch.current) { firstSearch.current = false; return; }
    const q = query.trim();
    const timer = setTimeout(() => {
      void getJson<RefPage>(refsPath(q)).then((got) => {
        if (!got.ok) return;
        setRows(got.data.items);
        setNextCursor(got.data.nextCursor);
      });
    }, 250);
    return () => clearTimeout(timer);
  }, [query, open]);

  function loadMore() {
    if (!nextCursor || moreBusy) return;
    setMoreBusy(true);
    void getJson<RefPage>(refsPath(query.trim(), nextCursor)).then((got) => {
      setMoreBusy(false);
      if (!got.ok) return;
      setRows((prev) => [...prev, ...got.data.items.filter((item) => !prev.some((row) => row.id === item.id))]);
      setNextCursor(got.data.nextCursor);
    });
  }

  const filteredAvatars = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return avatars;
    return avatars.filter((r) => r.name.toLowerCase().includes(q));
  }, [query, avatars]);

  const hasAvatars = chosen.some(row => row.use.source.type === "avatar");
  // Avatars keep their own look, so with one chosen no other picture can be a style.
  const restyles = (role: ReferenceRole) => role === "style" || role === "colour";
  const styleWithAvatar = hasAvatars && chosen.some(row => row.use.source.type !== "avatar" && restyles(row.use.role));

  const usedImages = chosen.reduce((n, row) => n + imageCountOf(row), 0);

  function tryAdd(row: Chosen) {
    if (row.kind === "avatar" && chosen.some(c => restyles(c.use.role))) return;
    if (row.kind !== "avatar" && hasAvatars && restyles(row.use.role)) row = { ...row, use: { ...row.use, role: "scene" } };
    if (modelCap === 1 && imageCountOf(row) === 1) {
      setCapMsg(false);
      setChosen([row]);
      return;
    }
    const nextCount = usedImages + imageCountOf(row);
    if (nextCount > modelCap) {
      setCapMsg(true);
      return;
    }
    setCapMsg(false);
    setChosen((prev) => [...prev, row]);
  }

  function toggleLibrary(row: LibraryRow) {
    const existing = chosen.find((c) => c.use.source.type === "reference" && c.use.source.id === row.id);
    if (existing) {
      setChosen((prev) => prev.filter((c) => c !== existing));
      setCapMsg(false);
      return;
    }
    tryAdd({
      use: { source: { type: "reference", id: row.id }, role: defaultRoleForKind(row.kind), strength: 0.8 },
      name: row.name,
      kind: row.kind,
      imageCount: row.assetIds.length,
    });
  }

  async function onUpload(list: FileList | null) {
    if (!list?.length || uploadRequest.current) return;
    const fingerprint = (file: File) => `${file.name}:${file.size}:${file.lastModified}`;
    const files = Array.from(list).filter((file, index, all) => !uploads.some(up => up.fingerprint === fingerprint(file)) && all.findIndex(other => fingerprint(other) === fingerprint(file)) === index);
    if (!files.length) { setFileErr("Already uploaded. Select the image in the list, or choose another file."); return; }
    const room = modelCap === 1 ? 1 : Math.max(0, modelCap - usedImages);
    if (files.length > room) { setFileErr(`Choose ${room === 1 ? "one image" : `up to ${room} images`}. Remove selected references to make room.`); return; }
    if (files.some(file => !isStartFrameType(file.type) || file.size > START_FRAME_MAX_BYTES)) {
      setFileErr("Use a PNG, JPEG, or WebP under 20 MB."); return;
    }
    const request = new AbortController();
    uploadRequest.current = request;
    setFileErr(null);
    try {
      for (const [index, file] of files.entries()) {
        setUploading(`Uploading ${index + 1} of ${files.length} · ${file.name}`);
        const form = new FormData(); form.set("file", file);
        const res = await fetch("/api/uploads?reference=1", { method: "POST", body: form, signal: request.signal });
        const data = (await res.json().catch(() => ({}))) as { assetId?: string; message?: string };
        if (request.signal.aborted) return;
        if (!res.ok || !data.assetId) { setFileErr(data.message ?? "The image could not be uploaded. Try again."); return; }
        const id = data.assetId;
        setUploads(prev => prev.some(up => up.id === id) ? prev : [...prev, { id, name: file.name, fingerprint: fingerprint(file) }]);
        const row: Chosen = { use: { source: { type: "asset", id }, role: startRole, strength: 0.8 }, name: file.name, kind: "upload", imageCount: 1 };
        setChosen(prev => modelCap === 1 ? [row] : prev.some(c => c.use.source.type === "asset" && c.use.source.id === id) ? prev : [...prev, row]);
        setCapMsg(false);
      }
    } catch {
      if (!request.signal.aborted) setFileErr("The upload failed. Check your connection and try again.");
    } finally { uploadRequest.current = null; setUploading(null); }
  }

  function removeUpload(id: string) {
    setUploads(prev => prev.filter(up => up.id !== id));
    setChosen(prev => prev.filter(row => row.use.source.type !== "asset" || row.use.source.id !== id));
    setCapMsg(false);
  }

  function toggleAvatar(row: AvatarRow) {
    const existing = chosen.find((c) => c.use.source.type === "avatar" && c.use.source.id === row.id);
    if (existing) {
      setChosen((prev) => prev.filter((c) => c !== existing));
      setCapMsg(false);
      setFrontOnly(false);
      return;
    }
    const remaining = modelCap === 1 ? 1 : modelCap - usedImages;
    const full = row.locked ? Math.max(1, row.views.filter((v) => v.assetId).length) : 1;
    const imageCount = Math.min(full, Math.max(0, remaining));
    if (imageCount <= 0) {
      setCapMsg(true);
      return;
    }
    setFrontOnly(imageCount === 1 && full > 1);
    tryAdd({
      use: { source: { type: "avatar", id: row.id }, role: "identity", strength: 1 },
      name: row.name,
      kind: "avatar",
      imageCount,
    });
  }

  function toggleUpload(id: string, name: string) {
    const existing = chosen.find((c) => c.use.source.type === "asset" && c.use.source.id === id);
    if (existing) {
      setChosen((prev) => prev.filter((c) => c !== existing));
      setCapMsg(false);
      return;
    }
    tryAdd({
      use: { source: { type: "asset", id }, role: startRole, strength: 0.8 },
      name,
      kind: "upload",
      imageCount: 1,
    });
  }

  if (!open) return null;
  const n = chosen.length;
  const useEnabled = !loadErr && !loading && !uploading && !styleWithAvatar && usedImages <= modelCap && (n > 0 || initial.length > 0);

  return (
    <Dialog labelledBy="picker-title" onClose={onClose} className="reference-dialog">
      <div className="panel cut relative z-10 flex max-h-[min(720px,calc(100dvh-32px))] w-full max-w-[720px] flex-col">
        <div className="flex items-center justify-between gap-4 border-b border-hairline px-6 py-4">
          <h2 id="picker-title" className="heading text-2xl">References</h2>
          <button type="button" className="btn-outline cut min-h-11 px-3 text-xs" onClick={onClose}>Close</button>
        </div>
        <div className="flex flex-wrap items-stretch px-6 pt-4" role="tablist" aria-label="Source">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "library"}
            className={tab === "library" ? "tab-chevron tab-chevron-on label text-xs" : "tab-chevron label text-xs"}
            onClick={() => setTab("library")}
          >
            Library
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "uploads"}
            className={tab === "uploads" ? "tab-chevron tab-chevron-on label text-xs" : "tab-chevron label text-xs"}
            onClick={() => setTab("uploads")}
          >
            Uploads
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "avatars"}
            className={tab === "avatars" ? "tab-chevron tab-chevron-on label text-xs" : "tab-chevron label text-xs"}
            onClick={() => setTab("avatars")}
          >
            Avatars
          </button>
        </div>
        <div className="px-6 pt-3 text-sm text-muted" role="status">
          {modelCap === 1 ? "One image only. Choosing another replaces the selection." : `Up to ${modelCap} images. A saved reference may contain several images.`}
          <p className="mt-1">Avatars can go with settings, objects and other people, but not a style: they keep their own look.</p>
          <p className="mt-1">{n} selected · {usedImages} of {modelCap} images</p>
          {n > 0 ? <button type="button" className="btn-outline cut label mt-2 min-h-11 px-3 text-xs" disabled={Boolean(uploading)} onClick={() => { setChosen([]); setCapMsg(false); setFrontOnly(false); }}>Clear selection</button> : null}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
          {loading ? <p role="status" className="text-sm text-muted">Loading references…</p> : null}
          <UploadStatus message={uploading} />
          {uploading ? <button type="button" className="btn-outline cut label mb-3 min-h-11 px-3 text-xs" onClick={() => uploadRequest.current?.abort()}>Cancel upload</button> : null}
          {tab === "avatars" ? (
            <div className="flex flex-col gap-4">
              <div>
                <FieldLabel htmlFor="picker-find-avatars">Find</FieldLabel>
                <input id="picker-find-avatars" className="field w-full text-sm" value={query} onChange={(e) => setQuery(e.target.value)} />
              </div>
              {loadErr ? (
                <p className="text-sm" role="alert">
                  <span className="text-[color:var(--blood-text)]">Avatars could not be loaded.</span>
                  <span className="text-muted"> Reload the page.</span>
                </p>
              ) : null}
              {!loading && !loadErr && avatars.length === 0 ? (
                <div>
                  <p className="text-sm">No avatars yet.</p>
                  <p className="mt-1 text-sm text-muted">Create one in the library.</p>
                  <Link href="/library/avatars" className="mt-3 inline-flex min-h-11 items-center text-sm text-hot">
                    Open avatars
                  </Link>
                </div>
              ) : null}
              {!loading && !loadErr && avatars.length > 0 && filteredAvatars.length === 0 ? <p className="text-sm text-muted">Nothing matches.</p> : null}
              <ul className="flex flex-col gap-2">
                {filteredAvatars.map((row) => {
                  const on = chosen.some((c) => c.use.source.type === "avatar" && c.use.source.id === row.id);
                  const cover = [...row.views].sort((a, b) => a.position - b.position)[0]?.assetId;
                  return (
                    <li key={row.id}>
                      <button
                        type="button"
                        className={on ? "chip chip-on cut flex min-h-11 w-full items-center gap-3 px-3 text-left" : "chip cut flex min-h-11 w-full items-center gap-3 px-3 text-left"}
                        aria-pressed={on}
                        disabled={loading || Boolean(uploading) || (!on && chosen.some(c => restyles(c.use.role)))}
                        onClick={() => toggleAvatar(row)}
                      >
                        <span className="h-8 w-8 shrink-0 overflow-hidden bg-surface-2">
                          {cover ? <img loading="lazy" src={`/api/media/${cover}?poster=1`} alt="" className="h-full w-full object-cover" /> : null}
                        </span>
                        <span className="min-w-0 flex-1 truncate text-sm">{row.name}</span>
                        {row.locked ? <span className="label shrink-0 text-[11px] text-muted">Locked</span> : null}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : tab === "library" ? (
            <div className="flex flex-col gap-4">
              <div>
                <FieldLabel htmlFor="picker-find">Find</FieldLabel>
                <input id="picker-find" className="field w-full text-sm" value={query} onChange={(e) => setQuery(e.target.value)} />
              </div>
              {loadErr ? (
                <p className="text-sm" role="alert">
                  <span className="text-[color:var(--blood-text)]">The library could not be loaded.</span>
                  <span className="text-muted"> Reload the page.</span>
                </p>
              ) : null}
              {!loading && !loadErr && rows.length === 0 && !query.trim() ? (
                <div>
                  <p className="text-sm">No references yet.</p>
                  <p className="mt-1 text-sm text-muted">Add one in the library.</p>
                  <Link href="/library" className="mt-3 inline-flex min-h-11 items-center text-sm text-hot">
                    Open library
                  </Link>
                </div>
              ) : null}
              {!loading && !loadErr && rows.length === 0 && query.trim() ? <p className="text-sm text-muted">Nothing matches.</p> : null}
              <ul className="flex flex-col gap-2">
                {filtered.map((row) => {
                  const on = chosen.some((c) => c.use.source.type === "reference" && c.use.source.id === row.id);
                  return (
                    <li key={row.id}>
                      <button
                        type="button"
                        className={on ? "chip chip-on cut flex min-h-11 w-full items-center gap-3 px-3 text-left" : "chip cut flex min-h-11 w-full items-center gap-3 px-3 text-left"}
                        aria-pressed={on}
                        disabled={loading || Boolean(uploading) || (!on && (row.assetIds.length > modelCap || (hasAvatars && row.kind === "style")))}
                        onClick={() => toggleLibrary(row)}
                      >
                        <span className="h-8 w-8 shrink-0 overflow-hidden bg-surface-2">
                          {row.assetIds[0] ? <img loading="lazy" src={`/api/media/${row.assetIds[0]}?poster=1`} alt="" className="h-full w-full object-cover" /> : null}
                        </span>
                        <span className="min-w-0 flex-1 truncate text-sm">{row.name}</span>
                        <span className="label shrink-0 text-[11px] text-muted">{REFERENCE_KIND_LABELS[row.kind]} · {row.assetIds.length} {row.assetIds.length === 1 ? "image" : "images"}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
              {nextCursor ? <button type="button" className="btn-outline cut label min-h-11 px-4 text-xs" disabled={moreBusy} onClick={loadMore}>{moreBusy ? "Loading…" : "Load more"}</button> : null}
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              <input
                ref={fileRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                multiple={modelCap !== 1}
                className="sr-only"
                onChange={(e: ChangeEvent<HTMLInputElement>) => {
                  void onUpload(e.target.files);
                  e.target.value = "";
                }}
              />
              <button type="button" className="btn-outline cut label inline-flex min-h-11 w-fit items-center px-4 text-xs" disabled={loading || Boolean(uploading) || modelCap === 0} onClick={() => fileRef.current?.click()}>
                {uploading ? "Uploading…" : modelCap === 1 ? "Choose image" : "Add images"}
              </button>
              {fileErr ? (
                <p className="text-sm" role="alert">
                  <span className="text-[color:var(--blood-text)]">{fileErr}</span>
                </p>
              ) : null}
              {stills.filter(still => !uploads.some(up => up.id === still.id)).length ? <>
                <p className="label mb-2 mt-1 text-[11px]">Made here</p>
                <ul className="mb-3 flex flex-col gap-2" data-picker-stills>
                  {stills.filter(still => !uploads.some(up => up.id === still.id)).slice(0, 24).map((still) => {
                    const on = chosen.some((c) => c.use.source.type === "asset" && c.use.source.id === still.id);
                    return <li key={still.id} className="flex min-w-0 items-center gap-2">
                      <button type="button" className={on ? "chip chip-on cut flex min-h-11 w-full items-center gap-3 px-3 text-left" : "chip cut flex min-h-11 w-full items-center gap-3 px-3 text-left"} aria-pressed={on} disabled={Boolean(uploading)} onClick={() => toggleUpload(still.id, still.name)}>
                        <span className="h-8 w-8 shrink-0 overflow-hidden bg-surface-2"><img src={`/api/media/${still.id}?poster=1`} alt="" className="h-full w-full object-cover" /></span>
                        <span className="min-w-0 flex-1 truncate text-sm">{still.name}</span>
                        <span className="label text-[11px]">{on ? "Selected" : "Select"}</span>
                      </button>
                    </li>;
                  })}
                </ul>
              </> : null}
              <ul className="flex flex-col gap-2">
                {uploads.filter(up => !chosen.some(row => row.use.source.type === "asset" && row.use.source.id === up.id)).map((up) => {
                  const on = chosen.some((c) => c.use.source.type === "asset" && c.use.source.id === up.id);
                  return (
                    <li key={up.id} className="flex min-w-0 items-center gap-2">
                      <button
                        type="button"
                        className={on ? "chip chip-on cut flex min-h-11 w-full items-center gap-3 px-3 text-left" : "chip cut flex min-h-11 w-full items-center gap-3 px-3 text-left"}
                        aria-pressed={on}
                        disabled={Boolean(uploading)}
                        onClick={() => toggleUpload(up.id, up.name)}
                      >
                        <span className="h-8 w-8 shrink-0 overflow-hidden bg-surface-2">
                          <img loading="lazy" src={`/api/media/${up.id}?poster=1`} alt="" className="h-full w-full object-cover" />
                        </span>
                        <span className="min-w-0 flex-1 truncate text-sm">{up.name}</span>
                        <span className="label text-[11px]">{on ? "Selected" : "Select"}</span>
                      </button>
                      <button type="button" className="btn-outline cut label min-h-11 shrink-0 px-3 text-[11px]" disabled={Boolean(uploading)} aria-label={`Remove upload ${up.name}`} onClick={() => removeUpload(up.id)}>Remove</button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {chosen.length > 0 ? (
            <ul aria-label="Selected references" className="mt-6 flex flex-col gap-4">
              {chosen.map((row, index) => (
                <li key={`${row.use.source.type}:${row.use.source.id}`} className="panel cut-sm p-3">
                  <div className="flex min-w-0 items-center gap-2">
                    {row.use.source.type === "asset" ? <MediaPreviewButton assetId={row.use.source.id} name={row.name} className="h-10 w-10 shrink-0"><img src={`/api/media/${row.use.source.id}?poster=1`} alt={row.name} className="h-10 w-10 object-cover" /></MediaPreviewButton> : null}
                    <p className="min-w-0 flex-1 truncate text-sm">{row.name}</p>
                    <button type="button" className="btn-outline cut-sm label min-h-11 shrink-0 px-3 text-[11px]" disabled={Boolean(uploading)} aria-label={`Remove selected ${row.name}`} onClick={() => { if (row.use.source.type === "asset") removeUpload(row.use.source.id); else { setChosen(prev => prev.filter(c => c !== row)); setCapMsg(false); } }}>Remove</button>
                  </div>
                  <div className="mt-3 grid gap-3 min-[600px]:grid-cols-2">
                    <div>
                      <FieldLabel htmlFor={`picker-role-${index}`}>Role</FieldLabel>
                      <Select
                        id={`picker-role-${index}`}
                        value={row.use.role}
                        options={row.use.source.type === "avatar" ? ROLE_OPTIONS.filter(option => option.value === "identity") : hasAvatars ? ROLE_OPTIONS.filter(option => !restyles(option.value)) : ROLE_OPTIONS}
                        onChange={(value) => {
                          const role = value as ReferenceRole;
                          setChosen((prev) => prev.map((c, i) => (i === index ? { ...c, use: { ...c.use, role } } : c)));
                        }}
                      />
                    </div>
                    <div>
                      <FieldLabel htmlFor={`picker-strength-${index}`}>Strength</FieldLabel>
                      <div className="flex min-h-11 items-center gap-3">
                        <input
                          id={`picker-strength-${index}`}
                          type="range"
                          min={0}
                          max={100}
                          value={Math.round(row.use.strength * 100)}
                          className="min-h-11 w-full accent-[color:var(--hot)]"
                          onChange={(e) => {
                            const strength = Number(e.target.value) / 100;
                            setChosen((prev) => prev.map((c, i) => (i === index ? { ...c, use: { ...c.use, strength } } : c)));
                          }}
                        />
                        <span className="font-mono text-sm">{Math.round(row.use.strength * 100)}</span>
                      </div>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          ) : null}

          {frontOnly ? <p className="mt-4 text-sm text-muted">Only the front view fits this model.</p> : null}
          {capMsg || modelCap === 0 ? (
            <p className="mt-4 text-sm" role="alert">
              <span className="text-[color:var(--blood-text)]">This model accepts {modelCap} references.</span>
              <span className="text-muted">{modelCap === 0 ? " Choose a model that accepts images in Settings." : " Remove a selected reference to make room."}</span>
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap justify-end gap-3 border-t border-hairline px-6 py-4">
          <button type="button" className="btn-outline cut label inline-flex min-h-11 items-center px-4 text-xs" onClick={onClose}>Cancel</button>
          <button
            type="button"
            className="btn-primary cut label inline-flex min-h-11 items-center px-6 text-sm"
            disabled={!useEnabled}
            onClick={() => {
              onUse(chosen.map((c) => c.use));
              onClose();
            }}
          >
            Use {n}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
