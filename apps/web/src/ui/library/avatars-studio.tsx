"use client";

import { reloadCast } from "@/ui/use-project";
import { ConfirmDialog, Sheet } from "../dialog";
import { Menu } from "@/ui/kit/menu";

import { watchJobs, jobsNeedPolling } from "../job-polling";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ChangeEvent } from "react";
import {
  AVATAR_SHEET_LABEL,
  AVATAR_TRAIT_DEFAULTS,
  avatarCreateIssue,
  outcomeLabel,
  progressCopy,
  setTrait,
  stylePack,
  visibleTraitCategories,
  visibleTraitOptions,
} from "@riff/core";
import { MediaActions } from "@/ui/media-actions";
import { MediaPreviewButton } from "@/ui/media-preview";
import { uploadImage } from "@/ui/image-upload";
import { UploadStatus } from "@/ui/upload-status";
import { ErrorLine, FieldLabel } from "@/ui/fields";
import { withLocalLoading } from "@/ui/loading";
import { PageControls, useCursorPages } from "@/ui/page-controls";
import { Card, EmptyState, StatusDot, useAppFrame } from "@/ui/kit";
import { PriceLine } from "@/ui/price-line";
import { useEstimate } from "@/ui/use-estimate";
import { getJson, sendJson } from "@/settings/api";
import { AssetActionsMenu } from "./asset-actions";
import { AssetPicture, AssetUses, ProjectAssetActions } from "./asset-details";
import { assetsHref } from "./filters";
import { ASSET_PRIMARY, LibraryWorkspace } from "./library-workspace";
import {
  AVATAR_STEP_COPY,
  AVATAR_STEPS,
  avatarStepIssue,
  nextAvatarStep,
  parseAvatarStep,
  previousAvatarStep,
  writeAvatarQuery,
  type AvatarStep,
} from "./avatar-steps";
import { StylePick } from "./style-pick";
import { TraitRow } from "./trait-row";

/** Below this the sheet is offered for a reshoot. Matches the default QA floor. */
const LIKENESS_FLOOR_DEFAULT = 70;

export type AvatarRow = {
  id: string;
  name: string;
  look: string;
  stylePackId: string | null;
  traits: { [id: string]: string };
  sourceAssetId: string | null;
  locked: boolean;
  views: { id: string; label: string; assetId: string; position: number }[];
  createdAt: string;
  updatedAt: string;
};

const FORM_KEY = "riff.avatar.form";

function emptyTraits(): { [id: string]: string } {
  const out: { [id: string]: string } = {};
  for (const [key, value] of Object.entries(AVATAR_TRAIT_DEFAULTS)) {
    if (value) out[key] = value;
  }
  return out;
}

function readForm(): { name: string; photoAssetId: string | null; stylePackId: string | null; traits: { [id: string]: string } } {
  try {
    const raw = sessionStorage.getItem(FORM_KEY);
    if (!raw) return { name: "", photoAssetId: null, stylePackId: null, traits: emptyTraits() };
    const parsed = JSON.parse(raw) as { name?: unknown; photoAssetId?: unknown; stylePackId?: unknown; traits?: unknown };
    return {
      name: typeof parsed.name === "string" ? parsed.name : "",
      photoAssetId: typeof parsed.photoAssetId === "string" ? parsed.photoAssetId : null,
      stylePackId: typeof parsed.stylePackId === "string" ? parsed.stylePackId : null,
      traits: parsed.traits && typeof parsed.traits === "object" && !Array.isArray(parsed.traits) ? { ...emptyTraits(), ...(parsed.traits as { [id: string]: string }) } : emptyTraits(),
    };
  } catch {
    return { name: "", photoAssetId: null, stylePackId: null, traits: emptyTraits() };
  }
}

export function AvatarsStudio({
  initialNew,
  initialId,
  initialStep,
  initialQuery = "",
  canGenerate = false,
  generationIssue = "Add a key to make the sheet.",
}: {
  initialNew: boolean;
  initialId: string | null;
  initialStep?: string | null;
  initialQuery?: string;
  canGenerate?: boolean;
  generationIssue?: string;
}) {
  const router = useRouter();
  const { ready, update } = useAppFrame();
  const [query, setQuery] = useState(initialQuery);
  const [paid, setPaid] = useState<{ action: "fill" } | { action: "reshoot"; label: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const uploadLock = useRef(false);
  const [uploading, setUploading] = useState<string | null>(null);
  const replaceRef = useRef<HTMLInputElement>(null);
  const [items, setItems] = useState<AvatarRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState(false);
  const [creating, setCreating] = useState(initialNew);
  const [step, setStep] = useState<AvatarStep>(initialNew ? parseAvatarStep(initialStep) : "photo");
  const [selectedId, setSelectedId] = useState<string | null>(initialNew ? null : initialId);
  const [name, setName] = useState("");
  const [photoAssetId, setPhotoAssetId] = useState<string | null>(null);
  const [stylePackId, setStylePackId] = useState<string | null>(null);
  const [traits, setTraits] = useState<{ [id: string]: string }>(emptyTraits);
  const [formReady, setFormReady] = useState(!initialNew);
  const [busy, setBusy] = useState(false);
  /** The change to the open cast member being saved, said on its own button. */
  const [doing, setDoing] = useState<"lock" | "unlock" | "delete" | "rename" | null>(null);
  const [err, setErr] = useState<{ message: string; hint?: string } | null>(null);
  const [confirm, setConfirm] = useState<"unlock" | "delete" | null>(null);
  const [rename, setRename] = useState<string | null>(null);
  const [replaceLabel, setReplaceLabel] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [working, setWorking] = useState(false);
  const [sheetJob, setSheetJob] = useState<{
    status: string;
    progress?: { fraction: number; etaSec: number | null } | null;
    result?: { likeness?: number | null; likenessFloor?: number } | null;
  } | null>(null);
  const [pollKey, setPollKey] = useState(0);
  const [sheetLine, setSheetLine] = useState<string | null>(null);

  const [pageBusy, setPageBusy] = useState(false);
  const pager = useCursorPages(query.trim());
  const { cursor, accept, page, hasPrev, hasNext, goPrev, goNext } = pager;

  const refresh = useCallback(async () => {
    setPageBusy(true);
    await withLocalLoading(async () => {
      const params = new URLSearchParams({ q: query.trim() });
      if (cursor) params.set("cursor", cursor);
      const path = `/api/library/avatars?${params}`;
      const got = await getJson<{ items: AvatarRow[]; nextCursor: string | null }>(path);
      if (!got.ok) {
        setLoadErr(true);
        return;
      }
      setLoadErr(false);
      setItems(got.data.items);
      accept(got.data.nextCursor);
    });
    setPageBusy(false);
    setLoading(false);
  }, [cursor, accept, query]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!creating) {
      setFormReady(true);
      return;
    }
    const form = readForm();
    setName(form.name);
    setPhotoAssetId(form.photoAssetId);
    setStylePackId(form.stylePackId);
    setTraits(form.traits);
    setFormReady(true);
  }, [creating]); // Restore once when Create opens, including ?new=1.

  useEffect(() => {
    if (!creating || !formReady) return;
    sessionStorage.setItem(FORM_KEY, JSON.stringify({ name, photoAssetId, stylePackId, traits }));
  }, [creating, formReady, name, photoAssetId, stylePackId, traits]);

  const onPage = items.find(row => row.id === selectedId);
  const [outsidePage, setOutsidePage] = useState<AvatarRow | null>(null);
  const selected = onPage ?? (outsidePage?.id === selectedId ? outsidePage : null);
  const selectedKey = selected?.id;
  useEffect(() => {
    if (!selectedId || onPage || loading || creating) return;
    const controller = new AbortController();
    void getJson<AvatarRow>(`/api/library/avatars/${encodeURIComponent(selectedId)}`, { signal: controller.signal }).then(got => {
      if (!controller.signal.aborted) setOutsidePage(got.ok ? got.data : null);
    });
    return () => controller.abort();
  }, [selectedId, onPage, loading, creating]);
  useEffect(() => {
    if (selectedKey && ready && !creating) update({ inspector: true, tab: "settings" }, false);
  }, [selectedKey, ready, creating, update]);
  const sheetView = selected ? [...selected.views].filter((v) => v.label === AVATAR_SHEET_LABEL && v.assetId).sort((a, b) => a.position - b.position)[0] ?? [...selected.views].filter((v) => v.assetId).sort((a, b) => a.position - b.position)[0] : null;
  const missingSheet = Boolean(selected && !selected.views.some((v) => v.label === AVATAR_SHEET_LABEL && v.assetId));
  const hasView = Boolean(sheetView?.assetId);
  // The likeness check runs when the sheet can be compared with a photo: a source photo and a photo-like pack (or none).
  const PHOTO_PACKS = ["realistic", "realistic-3d"];
  const selectedChecked = Boolean(selected?.sourceAssetId && (!selected.stylePackId || PHOTO_PACKS.includes(selected.stylePackId)));
  const createEstimate = useEstimate(creating && step === "review" ? { kind: "image", count: 1, hasReferences: true, likeness: !stylePackId || PHOTO_PACKS.includes(stylePackId) } : null);
  const fillEstimate = useEstimate(!creating && missingSheet ? { kind: "image", count: 1, hasReferences: true, likeness: selectedChecked } : null);
  const reshootEstimate = useEstimate(!creating && hasView ? { kind: "image", count: 1, hasReferences: true, likeness: selectedChecked } : null);
  const formIssue = creating ? avatarCreateIssue({ name, photoAssetId, stylePackId, traits }) : null;
  const stepIssue = creating ? avatarStepIssue(step, { name, photoAssetId, stylePackId, traits }) : null;
  const blocked = formIssue ?? (creating && !canGenerate ? generationIssue : createEstimate?.reviewError ?? null);
  const canCreate = creating && step === "review" && !busy && !working && !blocked && Boolean(createEstimate);

  useEffect(() => {
    if (!selectedId) {
      setFailed(false);
      setWorking(false);
      setSheetJob(null);
      return;
    }
    return watchJobs({
      initial: [],
      immediate: true,
      read: async () => {
        const listed = await getJson<{
          items: Array<{
            kind?: string;
            status: string;
            progress?: { fraction: number; etaSec: number | null } | null;
            result?: { likeness?: number | null } | null;
          }>;
        }>(`/api/jobs?groupId=${encodeURIComponent(selectedId)}&limit=20`);
        if (!listed.ok) return;
        const imageJobs = listed.data.items.filter((job) => job.kind === "image");
        const active = imageJobs.find((job) => job.status === "queued" || job.status === "running") ?? imageJobs[0] ?? null;
        setSheetJob(active);
        setFailed(imageJobs.some((job) => job.status === "failed") && !jobsNeedPolling(imageJobs));
        setWorking(jobsNeedPolling(imageJobs));
        await refresh();
        return imageJobs;
      },
    });
  }, [refresh, selectedId, pollKey]);

  function goGrid() {
    setCreating(false);
    setSelectedId(null);
    setStep("photo");
    setErr(null);
    setSheetLine(null);
    update({ inspector: false }, false);
    router.replace(assetsHref("cast", { q: query.trim() }), { scroll: false });
  }

  function goNew() {
    const form = readForm();
    setCreating(true);
    setSelectedId(null);
    setStep("photo");
    setName(form.name);
    setPhotoAssetId(form.photoAssetId);
    setStylePackId(form.stylePackId);
    setTraits(form.traits);
    setErr(null);
    update({ inspector: false }, false);
    router.replace(writeAvatarQuery({ new: true }), { scroll: false });
  }

  function goRow(id: string) {
    setCreating(false);
    setSelectedId(id);
    setErr(null);
    update({ inspector: true, tab: "settings" }, false);
    router.replace(writeAvatarQuery({ id, q: query.trim() }), { scroll: false });
  }

  function goStep(next: AvatarStep) {
    setStep(next);
    router.replace(writeAvatarQuery({ new: true, step: next }), { scroll: false });
  }

  async function onFiles(list: FileList | null) {
    if (!list?.length || busy || uploadLock.current) return;
    uploadLock.current = true;
    const file = list[0]!;
    setErr(null);
    setBusy(true);
    setUploading(`Uploading 1 of 1 · ${file.name}`);
    try {
      const up = await uploadImage(file);
      if (!up.ok) {
        setErr({ message: up.message, hint: up.hint });
        return;
      }
      setPhotoAssetId(up.assetId);
    } finally {
      setBusy(false);
      setUploading(null);
      uploadLock.current = false;
    }
  }

  async function onCreate() {
    if (!canCreate || !photoAssetId) return;
    setBusy(true);
    setErr(null);
    try {
      const got = await sendJson<AvatarRow>("/api/library/avatars", "POST", { name, photoAssetId, stylePackId, traits });
      if (!got.ok) {
        setErr({ message: got.message, hint: got.hint });
        return;
      }
      sessionStorage.removeItem(FORM_KEY);
      setSheetLine("One sheet.");
      setWorking(true);
      setPollKey((n) => n + 1);
      await refresh();
      goRow(got.data.id);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector?.("dialog[open]") || (e.target as HTMLElement | null)?.closest?.("[data-media-actions]")) return;
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && creating) {
        e.preventDefault();
        if (canCreate) void onCreate();
        else if (nextAvatarStep(step) && !stepIssue) goStep(nextAvatarStep(step)!);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [creating, canCreate, stepIssue, step]);

  async function onUnlock() {
    if (!selectedId || busy) return;
    setBusy(true); setDoing("unlock");
    try {
      const got = await sendJson<AvatarRow>(`/api/library/avatars/${selectedId}`, "PUT", { locked: false });
      setConfirm(null);
      if (!got.ok) {
        setErr({ message: got.message, hint: got.hint });
        return;
      }
      await refresh();
    } finally {
      setBusy(false); setDoing(null);
    }
  }

  async function renameMember() {
    if (!selected || !rename?.trim() || busy) return;
    setBusy(true); setDoing("rename");
    setErr(null);
    try {
      const got = await sendJson<AvatarRow>(`/api/library/avatars/${encodeURIComponent(selected.id)}`, "PUT", { name: rename.trim() });
      if (!got.ok) { setErr({ message: got.message, hint: got.hint }); return; }
      setItems(rows => rows.map(row => row.id === selected.id ? got.data : row));
      setOutsidePage(got.data);
      setRename(null);
      reloadCast();
      await refresh();
    } finally { setBusy(false); setDoing(null); }
  }

  async function onLock() {
    if (!selectedId || busy) return;
    setBusy(true); setDoing("lock");
    try {
      const got = await sendJson<AvatarRow>(`/api/library/avatars/${selectedId}`, "PUT", { locked: true });
      if (!got.ok) {
        setErr({ message: got.message, hint: got.hint });
        return;
      }
      await refresh();
    } finally {
      setBusy(false); setDoing(null);
    }
  }

  async function onDelete() {
    if (!selectedId || busy) return;
    setBusy(true); setDoing("delete");
    try {
      const got = await sendJson(`/api/library/avatars/${selectedId}`, "DELETE");
      setConfirm(null);
      if (!got.ok) {
        setErr({ message: got.message, hint: got.hint });
        return;
      }
      await refresh();
      goGrid();
    } finally {
      setBusy(false); setDoing(null);
    }
  }

  async function onFill() {
    if (!selectedId || busy || !canGenerate) return;
    setBusy(true);
    try {
      const got = await sendJson<AvatarRow>(`/api/library/avatars/${selectedId}/fill`, "POST", {});
      if (!got.ok) {
        setErr({ message: got.message, hint: got.hint });
        return;
      }
      setSheetLine("One sheet.");
      setWorking(true);
      setPollKey((n) => n + 1);
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  async function onReshoot(label: string) {
    if (!selectedId || busy || !canGenerate) return;
    setBusy(true);
    try {
      const got = await sendJson<AvatarRow>(`/api/library/avatars/${selectedId}/reshoot`, "POST", { label });
      if (!got.ok) {
        setErr({ message: got.message, hint: got.hint });
        return;
      }
      setWorking(true);
      setPollKey((n) => n + 1);
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  async function onReplace(list: FileList | null) {
    if (!list?.length || !selectedId || !replaceLabel || uploadLock.current || busy) return;
    uploadLock.current = true;
    setBusy(true);
    setErr(null);
    setUploading(`Uploading one image for ${replaceLabel} · ${list[0]!.name}`);
    try {
      const up = await uploadImage(list[0]!);
      if (!up.ok) {
        setErr({ message: up.message, hint: up.hint });
        return;
      }
      const got = await sendJson<AvatarRow>(`/api/library/avatars/${selectedId}/replace`, "POST", { label: replaceLabel, assetId: up.assetId });
      if (!got.ok) {
        setErr({ message: got.message, hint: got.hint });
        return;
      }
      setReplaceLabel(null);
      await refresh();
    } catch {
      setErr({ message: "The image could not be replaced.", hint: "Check your connection and try again." });
    } finally {
      setBusy(false);
      setUploading(null);
      uploadLock.current = false;
    }
  }

  const showInspector = !creating && selected !== null;
  const nextStep = creating ? nextAvatarStep(step) : null;
  const previousStep = creating ? previousAvatarStep(step) : null;
  const nextLabel = nextStep === "review" ? "Review sheet" : nextStep ? `Next: ${AVATAR_STEP_COPY[nextStep].label}` : null;
  const bodyCategories = visibleTraitCategories(traits, "body");
  const featureCategories = visibleTraitCategories(traits, "features");
  const packed = stylePack(stylePackId);

  return (
    <>
      <LibraryWorkspace filter="cast" query={query} onQuery={creating ? undefined : setQuery}
        onSearch={() => router.replace(assetsHref("cast", { q: query.trim(), id: selectedId ?? undefined }), { scroll: false })}
        form={creating}
        views={creating ? <div className="kit-view-switch asset-filters" role="tablist" aria-label="Avatar steps">
          {AVATAR_STEPS.map(id => <button key={id} type="button" role="tab" aria-selected={step === id} onClick={() => goStep(id)}>{AVATAR_STEP_COPY[id].label}</button>)}
        </div> : undefined}
        primary={<button type="button" className={ASSET_PRIMARY} aria-label={!creating ? "New cast member" : nextLabel ?? undefined}
          disabled={creating ? nextStep ? busy || Boolean(stepIssue) : !canCreate : busy || working}
          onClick={() => { if (!creating) goNew(); else if (nextStep) goStep(nextStep); else void onCreate(); }}>
          {!creating ? <><span className="asset-wide-label">New cast member</span><span className="asset-compact-label">New cast</span></> : nextLabel ? <><span className="asset-wide-label">{nextLabel}</span><span className="asset-compact-label">{nextStep === "review" ? "Review" : "Next"}</span></> : busy ? "Working…" : "Let it rip"}
        </button>}
        more={!creating ? <Menu label="Asset tools" groups={[{ items: [{ label: "Refresh", onSelect: () => void refresh() }] }]} trigger={props => <button {...props} type="button" className="kit-icon" aria-label="Asset tools" title="Asset tools">⋯</button>} /> : null}
        details={
          showInspector && selected ? (
            <div className="asset-details">
              <div className="asset-detail-title"><p>{selected.name}</p><AssetActionsMenu name={selected.name} onDelete={() => setConfirm("delete")} /></div>
              <button type="button" className="btn-quiet min-h-11 justify-self-start" onClick={() => { setErr(null); setRename(selected.name); }}>Rename cast member</button>
              <div className="flex flex-wrap gap-2">
                {selected.locked ? <span className="badge-volt-line cut-sm label w-fit px-2 py-1 text-[11px]">Locked</span> : null}
                {working ? (
                  <span className={`${sheetJob?.status === "queued" ? "badge-steel" : "badge-amber"} cut-sm label w-fit px-2 py-1 text-[11px]`}>
                    {outcomeLabel(sheetJob?.status === "queued" ? "queued" : "running")}
                  </span>
                ) : null}
              </div>
              <p className="text-sm">{selected.look}</p>
              {!canGenerate ? <p className="text-sm text-muted">{generationIssue}</p> : null}
              <div className="flex flex-col gap-2">
                <div className={`aspect-[4/3] overflow-hidden bg-surface-2${working && !sheetView?.assetId ? " skeleton" : ""}`}>
                  {sheetView?.assetId ? (
                    <MediaPreviewButton assetId={sheetView.assetId} name={selected.name} className="h-full w-full">
                      <img src={`/api/media/${sheetView.assetId}?poster=1`} alt="" className="h-full w-full object-cover" />
                    </MediaPreviewButton>
                  ) : null}
                </div>
                <p className="label text-[11px] text-muted">{AVATAR_SHEET_LABEL}</p>
                {sheetView?.assetId ? <MediaActions assetId={sheetView.assetId} kind="image" initialName={`${selected.name} · ${AVATAR_SHEET_LABEL}`} preview={false} /> : null}
                {working ? (
                  <div role="status">
                    {sheetJob?.status === "queued" ? (
                      <p className="text-xs text-muted">Starts after the current job.</p>
                    ) : (
                      <>
                        <p className="font-mono text-xs text-muted">{progressCopy({ kind: "image", etaSec: sheetJob?.progress?.etaSec })}</p>
                        <div className="progress-track mt-1">
                          <div className="progress-fill" style={{ width: `${Math.round((sheetJob?.progress?.fraction ?? 0) * 100)}%` }} />
                        </div>
                      </>
                    )}
                  </div>
                ) : null}
                {!sheetView?.assetId && !working ? (
                  <>
                    <p className="text-sm text-muted">Missing image</p>
                    <button
                      type="button"
                      className="btn-outline cut-sm label inline-flex min-h-11 items-center justify-center px-3 text-[11px]"
                      onClick={() => {
                        if (busy) return;
                        setReplaceLabel(AVATAR_SHEET_LABEL);
                        replaceRef.current?.click();
                      }}
                    >
                      Replace
                    </button>
                  </>
                ) : sheetView?.assetId ? (
                  <button
                    type="button"
                    className="btn-outline cut-sm label inline-flex min-h-11 items-center justify-center px-3 text-[11px]"
                    disabled={busy || working || !canGenerate}
                    onClick={() => setPaid({ action: "reshoot", label: AVATAR_SHEET_LABEL })}
                  >
                    Reshoot
                  </button>
                ) : null}
              </div>
              {sheetLine && !working ? <p className="text-sm text-muted">{sheetLine}</p> : null}
              {!working && sheetJob?.status === "succeeded" && sheetJob.result && "likeness" in sheetJob.result ? (
                <p className="text-sm" data-likeness="">
                  {typeof sheetJob.result.likeness === "number" ? (
                    <>
                      <span className="font-mono">Likeness {String(sheetJob.result.likeness).padStart(2, "0")}</span>
                      {sheetJob.result.likeness < (sheetJob.result.likenessFloor ?? LIKENESS_FLOOR_DEFAULT) ? <span className="text-muted"> · Under {sheetJob.result.likenessFloor ?? LIKENESS_FLOOR_DEFAULT}. Reshoot if it does not look like them.</span> : null}
                    </>
                  ) : (
                    <span className="text-muted">Likeness could not be read.</span>
                  )}
                </p>
              ) : null}
              {failed && !working ? (
                <p className="text-sm" role="status">
                  <span className="text-[color:var(--blood-text)]">{hasView ? "The sheet failed." : "The sheet could not be made."}</span>
                  <span className="text-muted">{hasView ? " Reshoot from the avatar." : " Make it again."}</span>
                </p>
              ) : null}
              {hasView ? <PriceLine estimate={reshootEstimate} /> : null}
              {missingSheet && !working ? (
                <>
                  <button type="button" className="btn-outline cut label inline-flex min-h-11 items-center justify-center px-4 text-xs" disabled={busy || working || !canGenerate} onClick={() => setPaid({ action: "fill" })}>
                    Make the sheet
                  </button>
                  <PriceLine estimate={fillEstimate} />
                </>
              ) : null}
              {selected.locked ? (
                <button type="button" className="btn-outline cut label inline-flex min-h-11 items-center justify-center px-4 text-xs" disabled={busy} onClick={() => setConfirm("unlock")}>
                  Unlock
                </button>
              ) : (
                <button type="button" className="btn-outline cut label inline-flex min-h-11 items-center justify-center px-4 text-xs" disabled={busy} aria-busy={doing === "lock" || undefined} onClick={() => void onLock()}>
                  {doing === "lock" ? "Locking…" : "Lock"}
                </button>
              )}
              {selected.views.length > 1 ? <ul className="asset-views" aria-label="Cast views">{selected.views.filter(view => view.assetId && view.id !== sheetView?.id).map(view => <li key={view.id}>
                <MediaPreviewButton assetId={view.assetId} name={view.label} className="asset-preview"><AssetPicture id={view.assetId} /></MediaPreviewButton>
                <p className="label">{view.label}</p>
              </li>)}</ul> : null}
              <AssetUses ids={[selected.id, ...selected.views.map(view => view.assetId)]} />
              {sheetView?.assetId ? <div className="asset-detail-links"><ProjectAssetActions key={selected.id} name={selected.name} id={selected.id} source="avatar" notes={selected.look} assetIds={[sheetView.assetId, ...selected.views.filter(view => view.id !== sheetView.id).map(view => view.assetId)]} scene={false} /><a className="btn-quiet" href={`/api/media/${sheetView.assetId}?download=1`}>Download sheet</a></div> : null}
              {!creating ? <UploadStatus message={uploading} /> : null}
              {err ? <ErrorLine message={err.message} hint={err.hint} /> : null}
            </div>
          ) : undefined
        }
      >
          {creating ? (
            <form
              className="asset-form avatar-form"
              onSubmit={(e) => {
                e.preventDefault();
                if (canCreate) void onCreate();
                else if (nextStep && !stepIssue) goStep(nextStep);
              }}
            >
              {step !== "review" ? <p className="text-sm text-muted">{AVATAR_STEP_COPY[step].explainer}</p> : null}
              {step === "photo" ? (
                <>
                  <div>
                    <FieldLabel htmlFor="avatar-name">Name</FieldLabel>
                    <input maxLength={80} id="avatar-name" className="field w-full text-sm" value={name} onChange={(e) => setName(e.target.value)} />
                  </div>
                  <div>
                    <input
                      ref={fileRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="sr-only"
                      onChange={(e: ChangeEvent<HTMLInputElement>) => {
                        void onFiles(e.target.files);
                        e.target.value = "";
                      }}
                    />
                    <button type="button" className="btn-outline cut label inline-flex min-h-11 items-center px-4 text-xs" disabled={busy} onClick={() => fileRef.current?.click()}>
                      {uploading ? "Uploading…" : photoAssetId ? "Replace photo" : "Add photo"}
                    </button>
                    <p className="mt-2 text-sm text-muted">One face photo · PNG, JPEG, or WebP · under 20 MB</p>
                    <UploadStatus message={uploading} />
                    {photoAssetId ? (
                      <div className="mt-4 max-w-xs">
                        <MediaPreviewButton assetId={photoAssetId} name="Avatar photo" className="w-full">
                          <img loading="lazy" src={`/api/media/${photoAssetId}?poster=1`} alt="" className="aspect-square w-full object-cover bg-surface-2" />
                        </MediaPreviewButton>
                        <button type="button" className="btn-outline cut-sm label mt-2 min-h-11 px-3 text-[11px]" disabled={busy} onClick={() => setPhotoAssetId(null)}>
                          Remove
                        </button>
                      </div>
                    ) : null}
                  </div>
                </>
              ) : null}
              {step === "style" ? <StylePick value={stylePackId} onChange={setStylePackId} /> : null}
              {step === "body"
                ? bodyCategories.map((category) => (
                    <TraitRow
                      key={category.id}
                      category={{ id: category.id, label: category.label, options: visibleTraitOptions(category.id, traits) }}
                      value={traits[category.id] ?? null}
                      allowClear={!category.required}
                      onChange={(id) => setTraits((prev) => setTrait(prev, category.id, id))}
                    />
                  ))
                : null}
              {step === "features"
                ? featureCategories.map((category) => (
                    <TraitRow
                      key={category.id}
                      category={{ id: category.id, label: category.label, options: visibleTraitOptions(category.id, traits) }}
                      value={traits[category.id] ?? null}
                      allowClear={!category.required}
                      onChange={(id) => setTraits((prev) => setTrait(prev, category.id, id))}
                    />
                  ))
                : null}
              {step === "review" ? (
                <dl className="grid gap-3 text-sm">
                  <div>
                    <dt className="label text-[11px] text-muted">Sheet</dt>
                    <dd>One still. Close-up on the left, full body on the right.</dd>
                  </div>
                  <div>
                    <dt className="label text-[11px] text-muted">Name</dt>
                    <dd>{name.trim() || "—"}</dd>
                  </div>
                  <div>
                    <dt className="label text-[11px] text-muted">Photo</dt>
                    <dd>
                      {photoAssetId ? (
                        <img src={`/api/media/${photoAssetId}?poster=1`} alt="" className="mt-2 aspect-square w-24 object-cover bg-surface-2" />
                      ) : (
                        "—"
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt className="label text-[11px] text-muted">Style</dt>
                    <dd>{packed?.label ?? "None"}</dd>
                  </div>
                  <div>
                    <dt className="label text-[11px] text-muted">Traits</dt>
                    <dd>
                      {visibleTraitCategories(traits)
                        .filter((row) => traits[row.id])
                        .map((row) => {
                          const value = row.options.find(option => option.id === traits[row.id]);
                          return value ? `${row.label} ${value.label.toLowerCase()}` : null;
                        })
                        .filter(Boolean)
                        .join(" · ") || "From the photo"}
                    </dd>
                  </div>
                </dl>
              ) : null}
              {step === "review" && blocked ? (
                <p className="text-sm text-muted" role="status">
                  {blocked}
                </p>
              ) : stepIssue ? (
                <p className="text-sm text-muted" role="status">
                  {stepIssue}
                </p>
              ) : null}
              {step === "review" ? <PriceLine estimate={createEstimate} /> : null}
              {err ? <ErrorLine message={err.message} hint={err.hint} /> : null}
            </form>
          ) : (
            <>
              {loadErr ? <EmptyState action={<button type="button" className="btn-quiet" onClick={() => void refresh()}>Try again</button>}>Cast could not be loaded.</EmptyState> : loading ? <EmptyState><span role="status">Loading cast…</span></EmptyState> : items.length ? (
                <ul className="asset-grid" aria-label="Cast">
                  {items.map(row => {
                    const on = row.id === selectedId;
                    const cover = row.views.find(view => view.label === AVATAR_SHEET_LABEL && view.assetId)?.assetId ?? row.views.find(view => view.assetId)?.assetId ?? row.sourceAssetId ?? undefined;
                    return <li key={row.id} className="min-w-0"><Card name={row.name} selected={on} picture={<AssetPicture key={cover} id={cover} />} meta={working && on ? <StatusDot status={sheetJob?.status === "queued" ? "Queued" : "Working"} word={false} /> : row.locked ? <span className="label">Locked</span> : null} onClick={() => goRow(row.id)} /></li>;
                  })}
                </ul>
              ) : <EmptyState>{query.trim() ? "No matches." : <><p>No avatars yet.</p><p>Create one from a photo. A style is optional.</p></>}</EmptyState>}
              {!loadErr && (hasPrev || hasNext) ? <PageControls page={page} hasPrev={hasPrev} hasNext={hasNext} busy={pageBusy} onPrev={goPrev} onNext={goNext} /> : null}
            </>
          )}
        {creating ? <button type="button" className="btn-quiet avatar-back" onClick={() => previousStep ? goStep(previousStep) : goGrid()}>Back</button> : null}
      </LibraryWorkspace>

      {rename !== null ? <Sheet title="Rename cast member" size="sm" onClose={() => setRename(null)} footer={<>
        <button type="button" className="btn-quiet" disabled={doing === "rename"} onClick={() => setRename(null)}>Cancel</button>
        <button type="submit" form="cast-rename" className="btn-primary cut-sm btn-sized" disabled={busy || !rename.trim()} aria-busy={doing === "rename" || undefined}>{doing === "rename" ? "Saving…" : "Save"}</button>
      </>}>
        <form id="cast-rename" className="grid gap-2" onSubmit={event => { event.preventDefault(); void renameMember(); }}>
          <FieldLabel htmlFor="cast-name">Name</FieldLabel><input id="cast-name" className="field" value={rename} maxLength={80} data-dialog-initial="" onChange={event => setRename(event.target.value)} />
          {err ? <ErrorLine message={err.message} hint={err.hint} /> : null}
        </form>
      </Sheet> : null}
      {paid ? <Sheet title={paid.action === "fill" ? "Make the sheet" : "Reshoot the sheet"} size="sm" onClose={() => setPaid(null)} footer={<>
        <button type="button" className="btn-quiet" data-dialog-initial="" onClick={() => setPaid(null)}>Cancel</button>
        <button type="button" className="btn-primary cut-sm btn-sized" disabled={busy || working || !canGenerate || !(paid.action === "fill" ? fillEstimate : reshootEstimate) || Boolean((paid.action === "fill" ? fillEstimate : reshootEstimate)?.reviewError)} onClick={() => { setPaid(null); if (paid.action === "fill") void onFill(); else void onReshoot(paid.label); }}>Let it rip</button>
      </>}>
        <PriceLine estimate={paid.action === "fill" ? fillEstimate : reshootEstimate} />
      </Sheet> : null}

      <input
        ref={replaceRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="sr-only"
        onChange={(e: ChangeEvent<HTMLInputElement>) => {
          void onReplace(e.target.files);
          e.target.value = "";
        }}
      />

      {confirm === "unlock" ? (
        <ConfirmDialog title="Unlock this avatar?" action="Unlock" busy={doing === "unlock"} busyAction="Unlocking…" onConfirm={() => void onUnlock()} onCancel={() => setConfirm(null)}>
          <p className="text-sm text-muted">Later shots can change the face and body.</p>
        </ConfirmDialog>
      ) : null}

      {confirm === "delete" ? (
        <ConfirmDialog title="Delete this avatar?" action="Delete" busyAction="Deleting…" tone="danger" busy={doing === "delete"} onConfirm={() => void onDelete()} onCancel={() => setConfirm(null)}>
          <p className="text-sm text-muted">Shots that used it keep the saved list.</p>
        </ConfirmDialog>
      ) : null}
    </>
  );
}
