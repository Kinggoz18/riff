"use client";

import { recastHref } from "./recast-href";
import { Menu, MenuList } from "@/ui/kit/menu";
import { Sheet } from "@/ui/dialog";
import { needsLayout } from "@/ui/blocking/blocking-switch";
import { watchJobs } from "../job-polling";

import { UploadStatus } from "@/ui/upload-status";
import { onProjectChange, registerProjectSave, rememberProject, selectedProject, syncProjectQuery } from "../project-context";
import { OrderedSave } from "../ordered-save";
import { SaveStatus } from "../save-status";
import { DeliveryControl, deliveryLabel } from "./delivery-control";
import { FinishControl } from "./finish-control";
import Link from "next/link";
import { ASPECT_RATIOS, aspectValue, newId, STILL_DEFAULT_MS, STILL_SOURCE_MS, markupNote, positionInSequence, nextPlayableShotId, firstWholeMs, overlapMs, shotSpanMs, clipStartsMs, timelineDuration, type FinishOptions, type MarkupItem, type SceneSpec } from "@riff/core";
import { rosterCutout, toolShown } from "@riff/core";
import { deployment } from "@/brand";
import { useModelRoster } from "@/settings/roster";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { isPlainKey } from "@/ui/hotkeys";
import { Canvas, CanvasHeader, EmptyState, Inspector, ProjectAssets, TakeSent, useAppFrame, Workspace } from "@/ui/kit";
import { picturesSent } from "@/ui/pictures-sent";
import { PriceLine } from "@/ui/price-line";
import { MediaPreview, MediaPreviewButton } from "@/ui/media-preview";
import { useEstimate } from "@/ui/use-estimate";
import { parseTrim, TrimFields, trimDraftOf, type TrimDraft } from "./trim-fields";
import { getJson, sendJson } from "@/settings/api";
import { EditorMediaBin } from "./media-bin";
import { EditorInspector, EditorReview, type InspectorMode } from "./inspector";
import { EffectsPanel } from "./effects-panel";
import { TracksPanel } from "./tracks-panel";
import { SoundPreview } from "./sound-preview";
import { compositeMarkupFrame } from "./markup";
import { GenerativeEdits } from "./generative-edits";
import { EditorPlayer, type PlayerClip } from "./player";
import { withFittingJoins } from "./transitions";
import { EditorTimeline } from "./timeline";
import { EditorShortcuts } from "./shortcuts";
import { useClipWork, type ClipWork, type WorkResult } from "./clip-work";
import { CloseIcon } from "@/ui/nav-icons";
import { ImproveTake, type ImproveTarget } from "@/ui/improve/improve-take";
import { CutoutDialog } from "@/ui/library/asset-actions";
import { StillTools } from "./still-tools";
import { ClipTools } from "./clip-tools";
import { PictureExport, type PictureFormat, type PictureSize } from "./picture-export";
import { START_FILES_EVENT, type StartFiles } from "@/ui/start-card";
import { takeEditStart, type EditStartItem } from "./edit-start";
import { HD_MODE_LABELS, hdModeSays, hdRequest, suggestedHdMode, type HdMode } from "@/ui/hd-request";
import type { EditorData, EditorJobView, EditorShotView } from "./types";
import { postUpload } from "@/ui/upload-file";
import { useGuest } from "@/ui/guest";
import { FailureReport } from "@/ui/failure-report";

/** What a guest sees: the Editor with no project and nothing on the timeline. */
const GUEST_EDIT: EditorData = { project: null, shots: [], jobs: [], media: [], sounds: [], canGenerate: true, stitchAssetId: null };

const CAN_PLAN = toolShown(deployment, "planner");
const CAN_BLOCK = toolShown(deployment, "blocking");

const SESSION_KEY = "riff.session";

/** Said once a photo's or a clip's cutout has taken its place on the timeline. */
const CUTOUT_DONE = "Background removed. Pick what shows behind it in Look, or press Undo for the original.";

/** What an import is bringing in, in the words a person would use: a photo, clips, or clips and photos. */
export function importLine(files: ReadonlyArray<{ type: string }>): string {
  const photos = files.filter(file => file.type.startsWith("image/")).length, clips = files.length - photos;
  if (photos && clips) return "Importing your clips and photos…";
  if (photos) return photos === 1 ? "Importing your photo…" : "Importing your photos…";
  return clips === 1 ? "Importing your clip…" : "Importing your clips…";
}

function sessionId(): string {
  const existing = sessionStorage.getItem(SESSION_KEY);
  if (existing) return existing;
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  let rand = "";
  for (const b of bytes) rand += alphabet[b % 32];
  const id = `group_${rand}`;
  sessionStorage.setItem(SESSION_KEY, id);
  return id;
}

function writeShotQuery(shotId: string | null) {
  const url = new URL(window.location.href);
  url.searchParams.delete("clip");
  if (shotId) url.searchParams.set("shot", shotId);
  else url.searchParams.delete("shot");
  window.history.replaceState(null, "", `${url.pathname}${url.search}`);
}

function writeReviewQuery(on: boolean) {
  const url = new URL(window.location.href);
  if (on) url.searchParams.set("review", "side");
  else url.searchParams.delete("review");
  window.history.replaceState(null, "", `${url.pathname}${url.search}`);
}

function authoredShotId(clip: EditorShotView): string { return clip.sourceShotId ?? clip.id; }

function videoJobFor(jobs: EditorJobView[], shotId: string, generationId: string | null, clipId: string): EditorJobView | undefined {
  const selected = jobs.find(job => job.kind === "video" && (job.result as { generationId?: string } | null)?.generationId === generationId && generationId !== null);
  return jobs.find(job => job.kind === "video" && ["queued", "running"].includes(job.status) && job.payload.sequenceClip?.id === clipId) ?? selected ?? jobs.find((job) => job.kind === "video" && !job.payload.sequenceClip && job.payload.shotId === shotId);
}

function missingShotNumber(shots: EditorShotView[]): number | null {
  const i = shots.findIndex((shot) => !shot.assetId || shot.missing || shot.block === "generating" || shot.block === "queued");
  return i >= 0 ? i + 1 : null;
}

/** The supported aspect ratio nearest the project's canvas, for a starting scene. */
function nearestAspect(canvas: { width: number; height: number } | null | undefined): string {
  if (!canvas?.width || !canvas.height) return "16:9";
  const want = canvas.width / canvas.height;
  return [...ASPECT_RATIOS].sort((a, b) => Math.abs((aspectValue(a) ?? 1) - want) - Math.abs((aspectValue(b) ?? 1) - want))[0] ?? "16:9";
}

/** The shots as the Editor shows them: speed and transition read from their effects. */
const shotView = (row: EditorShotView) => ({ ...row, speed: row.effects?.speed, transitionMs: row.effects?.transitionIn?.durationMs });

/** `initialData`: the first view, read by the page on the server. */
export function EditorStudio({ initialProjectId = null, initialShotId, initialJobId = null, review, initialData = null }: { initialProjectId?: string | null; initialShotId: string | null; initialJobId?: string | null; review: "side" | null; initialData?: EditorData | null }) {
  const frame = useAppFrame();
  const [data, setData] = useState<EditorData | null>(() => initialData ? { ...initialData, shots: initialData.shots.map(shotView) } : null);
  // `jobId`: the failed job behind the notice, when there is one, so it can be reported. `again`: it was an export, which can be tried again from here.
  const [error, setError] = useState<{ message: string; hint: string; jobId?: string; again?: boolean } | null>(null);
  // The failed job being reported: its form opens on its own sheet, never in the notice.
  const [reporting, setReporting] = useState<string | null>(null);
  const [layoutLine, setLayoutLine] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(initialShotId ?? initialData?.shots[0]?.id ?? null);
  const [linkedJobId, setLinkedJobId] = useState(initialJobId);
  const [trimDraft, setTrimDraft] = useState<TrimDraft | null>(null);
  const [gesturing, setGesturing] = useState(false);
  const [seekRevision, setSeekRevision] = useState(0);
  const [seekMs, setSeekMs] = useState<number | null>(null);
  const [inspector, setInspector] = useState<InspectorMode>(review ? "review" : "clip");
  // What is being brought in, said plainly while it uploads ("Importing your photo…"); null when nothing is.
  const [importing, setImporting] = useState<string | null>(null);
  // Add to your edit: from Assets or from this device, chosen first.
  const [adding, setAdding] = useState(false);
  // What Export makes: the film, or a photo as a picture; chosen in the sheet, Picture first when the edit is only photos.
  const [exportAs, setExportAs] = useState<"video" | "picture">("video");
  // Something tapped on the picture (a text or an overlay): its settings open and come into view. `at` tells taps apart.
  const [canvasPick, setCanvasPick] = useState<{ kind: "text" | "overlay"; id: string; at: number } | null>(null);
  // Something that finished out of sight, said once: a trimmed clip saved, an export ready, a take being scored.
  const [note, setNote] = useState<{ text: string; href?: string; link?: string } | null>(null);
  // A paid run being started from its confirmation: the sheet stays, saying so, until it has started.
  const [starting, setStarting] = useState(false);
  const watchedJobs = useRef<Set<string>>(new Set());
  // What the last request to the Editor answered (an export's job), for the step that sent it.
  const posted = useRef<unknown>(null);
  const [genScope, setGenScope] = useState<"all" | "picture" | "sound" | null>(null);
  // The clip whose transition is selected on the timeline, in place of the clip. `at` tells taps apart.
  const [join, setJoin] = useState<{ id: string; at: number } | null>(null);
  // Where Play transition stops by itself, on the edit's own time.
  const playUntil = useRef<number | null>(null);
  const [menu, setMenu] = useState<"clip" | "join" | "save" | "export" | null>(null);
  const clipAnchor = useRef<HTMLElement | null>(null);
  const [previewClip, setPreviewClip] = useState(false);
  // "frame": Reshoot from the frame in view (Use this frame), which goes in as the clip's start picture.
  const [paid, setPaid] = useState<"reshoot" | "score" | "hd" | "frame" | null>(null);
  const [hdMode, setHdMode] = useState<HdMode | null>(null);
  const frameBlob = useRef<Blob | null>(null);
  const [improve, setImprove] = useState<{ target: ImproveTarget; clipId: string | null } | null>(null);
  // Remove background on a photo or a clip in the edit: the cutout takes its place on the timeline, and Undo brings it back.
  const [cutout, setCutout] = useState<{ assetId: string; name: string; clipId: string; kind: "image" | "video" } | null>(null);
  // The model job a cutout started, if any: it lands through the clip's work, so a closed sheet still lands it, and only once.
  const cutoutJob = useRef<string | null>(null);
  const cutoutJobs = useRef(new Set<string>());
  // Clips have only the model way to remove a background: where the service offers no model for it, the tool is not shown.
  const { ready: rosterReady, roster } = useModelRoster();
  const clipCutout = rosterReady && rosterCutout(roster, "video") !== null;
  const clipCutoutRef = useRef(clipCutout);
  clipCutoutRef.current = clipCutout;
  // Photos the media bin lists, by id, so one dropped on the timeline is added as a photo with its name.
  const stillNames = useRef(new Map<string, string>());
  const [binRevision, setBinRevision] = useState(0);
  const [guides, setGuides] = useState(false);
  const importRef = useRef<HTMLInputElement>(null);
  const importAbort = useRef<AbortController | null>(null);
  const previewTrim = useRef<{ id: string; trimInMs: number; trimOutMs: number | null } | null>(null);
  const [playing, setPlaying] = useState(false);
  const [playheadMs, setPlayheadMs] = useState(0);
  const [uploading, setUploading] = useState<string | null>(null);
  const uploadLock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [finish, setFinishState] = useState<FinishOptions | undefined>(undefined);
  useEffect(() => {
    try { const raw = localStorage.getItem("riff.editor.finish"); if (raw) setFinishState(JSON.parse(raw) as FinishOptions); } catch { /* no saved choice */ }
  }, []);
  function setFinish(next: FinishOptions | undefined) {
    setFinishState(next);
    try { if (next) localStorage.setItem("riff.editor.finish", JSON.stringify(next)); else localStorage.removeItem("riff.editor.finish"); } catch { /* storage unavailable */ }
  }
  const [clipName, setClipName] = useState("");
  const [clipError, setClipError] = useState<string | null>(null);
  const [marking, setMarking] = useState(false);
  const [markupTool, setMarkupTool] = useState<"arrow" | "note" | null>(null);
  const [noteText, setNoteText] = useState("");
  const [comparing, setComparing] = useState(review === "side");
  const [shortcuts, setShortcuts] = useState(false);
  // What the saved sequence can undo or redo, as the server last said. Undo may be pressed while an edit is still saving:
  // the edit lands first, then this is read again, so an undo never goes out with nothing to undo.
  const history = useRef({ canUndo: initialData?.canUndo === true, canRedo: initialData?.canRedo === true });
  const lock = useRef(false);
  const groupRef = useRef<string | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const sourcePosition = useRef<{ id: string; assetId: string | null; ms: number } | null>(null);
  // The transition into the selected clip as it was last shown, to tell a change of it from a change of clip.
  const shownJoin = useRef<{ id: string; ms: number; kind: string | undefined } | null>(null);
  const readVersion = useRef(0);
  const quiet = useRef<Promise<void>>(Promise.resolve());
  const quietCount = useRef(0);
  const projectRef = useRef(initialProjectId);
  const sequenceRevision = useRef(typeof initialData?.sequenceRevision === "number" ? initialData.sequenceRevision : 0);
  const shotSources = useRef(new Map<string, string | null>((initialData?.shots ?? []).map(shot => [shot.id, shot.sourceShotId ?? shot.id])));
  const [edits] = useState(() => new OrderedSave<Record<string, unknown>>(async (key, patch) => {
    const slash = key.indexOf("/");
    const projectId = slash >= 0 ? key.slice(0, slash) : key;
    const clipId = slash >= 0 ? key.slice(slash + 1) : "";
    if (!projectId || !clipId) throw new Error("The edit could not be saved. Reload the page.");
    const { trimInMs, trimOutMs, ...authored } = patch;
    if (trimInMs !== undefined) {
      const got = await sendJson<{ revision: number; canUndo?: boolean; canRedo?: boolean }>("/api/editor", "POST", { action: "sequence-edit", projectId, expectedRevision: sequenceRevision.current,
        edit: { action: "trim", clipId, trimInMs, trimOutMs } });
      if (!got.ok) throw new Error(`${got.message} ${got.hint}`);
      sequenceRevision.current = got.data.revision ?? sequenceRevision.current + 1;
      history.current = { canUndo: got.data.canUndo ?? history.current.canUndo, canRedo: got.data.canRedo ?? history.current.canRedo };
      const revision = sequenceRevision.current;
      setData(current => current?.project?.id === projectId ? { ...current, sequenceRevision: revision, canUndo: got.data.canUndo ?? current.canUndo, canRedo: got.data.canRedo ?? current.canRedo } : current);
    }
    if (Object.keys(authored).length) {
      const shotId = clipId.startsWith("shot:") ? clipId.slice(5) : shotSources.current.get(clipId) ?? clipId;
      const got = await sendJson("/api/editor", "POST", { action: "patch-shot", projectId, shotId, patch: authored });
      if (!got.ok) throw new Error(`${got.message} ${got.hint}`);
    }
  }));

  const saveState = useSyncExternalStore(edits.subscribe, edits.snapshot, edits.snapshot);
  const { visitor } = useGuest();

  const load = useCallback(async () => {
    // A guest has no edit yet: an empty timeline, nothing read. Anything they change asks them to sign in first.
    if (visitor) { setData(GUEST_EDIT); return [] as EditorData["jobs"]; }
    const version = ++readVersion.current;
    const epoch = edits.epoch;
    const got = await getJson<EditorData>(projectRef.current ? `/api/editor?project=${encodeURIComponent(projectRef.current)}` : "/api/editor", { revision: epoch });
    if (version !== readVersion.current) return;
    if (!got.ok) {
      setError({ message: "The edit could not be loaded.", hint: "Reload the page." });
      return;
    }
    if (epoch !== edits.epoch) return got.data.jobs;
    if (typeof got.data.sequenceRevision === "number") sequenceRevision.current = got.data.sequenceRevision;
    history.current = { canUndo: got.data.canUndo === true, canRedo: got.data.canRedo === true };
    shotSources.current = new Map(got.data.shots.map(shot => [shot.id, shot.sourceShotId ?? shot.id]));
    projectRef.current ??= got.data.project?.id ?? null;
    if (got.data.project) rememberProject(got.data.project.id);
    setError(null);
    setData({ ...got.data, shots: got.data.shots.map(row => ({ ...shotView(row), ...edits.overlay(`${got.data.project?.id}/shot:${authoredShotId(row)}`), ...edits.overlay(`${got.data.project?.id}/${row.id}`), ...(previewTrim.current?.id === row.id ? previewTrim.current : {}) })) });
    setSelectedId((prev) => prev ?? got.data.shots[0]?.id ?? null);
    return got.data.jobs;
  }, [edits, visitor]);

  // A project the person switched to is named in the address, so a reload or a shared link opens it.
  useEffect(() => onProjectChange(change => syncProjectQuery(change.to)), []);

  useEffect(() => {
    projectRef.current ??= selectedProject();
    // The page read the first view on the server. It stands when it is the project this tab is on; another tab may have moved the
    // server's current project, and then this tab reads its own, as it does without a first view.
    const first = initialData?.project?.id ?? null;
    if (first && (projectRef.current === null || projectRef.current === first)) {
      projectRef.current = first;
      rememberProject(first);
      return;
    }
    if (first) setSelectedId(initialShotId);
    void load();
  }, [load, initialData, initialShotId]);

  useEffect(() => {
    const onProject = () => {
      const id = selectedProject();
      if (!id || id === projectRef.current) return;
      projectRef.current = id;
      syncProjectQuery(id, true);
      setSelectedId(null);
      void load();
    };
    window.addEventListener("riff:project", onProject);
    return () => window.removeEventListener("riff:project", onProject);
  }, [load]);

  useEffect(() => watchJobs({ initial: data?.jobs ?? [], read: load, visible: () => !document.hidden }), [data?.jobs, load]);

  // Saves and exports run as jobs: when one you started finishes, say so, with where to find it.
  useEffect(() => {
    for (const row of data?.jobs ?? []) {
      if (row.kind !== "trim" && row.kind !== "stitch" && row.kind !== "export") continue;
      if (row.status === "queued" || row.status === "running") { watchedJobs.current.add(row.id); continue; }
      if (!watchedJobs.current.delete(row.id)) continue;
      // A save or export that failed says so, with its reason and a way to report it, instead of just stopping.
      if (row.status === "failed") { setError({ message: row.error?.message ?? (row.kind === "trim" ? "The clip could not be saved." : "The video could not be exported."), hint: row.error?.hint ?? "Try again.", jobId: row.id, again: row.kind !== "trim" }); continue; }
      if (row.status !== "succeeded") continue;
      if (row.kind === "trim") setNote({ text: "The trimmed clip is saved to Assets.", href: "/library", link: "See it in Assets" });
      else if (data?.stitchAssetId) setNote({ text: "Your video is ready.", href: `/api/media/${data.stitchAssetId}?download=1`, link: "Download the video" });
    }
  }, [data?.jobs, data?.stitchAssetId]);
  useEffect(() => {
    if (!note) return;
    const id = window.setTimeout(() => setNote(null), 12_000);
    return () => window.clearTimeout(id);
  }, [note]);

  useEffect(() => {
    if (!exporting || busy) return;
    const live = data?.jobs.some(
      (job) => (job.kind === "stitch" || job.kind === "export") && (job.status === "queued" || job.status === "running"),
    );
    const failed = data?.jobs.some((job) => (job.kind === "stitch" || job.kind === "export") && job.status === "failed");
    if (!live && (data?.stitchAssetId || failed)) setExporting(false);
  }, [busy, data, exporting]);

  useEffect(() => {
    const onVis = () => {
      if (document.hidden) return;
      void load();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [load]);

  const shots = data?.shots ?? [];
  const shotsRef = useRef(shots);
  shotsRef.current = shots;
  const selected = selectedId === "" ? null : shots.find((row) => row.id === selectedId) ?? shots.find(row => row.sourceShotId === selectedId) ?? shots[0] ?? null;
  const trim = selected && trimDraft?.id === selected.id ? trimDraft : selected ? trimDraftOf(selected) : null;
  const rangeInvalid = Boolean(trim && selected && !parseTrim(trim, selected.durationMs));
  const selectedIndex = selected ? shots.findIndex((row) => row.id === selected.id) : -1;
  const linkedJob = data?.jobs.find(item => item.id === linkedJobId);
  const linkedFile = linkedJob && ["stitch", "export", "trim"].includes(linkedJob.kind) ? linkedJob.result?.assetId : null;
  const job = linkedJob?.kind === "video" ? linkedJob : selected ? videoJobFor(data?.jobs ?? [], selected.sourceShotId ?? selected.id, selected.latestGenerationId, selected.id) : undefined;
  const { ready: frameReady, show: showFrame } = frame;
  useEffect(() => {
    if (linkedJobId && linkedJob && frameReady) showFrame("review");
  }, [linkedJobId, linkedJob?.id, frameReady, showFrame]);
  const saving = (data?.jobs ?? []).some((row) => row.kind === "trim" && (row.status === "queued" || row.status === "running"));
  const blocked = missingShotNumber(shots);
  const rendering = (data?.jobs ?? []).some(row => row.kind === "video" && (row.status === "queued" || row.status === "running"));
  const exportDisabled = rangeInvalid || gesturing || Boolean(importing) || rendering || Boolean(uploading) || busy || exporting || shots.length === 0 || blocked !== null;
  const editLocked = busy || Boolean(importing) || gesturing;
  const reviewLocked = editLocked || Boolean(uploading) || rendering || exporting || saving;
  const spec = selected?.spec as { blocking?: string; scene?: SceneSpec } | undefined;
  const layout = spec?.blocking && spec.scene ? spec.scene : null;
  // Make it HD finishes the take behind this clip, the same request Create sends for that take.
  const hdDraft = job && job.kind === "video" && job.status === "succeeded" && job.payload.quality !== "final" && !job.payload.improvedFrom ? job : null;
  const quote = useEstimate(paid && selected ? paid === "score" ? { kind: "qa", count: 1 } : paid === "hd" ? hdDraft ? {
    kind: "hd", jobId: hdDraft.id, durationSec: hdDraft.payload.durationSec ?? 4, references: hdDraft.payload.references ?? [], upscale: true,
    startImageAssetId: hdDraft.payload.startImageAssetId, lastImageAssetId: hdDraft.payload.lastImageAssetId, ...(hdMode ? { hdMode } : {}),
  } : null : {
    kind: job ? "reshoot" : "video", jobId: job?.id, projectId: data?.project?.id, prompt: selected.prompt,
    durationSec: layout?.durationSec ?? selected.authoredDurationSec ?? selected.durationSec,
    references: selected.references, startImageAssetId: selected.startImageAssetId, stylePresetId: selected.stylePresetId,
    ...(layout ? { aspectRatio: layout.aspect, layout: { durationSec: layout.durationSec, cuts: layout.cuts } } : {}),
  } : null);

  useEffect(() => {
    setTrimDraft(selected ? trimDraftOf(selected) : null);
  }, [selected?.id, selected?.trimInMs, selected?.trimOutMs, selected?.durationMs]);
  useEffect(() => registerProjectSave(async () => {
    if (rangeInvalid || gesturing || importing || lock.current) return false;
    await quiet.current;
    return edits.flush();
  }), [rangeInvalid, gesturing, importing, edits]);

  const [initialPane, setInitialPane] = useState(false);
  useEffect(() => {
    if (initialPane || !frame.ready) return;
    const query = new URL(window.location.href).searchParams;
    if (query.has("inspector") || query.get("workspace") === "controls") {
      frame.show(query.get("inspector") === "review" ? "review" : "settings");
    }
    setInitialPane(true);
  }, [frame.ready, frame.update, initialPane, review]);

  useEffect(() => {
    if (!initialPane || frame.inspector) return;
    const url = new URL(window.location.href);
    if (!url.searchParams.has("inspector") && url.searchParams.get("workspace") !== "controls") return;
    url.searchParams.delete("inspector");
    if (url.searchParams.get("workspace") === "controls") url.searchParams.delete("workspace");
    window.history.replaceState(null, "", url.pathname + url.search);
  }, [frame.inspector, initialPane]);


  useEffect(() => {
    if (!selected) { sourcePosition.current = null; setPlayheadMs(0); return; }
    const prior = sourcePosition.current;
    const sameSource = prior?.id === selected.id && prior.assetId === selected.assetId;
    let at = sameSource ? prior.ms : firstWholeMs(shots, selectedIndex);
    // A transition just added or changed is shown at once: where the playhead already is in it, or halfway through it.
    const joined = overlapMs(shots, selectedIndex), was = shownJoin.current, kind = joined ? selected.effects?.transitionIn?.kind : undefined;
    if (was?.id === selected.id && (was.ms !== joined || was.kind !== kind) && joined) {
      const into = was.ms ? (at - selected.trimInMs) / (selected.speed ?? 1) / was.ms : 1;
      at = Math.round(selected.trimInMs + (into < 1 ? into : 0.5) * joined * (selected.speed ?? 1));
      setPlaying(false);
    }
    shownJoin.current = { id: selected.id, ms: joined, kind };
    const point = positionInSequence(shots, selected.id, at);
    if (!point) return;
    sourcePosition.current = { id: selected.id, assetId: selected.assetId, ms: point.sourceMs };
    setPlayheadMs(point.timelineMs);
    if (!sameSource || prior.ms !== point.sourceMs) { setSeekMs(point.sourceMs); setSeekRevision(value => value + 1); }
  }, [shots, selected?.id, selected?.assetId]);

  function mediaTime(sourceMs: number) {
    if (!selected || sourcePosition.current?.id !== selected.id || sourcePosition.current.assetId !== selected.assetId) return;
    const point = positionInSequence(shots, selected.id, sourceMs); if (!point) return;
    sourcePosition.current = { id: selected.id, assetId: selected.assetId, ms: point.sourceMs };
    // A clip that has just taken over from a transition may be a few frames behind: the playhead waits for it, and never steps back.
    setPlayheadMs(shown => playing && point.timelineMs < shown && shown - point.timelineMs < 250 ? shown : point.timelineMs);
    if (playUntil.current !== null && point.timelineMs >= playUntil.current) setPlaying(false);
  }
  useEffect(() => { if (!playing) playUntil.current = null; }, [playing]);

  /** Puts the playhead at a moment of a clip, in the clip's own time. */
  function showClipAt(index: number, sourceMs: number) {
    const clip = shots[index]!;
    setSelectedId(clip.id); writeShotQuery(clip.id);
    sourcePosition.current = { id: clip.id, assetId: clip.assetId, ms: sourceMs };
    setSeekMs(sourceMs); setSeekRevision(value => value + 1);
    const point = positionInSequence(shots, clip.id, sourceMs);
    if (point) setPlayheadMs(point.timelineMs);
  }
  /** A transition selected on the timeline: the picture is halfway through it, and its settings open. */
  function selectJoin(id: string, showSettings = true) {
    const index = shots.findIndex(row => row.id === id), ms = overlapMs(shots, index);
    if (!ms || (rangeInvalid && id !== selected?.id)) return;
    setLinkedJobId(null); setPlaying(false);
    showClipAt(index, Math.round(shots[index]!.trimInMs + ms / 2 * (shots[index]!.speed ?? 1)));
    setJoin({ id, at: Date.now() });
    if (showSettings) inspect("effects");
  }
  /** Plays a transition from its first frame to a moment after its last, and stops there. */
  function playJoin(id: string) {
    const index = shots.findIndex(row => row.id === id), ms = overlapMs(shots, index);
    if (!ms || rangeInvalid) return;
    // On a phone the settings lie over the picture.
    if (frame.narrow) frame.update({ inspector: false });
    const start = clipStartsMs(shots)[index]!;
    showClipAt(index, shots[index]!.trimInMs);
    playUntil.current = start + Math.min(ms + 800, shotSpanMs(shots[index]!) - 100);
    setPlaying(true);
  }
  function removeJoin(id: string) {
    if (editLocked) return;
    const held = Boolean(document.activeElement?.closest(".timeline-join, .timeline-join-menu"));
    editEffects({ transitionIn: null }, id); setJoin(null);
    // The bar that had the keyboard is gone: the clip it led into takes it.
    if (held) requestAnimationFrame(() => document.querySelector<HTMLElement>(".timeline-block[aria-pressed=true]")?.focus());
  }

  function selectShot(id: string, keepPlaying = false, showInspector = false) {
    setLinkedJobId(null);
    if (rangeInvalid && id !== selected?.id) return;
    if (showInspector) frame.show();
    if (keepPlaying !== true) { setPlaying(false); setJoin(null); }
    const idx = shots.findIndex((row) => row.id === id);
    if (idx < 0) { setSelectedId(id); writeShotQuery(id); sourcePosition.current = null; setSeekMs(null); setSeekRevision(value => value + 1); return; }
    // The first moment that is all this clip's own: a transition into it still shows the clip before.
    showClipAt(idx, firstWholeMs(shots, idx));
  }

  function advanceShot(): boolean {
    if (!selected) return false;
    const next = nextPlayableShotId(shots, selected.id);
    if (!next) return false;
    selectShot(next, true);
    return true;
  }

  /** Small edits (text, speed, track clips) show at once and save in order, without locking the screen or waiting on a reload. */
  function quietEdit(edit: Record<string, unknown>, optimistic: (current: EditorData) => EditorData) {
    setData(current => current ? optimistic(current) : current);
    quietCount.current++;
    edits.invalidateReads();
    quiet.current = quiet.current.then(async () => {
      let failed: { message: string; hint: string } | null = null;
      try {
        if (!await edits.flush()) { failed = { message: "The edit could not be saved.", hint: "Retry the save." }; return; }
        const groupId = groupRef.current ?? sessionId();
        groupRef.current = groupId;
        const got = await sendJson<{ revision?: number }>("/api/editor", "POST", { projectId: projectRef.current, expectedRevision: sequenceRevision.current, action: "sequence-edit", edit, groupId });
        if (!got.ok) { failed = { message: got.message, hint: got.hint }; return; }
        if (typeof got.data?.revision === "number") sequenceRevision.current = got.data.revision;
        edits.invalidateReads();
      } catch {
        failed = { message: "The edit could not be saved.", hint: "Check the edit before trying again." };
      } finally {
        if (--quietCount.current === 0) await load();
        // The next change that saves clears an old error; a new one replaces it.
        setError(failed);
      }
    });
  }

  /** `ready` is asked once every waiting edit has saved, just before this goes out; false drops it quietly. */
  async function post(body: Record<string, unknown>, ready?: () => boolean): Promise<boolean> {
    if (lock.current || rangeInvalid || gesturing || importing) return false;
    lock.current = true;
    setBusy(true);
    try {
      await quiet.current;
      if (!await edits.flush()) return false;
      if (ready && !ready()) return false;
      const groupId = groupRef.current ?? sessionId();
      groupRef.current = groupId;
      const got = await sendJson<{ revision?: number }>("/api/editor", "POST", { projectId: data?.project?.id, expectedRevision: sequenceRevision.current, ...body, groupId });
      if (!got.ok) {
        setError({ message: got.message, hint: got.hint });
        return false;
      }
      posted.current = got.data ?? null;
      if (typeof got.data?.revision === "number") sequenceRevision.current = got.data.revision;
      edits.invalidateReads();
      setError(null);
      if (body.action === "select-project" && typeof body.projectId === "string") {
        projectRef.current = body.projectId;
        const url = new URL(window.location.href);
        url.searchParams.set("project", body.projectId); url.searchParams.delete("shot"); url.searchParams.delete("clip");
        window.history.replaceState(null, "", `${url.pathname}${url.search}`);
      }
      await load();
      return true;
    } catch {
      setError({ message: "The action could not be started.", hint: "Check the edit before trying again." });
      return false;
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }

  async function onExport() {
    if (exportDisabled) return;
    setExporting(true);
    const ok = await post({ action: "export", ...(finish ? { finish } : {}) });
    if (!ok) { setExporting(false); return; }
    // The export the server answered with: a new one is watched until it ends; one already made for this same edit is
    // ready at once, and one that failed says why. Either way the person is told, never left with nothing.
    const job = posted.current as { id?: string; status?: string; result?: { assetId?: string } | null; error?: { message?: string; hint?: string } | null } | null;
    if (!job?.id) return;
    if (job.status === "queued" || job.status === "running") { watchedJobs.current.add(job.id); return; }
    setExporting(false);
    if (job.status === "succeeded" && job.result?.assetId) setNote({ text: "Your video is ready.", href: `/api/media/${job.result.assetId}?download=1`, link: "Download the video" });
    else if (job.status === "failed") setError({ message: job.error?.message ?? "The video could not be exported.", hint: job.error?.hint ?? "Try again.", jobId: job.id, again: true });
  }

  function onTrim(shotId: string, trimInMs: number, trimOutMs: number | null) {
    previewTrim.current = null;
    setData((cur) =>
      cur ? { ...cur, shots: withFittingJoins(cur.shots.map((row) => (row.id === shotId ? { ...row, trimInMs, trimOutMs } : row))) } : cur,
    );
    if (data?.project) edits.enqueue(`${data.project.id}/${shotId}`, { trimInMs, trimOutMs });
  }

  function onAuthoredPatch(patch: Partial<Pick<EditorShotView, "prompt" | "cameraPresetId" | "spec" | "durationSec">>) {
    if (!selected || !data?.project) return;
    const sourceId = authoredShotId(selected);
    edits.enqueue(`${data.project.id}/shot:${sourceId}`, { ...patch });
    setData(current => current ? { ...current, shots: current.shots.map(row => authoredShotId(row) === sourceId ? { ...row, ...patch } : row) } : current);
  }

  async function onSaveClip() {
    if (!selected?.assetId || selected.missing || busy || exporting || saving) return;
    const name = clipName.trim();
    if (!name || name.length > 80) {
      setClipError("The clip needs a name.");
      return;
    }
    setClipError(null);
    if (await post({ action: "save-clip", clipId: selected.id, shotId: selected.sourceShotId ?? selected.id, name })) setMenu(null);
  }

  function addMarkup(item: MarkupItem) {
    if (!selected) return;
    setData((cur) =>
      cur
        ? { ...cur, shots: cur.shots.map((row) => (row.id === selected.id ? { ...row, markup: [...row.markup, item] } : row)) }
        : cur,
    );
  }

  function onSaveMarkup() {
    if (!selected) return;
    void post({ action: "save-markup", clipId: selected.id, shotId: selected.sourceShotId ?? selected.id, markup: selected.markup });
  }

  /** A picture of the frame in view, uploaded as an asset of its own. Null (with the error shown) when it could not be. */
  async function uploadFrame(blob: Blob, name: string, line: string, failed: string): Promise<string | null> {
    uploadLock.current = true; setUploading(line);
    try {
      const up = await postUpload(new File([blob], name, { type: "image/png" }));
      const upData = (await up.json().catch(() => ({}))) as { assetId?: string };
      if (up.ok && upData.assetId) return upData.assetId;
      setError({ message: failed, hint: "Try again." });
      return null;
    } catch {
      setError({ message: failed, hint: "Try again." });
      return null;
    } finally { uploadLock.current = false; setUploading(null); }
  }

  /** `frame`: Reshoot from this frame (Use this frame). Otherwise a clip with mark-up sends its marked frame. */
  async function onReshoot(frame?: Blob) {
    if (!selected?.prompt.trim() || !data?.canGenerate || rendering || busy || exporting || saving || uploadLock.current) return;
    let startImageAssetId: string | undefined;
    let note: string | undefined;
    if (frame) {
      const id = await uploadFrame(frame, "frame.png", "Uploading the frame…", "The frame could not be saved.");
      if (!id) return;
      startImageAssetId = id;
    } else if (selected.markup.length > 0 && videoRef.current && selected.assetId) {
      let blob: Blob;
      try { blob = await compositeMarkupFrame(videoRef.current, selected.markup, selected.assetId); }
      catch { setError({ message: "The mark-up could not be saved.", hint: "Try again." }); return; }
      const id = await uploadFrame(blob, "markup.png", "Uploading your marked frame…", "The mark-up could not be saved.");
      if (!id) return;
      startImageAssetId = id;
      note = markupNote(selected.markup) || undefined;
    }
    // A shot on Model drafts it with no layout gets one first, in this same action.
    if (CAN_BLOCK && needsLayout(selected) && data?.canvas) {
      setLayoutLine("Blocking the shot…");
      const sourceId = authoredShotId(selected);
      // Drafting a layout is rare in the Editor, so its code is downloaded when a reshoot needs it.
      const { draftMissingLayouts } = await import("@/ui/blocking/shot-blocking");
      const done = await draftMissingLayouts([{ ...selected, id: sourceId, durationSec: selected.authoredDurationSec ?? selected.durationSec }], nearestAspect(data.canvas), async (_id, spec) => { onAuthoredPatch({ spec }); return true; });
      setLayoutLine(null);
      if (!done.ok) { setError({ message: done.message, hint: "Nothing was reshot." }); return; }
    }
    await post({ action: "reshoot", clipId: selected.id, shotId: selected.sourceShotId ?? selected.id, startImageAssetId, note });
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (gesturing) return;
      if (document.querySelector?.("dialog[open]") || (e.target as HTMLElement | null)?.closest?.("[data-media-actions]")) return;
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        if (!exportDisabled) setMenu("export");
        return;
      }
      const target = e.target as HTMLElement | null;
      const typing = Boolean(target && (target.tagName === "TEXTAREA" || target.tagName === "INPUT" || target.isContentEditable));
      if (isPlainKey(e, " ") && !typing && !target?.closest("button, a, summary, [role=slider], [role=combobox]")) {
        e.preventDefault();
        if (selected?.assetId && !selected.missing) setPlaying((p) => !p);
        return;
      }
      if (isPlainKey(e, "?") && !typing) { e.preventDefault(); setShortcuts(true); return; }
      if (isPlainKey(e, "s") && !typing && selected) { e.preventDefault(); void command("split"); return; }
      if (isPlainKey(e, "d") && !typing && selected) { e.preventDefault(); void command("duplicate"); return; }
      if (isPlainKey(e, "g") && !typing && selected && selected.media !== "still") { e.preventDefault(); setGenScope("all"); return; }
      if ((e.key === "Delete" || e.key === "Backspace") && !typing && selected && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); if (join?.id === selected.id) removeJoin(join.id); else void command("remove"); return; }
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "z" && !typing) { e.preventDefault(); void command(e.shiftKey ? "redo" : "undo"); return; }
      if (e.altKey && !e.metaKey && !e.ctrlKey && !typing && selected && ["ArrowLeft", "ArrowRight"].includes(e.key)) {
        e.preventDefault();
        moveClip(selected.id, selectedIndex + (e.key === "ArrowLeft" ? -1 : 1));
        return;
      }
      if (isPlainKey(e, "j") && !typing) {
        const idx = selected ? shots.findIndex((row) => row.id === selected.id) : -1;
        const next = shots[idx + 1];
        if (next) {
          e.preventDefault();
          selectShot(next.id);
        }
        return;
      }
      if (e.key === "Escape" && !typing) {
        e.preventDefault();
        if (marking) { setMarking(false); setMarkupTool(null); }
        else if (comparing) { setComparing(false); writeReviewQuery(false); }
        else if (join) setJoin(null);
        else { setSelectedId(""); setPlaying(false); writeShotQuery(null); }
        return;
      }
      if (isPlainKey(e, "r") && !typing && selected && data?.canGenerate) {
        e.preventDefault();
        inspect("review");
        requestAnimationFrame(() => {
          const action = [...document.querySelectorAll<HTMLButtonElement>(".kit-take-review button")].find(button => button.textContent?.trim() === "Reshoot");
          action?.focus();
        });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  useEffect(() => {
    const readInspector = () => {
      const url = new URL(window.location.href); const value = url.searchParams.get("inspector");
      setInspector(value === "clip" || value === "effects" || value === "tracks" || value === "generation" || value === "review" ? value : url.searchParams.get("review") === "side" ? "review" : "clip");
      setComparing(url.searchParams.get("review") === "side");
    };
    readInspector(); window.addEventListener("popstate", readInspector);
    return () => { window.removeEventListener("popstate", readInspector); importAbort.current?.abort(); };
  }, []);
  function inspect(next: typeof inspector) {
    setInspector(next); frame.update({ inspector: true, tab: next === "review" ? "review" : "settings" }); const url = new URL(window.location.href); url.searchParams.set("inspector", next);
    window.history.pushState(null, "", `${url.pathname}${url.search}`);
  }
  function seek(ms: number) {
    if (rangeInvalid) return;
    setPlaying(false);
    const starts = clipStartsMs(shots), within = (at: number) => ms >= starts[at]! && ms < starts[at]! + shotSpanMs(shots[at]!);
    // Where two clips overlap, the one already selected stays so. Otherwise it is the first that is on, or the last clip.
    const first = shots.findIndex((shot, at) => ms < starts[at]! + shotSpanMs(shot));
    const at = selectedIndex >= 0 && within(selectedIndex) ? selectedIndex : first < 0 ? shots.length - 1 : first;
    const shot = shots[at];
    if (!shot) return;
    if (join && (shot.id !== join.id || ms >= starts[at]! + overlapMs(shots, at))) setJoin(null);
    showClipAt(at, Math.max(shot.trimInMs, Math.min((shot.trimOutMs ?? shot.durationMs) - 1, Math.round(shot.trimInMs + (ms - starts[at]!) * (shot.speed ?? 1)))));
  }
  function splitAtMs(): number {
    const clip = selected!;
    return Math.round(clip.trimInMs + (playheadMs - (clipStartsMs(shots)[selectedIndex] ?? 0)) * (clip.speed ?? 1));
  }
  function editEffects(patch: Record<string, unknown>, clipId = selected?.id) {
    if (!clipId) return;
    quietEdit({ action: "effects", clipId, effects: patch }, current => ({ ...current, shots: withFittingJoins(current.shots.map(shot => {
      if (shot.id !== clipId) return shot;
      const effects: Record<string, unknown> = { ...shot.effects, ...patch };
      for (const key of Object.keys(patch)) if (patch[key] === null) delete effects[key];
      const next = effects as NonNullable<EditorShotView["effects"]>;
      return { ...shot, effects: next, speed: next.speed, transitionMs: next.transitionIn?.durationMs };
    })) }));
  }
  function moveText(clipId: string, textId: string, startMs: number, endMs: number) {
    const clip = shots.find(shot => shot.id === clipId);
    if (!clip) return;
    editEffects({ texts: (clip.effects?.texts ?? []).map(row => row.id === textId ? { ...row, startMs, endMs } : row) }, clipId);
  }
  async function addTrackClip(track: "overlay" | "music", media: NonNullable<EditorData["media"]>[number]) {
    const base = { id: newId("clip"), assetId: media.assetId, title: media.title, sourceDurationMs: media.durationMs, trimInMs: 0, trimOutMs: null, startMs: Math.max(0, Math.round(playheadMs)) };
    const edit = track === "overlay"
      ? { action: "overlayAdd", overlay: { ...base, x: 0.8, y: 0.8, scale: 0.3, opacity: 1, volume: 0 } }
      : { action: "musicAdd", music: { ...base, volume: 1 } };
    if (await post({ action: "sequence-edit", edit })) inspect("tracks");
  }
  /** A photo laid over the edit at the playhead: centred, a third of the width, held for a few seconds, silent. */
  async function addPhotoOverlay(photo: { assetId: string; name: string }) {
    const id = newId("clip");
    const overlay = { id, assetId: photo.assetId, title: photo.name || "Photo", media: "still", sourceDurationMs: STILL_SOURCE_MS, trimInMs: 0, trimOutMs: STILL_DEFAULT_MS, startMs: Math.max(0, Math.round(playheadMs)), x: 0.5, y: 0.5, scale: 0.35, opacity: 1, volume: 0 };
    if (await post({ action: "sequence-edit", edit: { action: "overlayAdd", overlay } })) { inspect("tracks"); setCanvasPick({ kind: "overlay", id, at: Date.now() }); }
  }
  function pickOnCanvas(what: { kind: "picture" } | { kind: "text"; id: string } | { kind: "overlay"; id: string }) {
    if (what.kind === "picture") { setCanvasPick(null); inspect("clip"); return; }
    setCanvasPick({ ...what, at: Date.now() });
    inspect(what.kind === "text" ? "effects" : "tracks");
  }
  function updateTrackClip(track: "overlay" | "music", id: string, patch: Record<string, unknown>) {
    quietEdit(
      { action: track === "overlay" ? "overlayUpdate" : "musicUpdate", ...(track === "overlay" ? { overlayId: id } : { musicId: id }), patch },
      current => track === "overlay"
        ? { ...current, overlays: (current.overlays ?? []).map(row => row.id === id ? { ...row, ...patch } : row) }
        : { ...current, music: (current.music ?? []).map(row => row.id === id ? { ...row, ...patch } : row) },
    );
  }
  async function removeTrackClip(track: "overlay" | "music", id: string) {
    await post({ action: "sequence-edit", edit: track === "overlay" ? { action: "overlayRemove", overlayId: id } : { action: "musicRemove", musicId: id } });
  }
  async function startEdit(edit: Record<string, unknown>): Promise<{ id: string } | { error: string }> {
    try {
      const groupId = groupRef.current ?? sessionId(); groupRef.current = groupId;
      const res = await fetch("/api/editor", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "edit-start", edit, groupId, projectId: projectRef.current }) });
      const body = (await res.json()) as { id?: string; message?: string; hint?: string };
      return res.ok && body.id ? { id: body.id } : { error: [body.message, body.hint].filter(Boolean).join(" ") || "The edit could not start." };
    } catch { return { error: "The edit could not start. Check your connection." }; }
  }
  /** The finished edit joins the timeline as a new clip or sound. Nothing already there is changed. */
  /**
   * Where a sound made for a clip lands: under the clip it was made for, from the part it was made for (or the clip's start),
   * with any of it that falls before the kept part trimmed off. A sound made for no clip lands at the playhead.
   */
  function soundPlace(clipId: string | null, spanStartMs: number | undefined): { atMs?: number; trimInMs?: number } {
    const clip = clipId ? shotsRef.current.find(row => row.id === clipId) : null;
    if (!clip) return {};
    const madeFrom = spanStartMs ?? 0;
    const from = Math.max(madeFrom, clip.trimInMs);
    const at = positionInSequence(shotsRef.current, clip.id, from);
    return at ? { atMs: at.timelineMs, trimInMs: from - madeFrom } : {};
  }
  async function finishEdit(result: { assetId: string; kind: "video" | "audio"; durationMs: number | null; name: string; atMs?: number; trimInMs?: number }) {
    if (result.kind === "video") {
      const groupId = groupRef.current ?? sessionId(); groupRef.current = groupId;
      const added = await sendJson<{ projectId: string; shotId: string }>("/api/editor", "POST", { action: "add-clip", projectId: projectRef.current, assetId: result.assetId, name: result.name.slice(0, 80), groupId });
      if (added.ok) { projectRef.current = added.data.projectId; setSelectedId(added.data.shotId); writeShotQuery(added.data.shotId); edits.invalidateReads(); await load(); }
      else setError({ message: added.message, hint: added.hint });
      return;
    }
    await post({ action: "sequence-edit", edit: { action: "musicAdd", music: { id: newId("clip"), assetId: result.assetId, title: result.name, sourceDurationMs: result.durationMs ?? 1000, trimInMs: Math.max(0, Math.round(result.trimInMs ?? 0)), trimOutMs: null, startMs: Math.max(0, Math.round(result.atMs ?? playheadMs)), volume: 1 } } });
    inspect("tracks");
  }
  /** Waits for the action in flight (a save, a reshoot) so a finished job's result is never dropped for being early. */
  async function whenIdle() {
    for (let tries = 0; lock.current && tries < 200; tries++) await new Promise(resolve => setTimeout(resolve, 150));
  }

  /** Where a finished job's result goes: a new clip or sound, the clip's own new take, or a new picture in the bin. */
  async function landWork(work: ClipWork, result: WorkResult) {
    if (work.land === "bin") { setBinRevision(value => value + 1); return; }
    if (work.land === "still") {
      setBinRevision(value => value + 1);
      const picture = result.assetIds?.[0] ?? result.assetId;
      if (picture && work.clipId) { await whenIdle(); if (await replaceStill(work.clipId, picture) && work.done) setNote({ text: work.done }); }
      return;
    }
    await whenIdle();
    if (work.land === "add") {
      if (result.assetId && (result.kind === "video" || result.kind === "audio")) await finishEdit({ assetId: result.assetId, kind: result.kind, durationMs: result.durationMs ?? null, name: work.name, ...soundPlace(work.clipId, result.spanStartMs) });
      return;
    }
    // The clip shows the new take; Undo brings back the one it had. A take the server already put on the clip changes nothing.
    await load();
    const clip = shotsRef.current.find(row => row.id === work.clipId);
    if (!clip || !result.assetId) return;
    const landed = result.generationId
      ? await post({ action: "pick-take", clipId: clip.id, shotId: authoredShotId(clip), generationId: result.generationId })
      : await post({ action: "sequence-edit", edit: { action: "replace", clipId: clip.id, assetId: result.assetId, generationId: null, sourceDurationMs: Math.max(1, Math.round(result.durationMs ?? clip.durationMs)) } });
    if (landed && work.done) setNote({ text: work.done });
  }
  /** A new picture in a photo's place on the timeline, keeping its length and look; Undo brings the old one back. */
  async function replaceStill(clipId: string, assetId: string): Promise<boolean> {
    return post({ action: "sequence-edit", edit: { action: "replace", clipId, assetId, generationId: null, sourceDurationMs: STILL_SOURCE_MS } });
  }
  /** Remove background on a photo or clip in the edit. Nothing starts until the sheet's own button; the price shows first. */
  function openCutout(target: { assetId: string; name: string; clipId: string; kind: "image" | "video" }) {
    cutoutJob.current = null;
    setCutout(target);
  }
  const clipWork = useClipWork({ onDone: landWork, onFailed: (work, message) => setError({ message, hint: "", jobId: work.id }) });

  async function startHd(draft: EditorJobView, clip: EditorShotView, reviewKey?: string) {
    const groupId = groupRef.current ?? sessionId(); groupRef.current = groupId;
    const got = await sendJson<{ id?: string; reviewRequired?: unknown }>("/api/jobs", "POST", { ...hdRequest(draft, hdMode ?? undefined, reviewKey), groupId });
    if (!got.ok) { setError({ message: got.message, hint: got.hint }); return; }
    if (got.data.reviewRequired || !got.data.id) { setError({ message: "The price of Make it HD changed.", hint: "Open it again to see the new price." }); return; }
    clipWork.add({ id: got.data.id, clipId: clip.id, land: "take", name: clip.title || "Clip" });
  }

  /** Use this frame: a picture of the frame in view, to reshoot from or to make a view of in Create. */
  async function takeFrame(next: "reshoot" | "view") {
    const video = videoRef.current;
    if (!video || !selected?.assetId || uploadLock.current) return;
    setPlaying(false);
    let blob: Blob;
    try { blob = await compositeMarkupFrame(video, [], selected.assetId); }
    catch { setError({ message: "The frame could not be read.", hint: "Let the clip load, then try again." }); return; }
    if (next === "reshoot") { frameBlob.current = blob; setPaid("frame"); return; }
    const id = await uploadFrame(blob, "frame.png", "Uploading the frame…", "The frame could not be saved.");
    // Edits waiting to save land first, so leaving for Create loses nothing.
    if (id && await edits.flush()) window.location.assign(`/generate?output=still&section=look&use=edit&refAsset=${encodeURIComponent(id)}`);
  }

  async function command(action: "undo" | "redo" | "split" | "duplicate" | "remove") {
    if ((action !== "undo" && action !== "redo") && !selected) return;
    const edit = action === "undo" || action === "redo" ? { action } : action === "split" ? { action, clipId: selected!.id, newId: newId("clip"), atMs: splitAtMs() } : action === "duplicate" ? { action, clipId: selected!.id, newId: newId("clip") } : { action, clipId: selected!.id };
    const undo = action === "undo" || action === "redo";
    const ok = await post({ action: "sequence-edit", edit }, undo ? () => history.current[action === "undo" ? "canUndo" : "canRedo"] : undefined);
    if (ok && action === "remove") { setSelectedId(null); setPlaying(false); writeShotQuery(null); }
    if (ok && "newId" in edit && typeof edit.newId === "string") { setSelectedId(edit.newId); writeShotQuery(edit.newId); setPlaying(false); setSeekMs(action === "split" ? splitAtMs() : selected!.trimInMs); }
  }
  /** Brings files in as clips and photos, in order. Answers the last one placed on the timeline, for the step a start card promised. */
  async function importClips(files: FileList | File[] | null): Promise<{ assetId: string; clipId: string; name: string; kind: "image" | "video" } | null> {
    if (!files?.length || importAbort.current || lock.current) return null;
    if (!await edits.flush()) return null;
    let last: { assetId: string; clipId: string; name: string; kind: "image" | "video" } | null = null;
    const controller = new AbortController(); importAbort.current = controller; setImporting(importLine(Array.from(files))); setError(null);
    try {
      for (const file of Array.from(files)) {
        const upload = await postUpload(file, { signal: controller.signal });
        const result = await upload.json() as { assetId?: string; message?: string; hint?: string };
        if (!upload.ok || !result.assetId) throw new Error(result.message ?? "The clip could not be imported.");
        if (controller.signal.aborted) break;
        if (file.type.startsWith("image/")) {
          const name = (file.name.replace(/\.[a-z0-9]+$/i, "").trim() || "Photo").slice(0, 80);
          // Named as it came, like an imported clip, so it is kept in Assets (Stills) and offered in the Editor's lists.
          await sendJson(`/api/library/generated/${encodeURIComponent(result.assetId)}`, "PUT", { name });
          const clipId = await addStill(result.assetId, name); if (clipId) last = { assetId: result.assetId, clipId, name, kind: "image" }; setBinRevision(value => value + 1); continue;
        }
        const groupId = groupRef.current ?? sessionId(); groupRef.current = groupId;
        const added = await sendJson<{ projectId: string; shotId: string }>("/api/editor", "POST", { action: "add-clip", projectId: projectRef.current, assetId: result.assetId, name: file.name.slice(0, 80), groupId });
        if (!added.ok) throw new Error(added.message);
        projectRef.current = added.data.projectId; setSelectedId(added.data.shotId); writeShotQuery(added.data.shotId); edits.invalidateReads(); await load();
        // Adding a clip answers its id on the timeline (as `shotId`), which is what Remove background replaces.
        last = { assetId: result.assetId, clipId: added.data.shotId, name: (file.name.replace(/\.[a-z0-9]+$/i, "").trim() || "Clip").slice(0, 80), kind: "video" };
      }
    } catch (cause) { if (!controller.signal.aborted) setError({ message: cause instanceof Error ? cause.message : "The clip could not be imported.", hint: "Check the file and try again. Clips already imported are still here." }); }
    finally { importAbort.current = null; setImporting(null); if (importRef.current) importRef.current.value = ""; }
    return last;
  }
  // Files from a start card (someone arriving from a tool page): imported as if chosen here, then the step the card promised.
  const importRef2 = useRef(importClips);
  importRef2.current = importClips;
  useEffect(() => {
    const take = (event: Event) => {
      const { files, then } = (event as CustomEvent<StartFiles>).detail;
      // A clip's cutout is a model's work: it opens only where the service offers one, as its tools are shown only there.
      void importRef2.current(files).then(last => { if (then === "remove-background" && last && (last.kind === "image" || clipCutoutRef.current)) { cutoutJob.current = null; setCutout(last); } });
    };
    window.addEventListener(START_FILES_EVENT, take);
    return () => window.removeEventListener(START_FILES_EVENT, take);
  }, []);
  /**
   * Clips and photos brought on Home to start a film from, already in Assets: laid on this new edit in the order they were
   * brought, a clip as a clip and a photo held, as an import lays them.
   */
  async function placeBrought(items: EditStartItem[]) {
    if (importAbort.current || lock.current) return;
    const controller = new AbortController(); importAbort.current = controller;
    setImporting(importLine(items.map(item => ({ type: item.kind === "image" ? "image/" : "video/" })))); setError(null);
    let placed = 0;
    try {
      for (const item of items) {
        if (controller.signal.aborted) break;
        if (item.kind === "image") { if (await addStill(item.assetId, item.name)) placed++; continue; }
        const groupId = groupRef.current ?? sessionId(); groupRef.current = groupId;
        const added = await sendJson<{ projectId: string; shotId: string }>("/api/editor", "POST", { action: "add-clip", projectId: projectRef.current, assetId: item.assetId, name: item.name, groupId });
        if (!added.ok) throw new Error(`${added.message} ${added.hint}`.trim());
        projectRef.current = added.data.projectId; setSelectedId(added.data.shotId); writeShotQuery(added.data.shotId); edits.invalidateReads(); await load();
        placed++;
      }
      const photos = items.some(item => item.kind === "image"), clips = items.some(item => item.kind === "video");
      if (placed) setNote({ text: photos && clips ? "Your clips and photos are on the timeline in the order you added them." : items.length === 1 ? `Your ${photos ? "photo" : "clip"} is on the timeline.` : `Your ${photos ? "photos" : "clips"} are on the timeline in the order you added them.` });
    } catch (cause) {
      if (!controller.signal.aborted) setError({ message: cause instanceof Error ? cause.message : "Your clips could not be placed.", hint: "They are kept in Assets: add them from there." });
    } finally { importAbort.current = null; setImporting(null); }
  }
  // What Home brought for this project is laid on its timeline once, when the project first loads here.
  const placeRef = useRef(placeBrought);
  placeRef.current = placeBrought;
  const startTaken = useRef(false);
  const loadedProject = data?.project?.id ?? null;
  useEffect(() => {
    if (!loadedProject || startTaken.current || visitor) return;
    startTaken.current = true;
    const items = takeEditStart(loadedProject);
    if (items) void placeRef.current(items);
  }, [loadedProject, visitor]);
  async function addMedia(assetId: string) {
    const sound = data?.sounds?.find(item => item.assetId === assetId);
    if (sound) { await addTrackClip("music", sound); return; }
    const media = data?.media?.find(item => item.assetId === assetId);
    if (!media) { const name = stillNames.current.get(assetId); if (name !== undefined) await addStill(assetId, name); return; }
    await post({ action: "sequence-edit", edit: { action: "add", clip: { id: newId("clip"), shotId: media.shotId, generationId: media.generationId, assetId, title: media.title, followShot: false, sourceDurationMs: media.durationMs, trimInMs: 0, trimOutMs: null } } });
  }
  /** A photo on the timeline: it holds for three seconds at first, and is trimmed like any clip. */
  async function addStill(assetId: string, name: string): Promise<string | null> {
    const id = newId("clip");
    if (!await post({ action: "sequence-edit", edit: { action: "add", clip: { id, shotId: null, generationId: null, assetId, title: (name || "Photo").slice(0, 80), media: "still", followShot: false, sourceDurationMs: STILL_SOURCE_MS, trimInMs: 0, trimOutMs: STILL_DEFAULT_MS } } })) return null;
    setSelectedId(id); writeShotQuery(id);
    return id;
  }

  function moveClip(id: string, toIndex: number) {
    if (toIndex < 0 || toIndex >= shots.length) return;
    void post({ action: "reorder", clipId: id, shotId: id, toIndex });
  }

  async function confirmPaid() {
    if (!paid || !quote || quote.reviewError || reviewLocked || starting) return;
    setStarting(true);
    try {
      if (paid === "reshoot") { await onReshoot(); return; }
      if (paid === "frame") { const blob = frameBlob.current; frameBlob.current = null; if (blob) await onReshoot(blob); return; }
      if (paid === "hd") { if (hdDraft && selected) await startHd(hdDraft, selected, quote.reviewKey); return; }
      if (job) {
        const result = await sendJson(`/api/jobs/${encodeURIComponent(job.id)}`, "POST", { action: "score-again" });
        if (result.ok) { setNote({ text: "Scoring the take again. The new score shows in Review." }); await load(); }
        else setError({ message: result.message, hint: result.hint });
      }
    } finally { setStarting(false); setPaid(null); }
  }

  const closeMenu = () => setMenu(null);
  const importFile = () => importRef.current?.click();
  /** Add to the edit: the choice of Assets or this device comes first, so a click never drops straight into the computer's files. */
  const addToEdit = () => setAdding(true);
  const aspect = data?.canvas ? data.canvas.width / data.canvas.height : aspectValue(data?.project?.aspectRatio ?? "") ?? 16 / 9;
  const fit = selected?.effects?.fit ?? data?.canvas?.fit ?? "pad";
  const saveEl = <SaveStatus queue={edits} previewing={gesturing || rangeInvalid} onReload={async () => {
    lock.current = true;
    setBusy(true);
    edits.invalidateReads();
    try { await load(); } finally { lock.current = false; setBusy(false); }
  }} />;
  const playingProps = { playing, onPlaying: setPlaying };
  // The clips either side, for the player: the one before while this clip's transition from it is on, and the one after where
  // it comes in with a transition of its own.
  const playerClip = (shot: EditorShotView | undefined): PlayerClip | null => shot?.assetId && !shot.missing ? { id: shot.id, assetId: shot.assetId, still: shot.media === "still", trimInMs: shot.trimInMs, trimOutMs: shot.trimOutMs, durationMs: shot.durationMs, effects: shot.effects, fit: shot.effects?.fit ?? data?.canvas?.fit ?? "pad" } : null;
  const joinedMs = overlapMs(shots, selectedIndex);
  const clipBefore = joinedMs && playheadMs < clipStartsMs(shots)[selectedIndex]! + joinedMs - 2 ? playerClip(shots[selectedIndex - 1]) : null;
  const clipAfter = overlapMs(shots, selectedIndex + 1) ? playerClip(shots[selectedIndex + 1]) : null;
  const effectsProps = selected ? { shot: selected, index: selectedIndex, disabled: editLocked, playheadInClipMs: Math.max(0, Math.round(playheadMs - (clipStartsMs(shots)[selectedIndex] ?? 0))), onEffects: editEffects } : null;
  const menuButton = "btn-quiet justify-start text-left";
  // The photo Export can save as a picture: the selected one, else the only kind of thing in the edit.
  const photoToExport = selected?.media === "still" ? selected : shots.find(shot => shot.media === "still") ?? null;
  /** A photo saved as a picture in its type and size; tells what was saved, or why not. */
  async function savePicture(clipId: string, picture: { format: PictureFormat; size: PictureSize }): Promise<{ assetId: string; name: string } | { error: string }> {
    if (!await edits.flush()) return { error: "The edit could not be saved. Try again." };
    const got = await sendJson<{ assetId: string; name: string }>("/api/editor", "POST", { action: "save-picture", projectId: projectRef.current, clipId, picture });
    if (!got.ok) return { error: `${got.message} ${got.hint}`.trim() };
    setBinRevision(value => value + 1);
    return got.data;
  }
  const exportButton = <button type="button" className="btn-primary cut label min-h-11 px-4" disabled={exportDisabled && !photoToExport} onClick={() => { setExportAs(shots.length > 0 && shots.every(shot => shot.media === "still") ? "picture" : "video"); setMenu("export"); }}>{exporting ? "Exporting…" : "Export"}</button>;
  const splitPosition = selected ? splitAtMs() : 0;
  const working = new Set(clipWork.work.flatMap(row => row.clipId ? [row.clipId] : []));
  const selectedWork = selected ? clipWork.work.filter(row => row.clipId === selected.id) : [];
  // Remove background on the selected clip: why it cannot run now, and whether its cutout is being made.
  const cutoutLock = !selected?.assetId || selected.missing ? "This clip has no media." : editLocked ? "Wait for the current change." : null;
  const cutoutRunning = selectedWork.some(row => cutoutJobs.current.has(row.id));
  const clipCutoutTarget = selected?.assetId ? { assetId: selected.assetId, name: selected.title || "Clip", clipId: selected.id, kind: "video" as const } : null;
  const frameReason = !data?.canGenerate ? "Add a draft video key in Settings." : reviewLocked ? "Wait for the current change." : !selected?.prompt.trim() ? "Describe the shot in Fix first." : null;
  // A delivery size reshapes the monitor; it is named beside Play, and opens Export, where it changes, back to Native too.
  const shapeName = deliveryLabel(data?.canvas);
  const shapeChip = shapeName ? <button type="button" className="btn-quiet min-h-11 whitespace-nowrap px-2 text-xs" data-delivery-chip="" title="Delivery size: change it in Export" aria-label={`Delivery size ${shapeName}. Change it in Export.`} onClick={() => { setExportAs("video"); setMenu("export"); }}>{shapeName}</button> : null;
  const frameAction = selected?.assetId && !selected.missing && !comparing && selected.media !== "still" ? <Menu label="Use this frame" align="start" groups={[{ items: [
    { label: "Reshoot from this frame", disabled: frameReason, onSelect: () => void takeFrame("reshoot") },
    { label: "Make a view in Create", disabled: uploading ? "Wait for the upload." : null, onSelect: () => void takeFrame("view") },
  ] }]} trigger={props => <button {...props} type="button" className="btn-quiet min-h-11" data-use-frame="">Use this frame</button>} /> : null;

  return <Workspace className={`editor-v3${data ? " editor-ready" : ""}`}>
    <CanvasHeader title="Editor" actions={<>
      <button type="button" className="kit-icon" aria-label="Undo" aria-keyshortcuts="Control+Z Meta+Z" title="Undo (⌘Z)" disabled={editLocked || saveState === "failed" || !(data?.canUndo || saveState === "dirty" || saveState === "saving")} onClick={() => void command("undo")}><span aria-hidden="true">↶</span></button>
      <button type="button" className="kit-icon" aria-label="Redo" aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z" title="Redo (⇧⌘Z)" disabled={editLocked || saveState !== "saved" || !data?.canRedo} onClick={() => void command("redo")}><span aria-hidden="true">↷</span></button>
    </>} more={<Menu label="Editor menu" groups={[{ items: [{ label: "Safe-area guides", checked: guides, onSelect: () => setGuides(!guides) }, ...(CAN_PLAN ? [{ label: "Open Planner", href: "/planner" }] : []), { label: "Open Create", href: "/generate" }] }, { items: [{ label: "Keyboard shortcuts", shortcut: "?", onSelect: () => setShortcuts(true) }] }]} trigger={props => <button {...props} type="button" className="kit-icon" aria-label="Editor menu" title="Editor menu"><span aria-hidden="true">⋯</span></button>} />} primary={exportButton}>
      {data ? saveEl : null}
    </CanvasHeader>

    <Canvas label="Program monitor" className="editor-canvas">
      <input ref={importRef} type="file" accept="video/mp4,video/webm,video/quicktime,image/png,image/jpeg,image/webp" multiple hidden aria-label="Import clips or photos" onChange={event => void importClips(event.target.files)} />
      <div className="editor-notices">
        {error ? <div role="alert" className="editor-notice editor-notice-dismiss"><span>{error.message} {error.hint}</span>{error.again ? <button type="button" className="btn-quiet min-h-11" disabled={exportDisabled} onClick={() => { setError(null); void onExport(); }}>Try again</button> : null}{error.jobId ? <button type="button" className="btn-quiet min-h-11" onClick={() => setReporting(error.jobId!)}>Report it</button> : null}<button type="button" className="kit-icon" aria-label="Dismiss" title="Dismiss" onClick={() => setError(null)}><CloseIcon /></button></div> : null}
        {layoutLine ? <div role="status" className="editor-notice" data-blocking-progress>{layoutLine}</div> : null}
        {!importing && !error && exporting ? <div className="editor-notice" data-export-progress=""><UploadStatus message="Exporting your video…" /></div> : null}
        {!importing && !error && !exporting && saving ? <div className="editor-notice" data-save-progress=""><UploadStatus message="Saving the trimmed clip to Assets…" /></div> : null}
        {note && !importing && !error && !exporting && !saving ? <div role="status" className="editor-notice editor-notice-dismiss" data-editor-note=""><span>{note.text}{note.href ? <> <a className="underline" href={note.href}>{note.link}</a></> : null}</span><button type="button" className="kit-icon" aria-label="Dismiss" title="Dismiss" onClick={() => setNote(null)}><CloseIcon /></button></div> : null}
        {importing ? <div className="editor-notice"><UploadStatus message={importing} /><button type="button" className={menuButton} onClick={() => importAbort.current?.abort()}>Cancel import</button></div> : null}
        <UploadStatus message={uploading} />
        {selected?.rangeAdjusted ? <p role="alert" className="editor-notice">Review this clip’s In and Out before exporting. Its saved trim exceeded the source.</p> : null}
      </div>
      {!data ? <EmptyState>{error ? "Reload the edit to continue." : <span role="status">Loading edit…</span>}</EmptyState> : !shots.length ? <EmptyState action={<button type="button" className="btn-outline label min-h-11 px-4" onClick={addToEdit}>Add clips or photos</button>}>Nothing in the edit yet.</EmptyState> : <div className="editor-monitor" tabIndex={-1} style={{ "--delivery-aspect": aspect } as CSSProperties} data-guides={guides || undefined}>
        {selected && comparing && selected.takes.length >= 2 ? <div className="editor-compare">
          {selected.takes.slice(0, 2).map(take => <EditorPlayer key={take.generationId} assetId={take.assetId} missing={false} {...playingProps} trimInMs={selected.trimInMs} trimOutMs={selected.trimOutMs} durationMs={selected.durationMs} prompt={selected.prompt} fit={fit} />)}
        </div> : selected ? <>
          <SoundPreview music={data.music ?? []} playheadMs={playheadMs} playing={playing} />
          <EditorPlayer clipId={selected.id} before={clipBefore} after={clipAfter} assetId={selected.missing ? null : selected.assetId} missing={selected.missing} {...playingProps} onClipEnd={advanceShot}
            trimInMs={selected.trimInMs} trimOutMs={selected.trimOutMs} durationMs={selected.durationMs} prompt={selected.prompt} fit={fit}
            downloadHref={!exporting && !linkedFile && data.stitchAssetId ? `/api/media/${data.stitchAssetId}?download=1` : null} effects={selected.effects}
            markup={selected.markup} markupTool={marking ? markupTool : null} noteText={noteText} onMarkupAdd={addMarkup}
            videoRef={videoRef} seekMs={seekMs} seekRevision={seekRevision} positionMs={playheadMs} totalMs={timelineDuration(shots)} onTime={mediaTime}
            area={selectedWork.find(row => row.region)?.region ?? null} frameAction={<>{frameAction}{shapeChip}</>} still={selected.media === "still"}
            onTextMove={editLocked ? undefined : (textId, x, y) => editEffects({ texts: (selected.effects?.texts ?? []).map(text => text.id === textId ? { ...text, x, y } : text) })}
            onSelect={pickOnCanvas} overlays={data.overlays ?? []} selectedOverlay={canvasPick?.kind === "overlay" ? canvasPick.id : null}
            onOverlayChange={editLocked ? undefined : (id, place) => updateTrackClip("overlay", id, place)} />
        </> : <EmptyState>Select a clip in the timeline.</EmptyState>}
      </div>}
    </Canvas>

    <ProjectAssets><EditorMediaBin media={data?.media ?? []} sounds={data?.sounds ?? []} disabled={editLocked} revision={binRevision} onAdd={id => { void addMedia(id); if (frame.narrow) frame.update({ project: false }); }} onImport={importFile}
      onStills={stills => { stillNames.current = new Map(stills.map(row => [row.assetId, row.name])); }} /></ProjectAssets>
    {data && shots.length ? <EditorTimeline working={working}
      shots={shots} selectedId={selected?.id ?? null} playheadMs={playheadMs} overlays={data.overlays} music={data.music}
      onSelect={id => selectShot(id, false, true)} onOpenTrim={() => inspect("clip")} onOpenTracks={() => inspect("tracks")} onOpenEffects={() => inspect("effects")} onGenerative={() => setGenScope("all")}
      onClipMenu={(id, anchor) => { if (id !== selected?.id) selectShot(id); clipAnchor.current = anchor; setMenu("clip"); }} onDropMedia={id => void addMedia(id)}
      selectedJoin={join?.id ?? null} onJoin={id => selectJoin(id)} onJoinRemove={removeJoin}
      onJoinMenu={(id, anchor) => { if (join?.id !== id) selectJoin(id, false); clipAnchor.current = anchor; setMenu("join"); }}
      onSplit={(shot, atMs) => void post({ action: "sequence-edit", edit: { action: "split", clipId: shot.id, newId: newId("clip"), atMs } })}
      onLaneMove={(track, id, startMs) => updateTrackClip(track, id, { startMs })} onTextMove={moveText} onTrim={onTrim} onMove={moveClip} onSeek={seek} disabled={editLocked}
      onGestureChange={active => { setGesturing(active); if (!active) { previewTrim.current = null; edits.invalidateReads(); } }}
      onTrimPreview={(id, trimInMs, trimOutMs) => { previewTrim.current = { id, trimInMs, trimOutMs }; edits.invalidateReads(); setData(current => current ? { ...current, shots: current.shots.map(shot => shot.id === id ? { ...shot, trimInMs, trimOutMs } : shot) } : current); }} /> : null}
    <Inspector name={selected ? `${selected.media === "still" ? "Photo" : "Clip"} · ${selected.title || selectedIndex + 1}` : "Inspector"}
      settings={selected && data && effectsProps && trim ? <EditorInspector key={selected.id} mode={inspector} shot={selected} aspect={nearestAspect(data.canvas)} disabled={reviewLocked}
        clip={selected.media === "still" ? <StillTools shot={selected} disabled={editLocked || !selected.assetId || selected.missing}
          onHold={ms => onTrim(selected.id, 0, ms)}
          onImprove={() => selected.assetId && setImprove({ target: { media: "image", assetId: selected.assetId, name: selected.title || "Photo" }, clipId: selected.id })}
          onRemoveBackground={() => selected.assetId && openCutout({ assetId: selected.assetId, name: selected.title || "Photo", clipId: selected.id, kind: "image" })}
          onExportPicture={() => { setExportAs("picture"); setMenu("export"); }} />
          : <><EffectsPanel section="clip" {...effectsProps} /><TrimFields clip={selected} draft={trim} disabled={editLocked} onChange={next => {
          setTrimDraft(next);
          const range = parseTrim(next, selected.durationMs);
          if (range) onTrim(selected.id, range.start, range.end);
        }} onRemove={() => onTrim(selected.id, 0, null)} />
          {clipCutout ? <ClipTools locked={cutoutLock} working={cutoutRunning} onRemoveBackground={() => { if (clipCutoutTarget) openCutout(clipCutoutTarget); }} /> : null}</>}
        look={<EffectsPanel section="look" finishAvailable={data.finishAvailable?.grade} pickText={canvasPick?.kind === "text" ? canvasPick : null} pickJoin={join?.id === selected.id ? join.at : null} onPlayJoin={joinedMs ? () => playJoin(selected.id) : undefined} {...effectsProps} />}
        sound={<TracksPanel overlays={data.overlays ?? []} music={data.music ?? []} media={data.media ?? []} sounds={data.sounds ?? []} playheadMs={playheadMs} disabled={editLocked} picked={canvasPick?.kind === "overlay" ? canvasPick : null}
          editPhotos={shots.flatMap(shot => shot.media === "still" && shot.assetId ? [{ assetId: shot.assetId, name: shot.title || "Photo" }] : [])}
          onAddPhoto={photo => void addPhotoOverlay(photo)} onAdd={(track, media) => void addTrackClip(track, media)} onUpdate={updateTrackClip} onRemove={(track, id) => void removeTrackClip(track, id)} />}
        onPrompt={prompt => onAuthoredPatch({ prompt })} onPromptCommit={() => { void edits.flush(); }} onCamera={cameraPresetId => onAuthoredPatch({ cameraPresetId })}
        onBlocking={patch => onAuthoredPatch(patch as never)} onGenerative={setGenScope} /> : undefined}
      sent={job ? <TakeSent words={job.payload.userText} prompt={job.payload.prompt} model={job.payload.model} references={picturesSent(job)} compile={job.payload.compile} /> : selected ? <p className="text-muted">This clip has no saved model request.</p> : undefined}
      review={linkedFile ? <div className="flex flex-col gap-4"><MediaPreviewButton assetId={linkedFile} name="Saved clip" kind="video" /><Link className="btn-quiet" href={`/api/media/${encodeURIComponent(linkedFile)}?download=1`}>Download</Link></div> : selected && data ? <EditorReview shot={selected} job={job} canGenerate={data.canGenerate} disabled={reviewLocked} marking={marking} markupTool={markupTool} noteText={noteText} comparing={comparing}
        onChange={load} onReshoot={() => setPaid("reshoot")} onScore={() => setPaid("score")}
        onHd={hdDraft ? () => { setHdMode(suggestedHdMode(hdDraft)); setPaid("hd"); } : undefined}
        onImprove={job?.status === "succeeded" && job.result?.assetId && !selected.missing ? () => setImprove({ target: { media: "video", assetId: job.result!.assetId!, jobId: job.id, aspectRatio: job.payload.aspectRatio ?? null, durationSec: job.payload.durationSec ?? null, name: selected.title || `Clip ${selectedIndex + 1}` }, clipId: selected.id }) : undefined} onToggleMark={() => { setMarking(on => !on); setMarkupTool(current => current ?? "arrow"); }}
        onMarkupTool={setMarkupTool} onNoteText={setNoteText} onSaveMarkup={onSaveMarkup}
        onCompare={() => { setComparing(!comparing); writeReviewQuery(!comparing); if (frame.narrow) frame.update({ inspector: false }); }}
        onPickTake={generationId => void post({ action: "pick-take", clipId: selected.id, shotId: authoredShotId(selected), generationId })} /> : undefined} />

    {menu === "clip" && selected ? <MenuList label="Clip actions" anchor={clipAnchor.current} onClose={closeMenu} groups={[
      { items: [
        selected.assetId && !selected.missing ? { label: "Preview", onSelect: () => { setPlaying(false); setPreviewClip(true); } } : null,
        { label: "Split at playhead", shortcut: "S", disabled: editLocked ? "Wait for the current change." : splitPosition <= selected.trimInMs || splitPosition >= (selected.trimOutMs ?? selected.durationMs) ? "Move the playhead inside the clip." : null, onSelect: () => void command("split") },
        { label: "Duplicate clip", shortcut: "D", disabled: editLocked ? "Wait for the current change." : null, onSelect: () => void command("duplicate") },
        { label: "Move earlier", shortcut: "Alt+ArrowLeft", disabled: editLocked ? "Wait for the current change." : selectedIndex <= 0 ? "This is the first clip." : null, onSelect: () => moveClip(selected.id, selectedIndex - 1) },
        { label: "Move later", shortcut: "Alt+ArrowRight", disabled: editLocked ? "Wait for the current change." : selectedIndex >= shots.length - 1 ? "This is the last clip." : null, onSelect: () => moveClip(selected.id, selectedIndex + 1) },
        selected.media === "still" ? null : { label: "Save trimmed clip to Assets", disabled: reviewLocked || !selected.assetId || selected.missing ? "This clip has no media to save." : null, onSelect: () => setMenu("save") },
        selected.media === "still" || !clipCutout ? null : { label: "Remove background", disabled: cutoutLock ?? (cutoutRunning ? "Its background is being removed." : null), onSelect: () => { if (clipCutoutTarget) openCutout(clipCutoutTarget); } },
        selected.media === "still" ? null : { label: "Recast this clip", disabled: !selected.assetId || selected.missing ? "This clip has no media to recast." : null, href: recastHref(selected) },
      ] },
      { items: [{ label: "Remove from timeline", tone: "danger", shortcut: "Delete", disabled: editLocked ? "Wait for the current change." : null, onSelect: () => void command("remove") }] },
    ]} /> : null}
    {menu === "join" && join ? <MenuList label="Transition actions" anchor={clipAnchor.current} onClose={closeMenu} groups={[
      { items: [{ label: "Play transition", onSelect: () => playJoin(join.id) }] },
      { items: [{ label: "Remove transition", tone: "danger", shortcut: "Delete", disabled: editLocked ? "Wait for the current change." : null, onSelect: () => removeJoin(join.id) }] },
    ]} /> : null}
    {previewClip && selected?.assetId ? <MediaPreview src={`/api/media/${selected.assetId}`} kind={selected.media === "still" ? "image" : "video"} name={selected.title || (selected.media === "still" ? "Selected photo" : "Selected clip")} onClose={() => setPreviewClip(false)} /> : null}

    {adding ? <Sheet title="Add to your edit" size="md" dismiss="light" onClose={() => setAdding(false)}>
      <div className="grid gap-4" data-add-to-edit="">
        <button type="button" className="btn-primary cut label min-h-11 w-full px-4" data-dialog-initial="" onClick={() => { setAdding(false); importFile(); }}>Upload from this device</button>
        <p className="label text-xs text-muted">Or pick from your Assets</p>
        <EditorMediaBin media={data?.media ?? []} sounds={data?.sounds ?? []} disabled={editLocked} revision={binRevision} onAdd={id => { setAdding(false); void addMedia(id); }} onImport={() => { setAdding(false); importFile(); }}
          onStills={stills => { stillNames.current = new Map(stills.map(row => [row.assetId, row.name])); }} />
      </div>
    </Sheet> : null}
    {menu === "save" ? <Sheet title="Save trimmed clip" size="sm" onClose={closeMenu} footer={<><button type="button" className="btn-quiet" onClick={closeMenu}>Cancel</button><button type="button" className="btn-outline cut label min-h-11 px-4" disabled={reviewLocked || !clipName.trim()} onClick={() => void onSaveClip()}>Save</button></>}>
      <label className="grid gap-2"><span className="label field-label">Clip name</span><input className="field" value={clipName} maxLength={80} onChange={event => { setClipName(event.target.value); setClipError(null); }} /></label>
      {clipError ? <p role="alert">{clipError}</p> : null}
    </Sheet> : null}

    {reporting ? <Sheet title="Report it" size="sm" dismiss="light" onClose={() => setReporting(null)}><FailureReport key={reporting} jobId={reporting} /></Sheet> : null}
    {menu === "export" ? <Sheet title="Export edit" size="md" onClose={closeMenu} footer={<><button type="button" className="btn-quiet" onClick={closeMenu}>{exportAs === "picture" ? "Done" : "Cancel"}</button>{exportAs === "video" ? <button type="button" className="btn-primary cut label min-h-11 px-4" disabled={exportDisabled} onClick={() => { closeMenu(); void onExport(); }}>Export video</button> : null}</>}>
      {photoToExport ? <div className="settings-segments mb-4" role="radiogroup" aria-label="Export as" data-export-as="">
        {(["video", "picture"] as const).map(kind => <label key={kind}><input type="radio" name="export-as" checked={exportAs === kind} onChange={() => setExportAs(kind)} /><span>{kind === "video" ? "Video" : "Picture"}</span></label>)}
      </div> : null}
      {exportAs === "picture" && photoToExport ? <PictureExport photo={{ id: photoToExport.id, title: photoToExport.title }} disabled={editLocked} onSave={options => savePicture(photoToExport.id, options)} /> : <>
        <DeliveryControl canvas={data?.canvas ?? null} disabled={editLocked || !data?.project} onChange={canvas => { void post({ action: "sequence-edit", edit: { action: "canvas", canvas } }); }} />
        <FinishControl value={finish} available={data?.finishAvailable} disabled={editLocked || exporting} onChange={setFinish} />
      </>}
    </Sheet> : null}

    {paid ? <Sheet title={paid === "score" ? "Score again" : paid === "hd" ? "Make it HD" : paid === "frame" ? "Reshoot from this frame" : "Reshoot"} label="Confirm generation" size="sm" onClose={() => { frameBlob.current = null; setPaid(null); }} footer={<><button type="button" className="btn-quiet" data-dialog-initial="" onClick={() => setPaid(null)}>Cancel</button><button type="button" className="btn-primary cut label min-h-11 px-4" disabled={reviewLocked || starting || !quote || Boolean(quote.reviewError)} onClick={() => void confirmPaid()}>{starting ? "Starting…" : "Let it rip"}</button></>}>
      {paid === "hd" ? <><div role="radiogroup" aria-label="How to make it HD">{(["upscale-draft", "rerender"] as const).map(mode => <button type="button" className="btn-quiet min-h-11" key={mode} role="radio" aria-checked={hdMode === mode} onClick={() => setHdMode(mode)}>{HD_MODE_LABELS[mode]}</button>)}</div>
        <p className="text-muted">{hdModeSays(hdMode)}</p></> : null}
      {paid === "frame" ? <p className="text-muted">The take starts from the frame you were looking at.</p> : null}
      <PriceLine estimate={quote} />
      {quote?.reviewError ? <p role="alert">{quote.reviewError}</p> : null}
    </Sheet> : null}

    {shortcuts ? <EditorShortcuts onClose={() => setShortcuts(false)} /> : null}
    <GenerativeEdits open={genScope !== null} scope={genScope ?? "all"} onClose={() => setGenScope(null)} clip={selected}
      shots={shots} sounds={data?.sounds ?? []} aspectRatios={["16:9", "9:16", "1:1", "4:5", "21:9"]} pictureAspect={aspect}
      frameMs={selected && sourcePosition.current?.id === selected.id ? sourcePosition.current.ms : selected?.trimInMs ?? 0} running={clipWork.work.length}
      onStart={startEdit} onStarted={started => clipWork.add({ id: started.id, clipId: started.op === "speech" ? null : selected?.id ?? null, land: "add", name: selected?.title || "Edit", region: started.region })} />
    {improve ? <ImproveTake target={improve.target} groupId={groupRef.current ?? sessionId()} onClose={() => setImprove(null)}
      onStarted={id => clipWork.add({ id, clipId: improve.clipId, land: improve.target.media === "image" ? (improve.clipId ? "still" : "bin") : "take", name: improve.target.name })} /> : null}
    {cutout ? <CutoutDialog asset={{ assetId: cutout.assetId, name: cutout.name, kind: cutout.kind }} inEdit onClose={() => setCutout(null)}
      onStarted={jobId => {
        // The model's cutout lands through the clip's work, so it takes its place even after the sheet is closed.
        cutoutJob.current = jobId; cutoutJobs.current.add(jobId);
        clipWork.add({ id: jobId, clipId: cutout.clipId, land: cutout.kind === "image" ? "still" : "take", name: cutout.name, done: CUTOUT_DONE });
      }}
      onSaved={assetId => {
        setBinRevision(value => value + 1);
        // A free cutout of a photo is saved here, with no job to follow: it takes the photo's place now.
        if (assetId && cutout.kind === "image" && !cutoutJob.current) void replaceStill(cutout.clipId, assetId).then(ok => { if (ok) setNote({ text: CUTOUT_DONE }); });
      }} /> : null}
  </Workspace>;
}
