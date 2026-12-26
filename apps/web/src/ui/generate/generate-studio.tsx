"use client";

import { TipLine } from "@/ui/engagement/engagement-ui";
import { refreshEngagement } from "@/ui/engagement/use-engagement";
import { reviewEstimateNow, sameQuote, useEstimate } from "@/ui/use-estimate";
import { pacingIssue } from "./pacing";
import { LayoutRedraft } from "@/ui/blocking/layout-redraft";
import { UploadStatus } from "@/ui/upload-status";

import { madeAgain, watchJobs } from "../job-polling";

import {
  pictureFaultNote,
  parseMemory,
  defaultNativeOutput,
  outputForModel,
  outputIssue,
  referenceRoomLine,
  type NativeOutput,
  applyLook,
  applyStyle,
  applyView,
  isRiffError,
  defaultProviderFor,
  defaultRoleForKind,
  expandAvatar,
  hasPhotorealFace,
  isLookPresetId,
  isStartFrameType,
  modelIdKey,
  shownIn, namedCast,
  overrideRoleValue,
  packPhraseFromNotes,
  parseRolePick,
  planFaceRoute,
  START_FRAME_MAX_BYTES,
  STYLE_PACKS,
  stylePhrase,
  type Estimate,
  type BudgetCaps,
  modelName,
  type ModelOverride,
  type StudioOutputCapabilities,
  type ImageUseAs,
  type ReferenceUse,
} from "@riff/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLedgerChange } from "@/ui/usage/usage-events";
import { TakeStage } from "./take-stage";
import { type HdMode, type JobView } from "./types";
import { HD_MODE_LABELS, hdModeSays, hdRequest, suggestedHdMode } from "@/ui/hd-request";
import { onProjectChange, rememberProject, selectedProject } from "@/ui/project-context";
import type { GenerateOutput } from "./types";
import type { GenerateMode } from "./steps";
import { PROMPT_LIMIT } from "./prompt-limits";
import { Composer } from "./composer";
import { ImproveButton, HARNESS_DEFAULT, type HarnessState } from "./harness-bar";
import { Workspace, CanvasHeader, Canvas, Dock, Inspector, SummaryChip, TakeSent, TakeReview, useAppFrame } from "@/ui/kit";
import { picturesSent } from "@/ui/pictures-sent";
import { savedPanes } from "@/ui/kit/pane-state";
import { useProject } from "@/ui/use-project";
import { Sheet } from "@/ui/dialog";
import { Select } from "@/ui/select";
import { PriceLine } from "@/ui/price-line";
import { freeAtSize, refreshFreeGenerations, useFreeGenerations, useModelLock } from "@/ui/model-access";
import { AddToEdit } from "@/ui/add-to-edit";
import { parseSceneSpec, type AspectRatio } from "@riff/core";
import { BLOCKING_OFF, type BlockingState } from "@/ui/blocking/blocking-switch";
import { BlockingSwitch, draftScene, readPendingDraft, waitForScene, writePendingDraft } from "@/ui/blocking/blocking-switch";
import { lazyModule, useIdlePreload } from "@/ui/lazy-module";
import { combineEstimates } from "@riff/core";
import { ModelControls, useOpenModels, type OverrideRole } from "./model-controls";
import { TakeStrip } from "./take-strip";
import { startStillFresh, takeGenerateStart, takeTryThis } from "./handoff";
import { canChooseView, visibleGenerateStep, parseGenerateMode, parseGenerateStep, parseImageUse, writeGenerateQuery, type GenerateStep } from "./steps";
import type { StylePackTile } from "@/ui/styles/style-row";
import { isPlainKey } from "@/ui/hotkeys";
import { getJson } from "@/settings/api";
import { fetchAllPages } from "@/settings/fetch-pages";
import { postUpload, uploadedAsset, UploadRefused } from "@/ui/upload-file";
import type { LibraryRow } from "@/ui/library/library-studio";
import type { AvatarRow } from "@/ui/library/avatars-studio";
import type { ImproveTarget } from "@/ui/improve/improve-take";
import { toolShown } from "@riff/core";
import { deployment } from "@/brand";
import { useGuest } from "@/ui/guest";
import { PICTURE_SHAPE } from "@/ui/picture-shape";

// Scene blocking is part of a deployment; where it is left out, Create offers no 3D layout (`deployment.ts`).
const CAN_BLOCK = toolShown(deployment, "blocking");
// The 3D layout editor is the largest part of Create and shows only once a shot is blocked, so it is downloaded then.
const layoutParts = lazyModule(() => import("@/ui/blocking/layout-parts"));
type LayoutParts = typeof import("@/ui/blocking/layout-parts");
// The sheets and dialogs a click opens load after the page, and once it is idle, so a first click does not wait for them.
const createSheets = lazyModule(() => import("./create-sheets"));
// The inspector's settings show only while the inspector is open, and it starts closed. Where it was left open it opens as soon as
// the page is drawn, so its settings start loading with the page there; elsewhere they load once the page is idle.
const createSettings = lazyModule(() => import("./create-settings"));
if (typeof window !== "undefined" && savedPanes("generate").inspector) createSettings.load().catch(() => {});

const SESSION_KEY = "riff.session";
const FORM_KEY = "riff.generate.form";
const DRAFT_SCOPE = "create";

type GenerateCapsView = {
  videoReferenceMax: number;
  imageReferenceMax: number;
  imageCountMax: number;
  imageTakesPromptOnly: boolean;
  imageEditReferenceMax: number;
  imageEditTakesPromptOnly: boolean;
  nativeAudio: boolean;
  outputs?: StudioOutputCapabilities;
};

type RefChip = { use: ReferenceUse; name: string; thumb: string | null };

type FormSnap = {
  overrideLook?: boolean;
  selectedCast?: string[];
  lens?: string;
  viewpoint?: string;
  savedStart?: { id: string; name: string } | null;
  endFrame?: { id: string; name: string } | null;
  harness?: HarnessState;
  formats: Record<GenerateOutput, NativeOutput>;
  prompt: string;
  mode: GenerateMode;
  output: GenerateOutput;
  useAs: ImageUseAs;
  step: GenerateStep;
  motionMode: "fast" | "advanced" | "advanced-face";
  motionClip: { assetId: string; name: string } | null;
  generateAudio: boolean;
  cameraPresetId: string | null;
  stylePresetId: string | null;
  refs: RefChip[];
  seed?: string;
  lookPresetId?: string | null;
  picks?: Partial<Record<OverrideRole, ModelOverride>>;
  blocking?: BlockingState;
};

function readForm(): Partial<FormSnap> {
  try {
    const raw = sessionStorage.getItem(FORM_KEY);
    if (!raw) return {};
    const row = JSON.parse(raw) as Partial<FormSnap>;
    return row && typeof row === "object" ? row : {};
  } catch {
    return {};
  }
}

// The preview of what is sent compiles the words, so its code loads once there are words: with the page when a draft comes back,
// when the words are first focused, or once the page is idle.
const promptParts = lazyModule(() => import("./prompt-parts"));
if (typeof window !== "undefined" && readForm().prompt?.trim()) promptParts.load().catch(() => {});

function sessionId(): string {
  const existing = sessionStorage.getItem(SESSION_KEY);
  if (existing) return existing;
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  let rand = "";
  for (const b of bytes) rand += alphabet[b % 32];
  const id = `group_${rand.padEnd(26, "0").slice(0, 26)}`;
  sessionStorage.setItem(SESSION_KEY, id);
  return id;
}

/** The strip lists the current project's takes, plus this tab's takes sent before a project was known. */
type Spent = { microUsd: number; estimated: boolean };
async function readJobs(groupId: string, takeId?: string): Promise<{ ok: true; items: JobView[]; spent: Spent | null } | { ok: false }> {
  const params = new URLSearchParams({ groupId, limit: "20" });
  const projectId = selectedProject();
  if (projectId) params.set("projectId", projectId);
  if (takeId) params.set("take", takeId);
  const res = await fetch(`/api/jobs?${params}`, { cache: "no-store" });
  if (!res.ok) return { ok: false };
  const data = (await res.json()) as { items?: JobView[]; spent?: Spent };
  return { ok: true, items: data.items ?? [], spent: data.spent ?? null };
}

function jobMode(job: JobView): GenerateMode {
  return job.payload.mode === "image" || job.payload.mode === "style" ? job.payload.mode : "text";
}

export function GenerateStudio({
  canGenerate,
  canImage,
  canImageEdit,
  videoReferenceMax: baseVideoReferenceMax,
  imageReferenceMax: baseImageReferenceMax,
  imageCountMax: baseImageCountMax,
  imageTakesPromptOnly: baseImageTakesPromptOnly,
  imageEditReferenceMax: baseImageEditReferenceMax,
  imageEditTakesPromptOnly: baseImageEditTakesPromptOnly,
  nativeAudio: baseNativeAudio,
  outputs: baseOutputs,
  initialOutput,
  initialRefId,
  initialRefAssetId,
  initialStep,
  initialSent,
  initialMode,
  initialUseAs,
  initialView,
  initialTake,
  initialScene,
  previewPick,
  settingsPicks,
}: {
  canGenerate: boolean;
  canImage: boolean;
  canImageEdit: boolean;
  videoReferenceMax: number;
  imageReferenceMax: number;
  imageCountMax: number;
  imageTakesPromptOnly: boolean;
  imageEditReferenceMax: number;
  imageEditTakesPromptOnly: boolean;
  nativeAudio: boolean;
  outputs?: StudioOutputCapabilities;
  initialOutput?: GenerateOutput;
  initialRefId?: string | null;
  /** A picture from Assets to attach as a reference when Create opens. */
  initialRefAssetId?: string | null;
  initialStep?: GenerateStep;
  initialSent?: boolean;
  initialMode?: GenerateMode;
  initialUseAs?: ImageUseAs;
  initialView?: string | null;
  initialTake?: { id: string; groupId: string | null; projectId: string | null };
  /** A layout-drafting job opened from History or Activity: its scene to look at, or why it has none. */
  initialScene?: { id: string; status: string; spec: unknown; line: string | null } | null;
  budget?: BudgetCaps;
  previewPick?: string;
  finalPick?: string;
  /** The Settings pick for each role Create can override, as `provider:id`. */
  settingsPicks?: Partial<Record<OverrideRole, string>>;
}) {
  const frame = useAppFrame();
  const projectData = useProject();
  const [overrideLook, setOverrideLook] = useState(initialMode === "style");
  const [blocking, setBlocking] = useState<BlockingState>(BLOCKING_OFF);
  const [selectedCast, setSelectedCast] = useState<string[]>([]);
  const [lens, setLens] = useState("");
  const [viewpoint, setViewpoint] = useState("");
  const [savedStart, setSavedStart] = useState<{ id: string; name: string } | null>(null);
  const [endFrame, setEndFrame] = useState<{ id: string; name: string } | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [improveTarget, setImproveTarget] = useState<ImproveTarget | null>(null);
  const [compareTakes, setCompareTakes] = useState(false);
  const outputChip = useRef<HTMLSpanElement>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // The layout step speaks inside the layout view, not over the prompt. `draftedFrom` is the words the layout was drafted from.
  const [layoutHint, setLayoutHint] = useState<string | null>(null);
  const [draftedFrom, setDraftedFrom] = useState<string | null>(null);
  const [staleKept, setStaleKept] = useState(false);
  const quoteInput = useRef("");
  const [replacementQuote, setReplacementQuote] = useState<{ key: string; estimate: Estimate } | null>(null);
  type PaidAction = { kind: "reshoot" | "hd" | "recover" | "score"; job: JobView } | { kind: "style"; pack: string };
  const [paid, setPaid] = useState<PaidAction | null>(null);
  const [hdMode, setHdMode] = useState<HdMode | null>(null);
  // This job's own model picks, by role. Settings are never changed from here.
  const [picks, setPicks] = useState<Partial<Record<OverrideRole, ModelOverride>>>({});
  const [pickedCaps, setPickedCaps] = useState<GenerateCapsView | null>(null);
  const [pickCapsError, setPickCapsError] = useState<string | null>(null);
  // The role whose model was just changed here: its size and length start from the new model's own, and its shape stays.
  const changedRole = useRef<OverrideRole | null>(null);
  const videoReferenceMax = pickedCaps?.videoReferenceMax ?? baseVideoReferenceMax;
  const imageReferenceMax = pickedCaps?.imageReferenceMax ?? baseImageReferenceMax;
  const imageCountMax = pickedCaps?.imageCountMax ?? baseImageCountMax;
  const imageTakesPromptOnly = pickedCaps?.imageTakesPromptOnly ?? baseImageTakesPromptOnly;
  const imageEditReferenceMax = pickedCaps?.imageEditReferenceMax ?? baseImageEditReferenceMax;
  const imageEditTakesPromptOnly = pickedCaps?.imageEditTakesPromptOnly ?? baseImageEditTakesPromptOnly;
  const nativeAudio = pickedCaps?.nativeAudio ?? baseNativeAudio;
  const outputs = pickedCaps?.outputs ?? baseOutputs;
  const pickKey = JSON.stringify([picks.videoPreview ?? null, picks.image ?? null, picks.imageEdit ?? null]);
  useEffect(() => {
    const own = JSON.parse(pickKey) as Array<ModelOverride | null>;
    const fitFormats = (outputs?: StudioOutputCapabilities) => {
      const role = changedRole.current;
      changedRole.current = null;
      if (!role) return;
      setFormats((current) => role === "videoPreview" ? { ...current, video: outputForModel(outputs?.video, current.video) }
        : { ...current, still: outputForModel(role === "imageEdit" ? outputs?.imageEdit : outputs?.image, current.still) });
    };
    if (!own.some(Boolean)) { setPickedCaps(null); setPickCapsError(null); fitFormats(baseOutputs); return; }
    const controller = new AbortController();
    const params = new URLSearchParams();
    if (own[0]) params.set("video", overrideRoleValue(own[0]));
    if (own[1]) params.set("image", overrideRoleValue(own[1]));
    if (own[2]) params.set("imageEdit", overrideRoleValue(own[2]));
    void getJson<GenerateCapsView>(`/api/generate/caps?${params}`, { signal: controller.signal }).then((got) => {
      if (controller.signal.aborted) return;
      if (!got.ok) { setPickCapsError(got.message ?? "That model could not be checked."); return; }
      setPickCapsError(null);
      setPickedCaps(got.data);
      fitFormats(got.data.outputs);
    }).catch(() => undefined);
    return () => controller.abort();
  }, [pickKey]);
  const [step, setStep] = useState<GenerateStep>(parseGenerateStep(initialStep));
  const [compareOpen, setCompareOpen] = useState(false);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [sentPreview, setSentPreview] = useState(false);
  const { visitor, ask: askSignIn } = useGuest();
  const [prompt, setPrompt] = useState("");
  const promptRef = useRef("");
  promptRef.current = prompt;
  const [formats, setFormats] = useState<Record<GenerateOutput, NativeOutput>>(() => ({ video: defaultNativeOutput(outputs?.video), still: defaultNativeOutput(outputs?.image) }));
  const [mode, setMode] = useState<GenerateMode>(parseGenerateMode(initialMode));
  const [uploading, setUploading] = useState<string | null>(null);
  const [startThumb, setStartThumb] = useState<string | null>(null);
  const [startFile, setStartFile] = useState<File | null>(null);
  const [startAsset, setStartAsset] = useState<{ file: File; id: string } | null>(null);
  useEffect(() => {
    if (!startFile) { setStartAsset(null); setUploading(current => current?.startsWith("Uploading start frame") ? null : current); return; }
    const controller = new AbortController();
    const file = startFile;
    setStartAsset(null);
    setUploading(`Uploading start frame · ${file.name}`); setDropError(null);
    void postUpload(file, { signal: controller.signal }).then(uploadedAsset).then(id => {
      if (!controller.signal.aborted) setStartAsset({ file, id });
    }).catch(cause => { if (!controller.signal.aborted) setDropError(cause instanceof UploadRefused ? cause.message : "The start frame could not be saved. Choose it again."); })
      .finally(() => { if (!controller.signal.aborted) setUploading(null); });
    return () => controller.abort();
  }, [startFile]);
  const [startName, setStartName] = useState<string | null>(null);
  const [dropError, setDropError] = useState<string | null>(null);
  const [motionMode, setMotionMode] = useState<"fast" | "advanced" | "advanced-face">("fast");
  const [motionFile, setMotionFile] = useState<File | null>(null);
  const [motionClip, setMotionClip] = useState<{ assetId: string; name: string } | null>(null);
  const [motionClips, setMotionClips] = useState<Array<{ id: string; name: string; assetId: string }>>([]);
  useEffect(() => {
    if (!motionFile) { setUploading(current => current?.startsWith("Uploading motion clip") ? null : current); return; }
    const controller = new AbortController(), file = motionFile;
    setUploading(`Uploading motion clip · ${file.name}`); setDropError(null);
    void postUpload(file, { signal: controller.signal }).then(uploadedAsset).then(assetId => {
      if (controller.signal.aborted) return;
      setMotionClip({ assetId, name: file.name }); setMotionFile(null);
    }).catch(cause => {
      if (controller.signal.aborted) return;
      setDropError(cause instanceof UploadRefused ? cause.message : "The motion clip could not be saved. Choose it again.");
      // A clip that was not kept is let go: there is nothing on the screen to take it off with, and it would hold Let it rip locked.
      setMotionFile(null);
    })
      .finally(() => { if (!controller.signal.aborted) setUploading(current => current?.startsWith("Uploading motion clip") ? null : current); });
    return () => controller.abort();
  }, [motionFile]);
  const [generateAudio, setGenerateAudio] = useState(false);
  const [seed, setSeed] = useState("");
  const [cameraPresetId, setCameraPresetId] = useState<string | null>(null);
  const [stylePresetId, setStylePresetId] = useState<string | null>(null);
  const [lookPresetId, setLookPresetId] = useState<string | null>(null);
  const [harness, setHarness] = useState<HarnessState>(HARNESS_DEFAULT);
  const effectiveStyle = overrideLook ? stylePresetId : projectData.look?.stylePackId ?? null;
  const effectiveLook = overrideLook ? lookPresetId : projectData.look?.lookPresetId ?? null;
  const effectivePhotoreal = overrideLook ? harness.photoreal : projectData.look?.photoreal ?? false;
  const patchHarness = (patch: Partial<HarnessState>) => setHarness(current => ({ ...current, ...patch }));
  // More like this is always a new take, even when the inputs look the same.
  const [forceNew, setForceNew] = useState(false);

  const [pickBest, setPickBest] = useState(false);
  const [refs, setRefs] = useState<RefChip[]>([]);
  const [output, setOutput] = useState<GenerateOutput>(initialOutput === "still" || initialUseAs === "edit" ? "still" : "video");
  const [useAs, setUseAs] = useState<ImageUseAs>(parseImageUse(initialUseAs));
  // The picked model's own prompt limit, read from its schema; Riff's only when the model lists none.
  const promptCaps = outputs?.[output === "still" ? (useAs === "edit" ? "imageEdit" : "image") : "video"];
  const promptLimit = promptCaps?.status === "ready" ? promptCaps.promptMax : PROMPT_LIMIT;
  const overrideRole: OverrideRole = output === "video" ? "videoPreview" : useAs === "edit" ? "imageEdit" : "image";
  const ownPick = picks[overrideRole] ?? null;
  const setOwnPick = (next: ModelOverride | null) => {
    changedRole.current = overrideRole;
    setPicks((current) => {
      const copy = { ...current };
      if (next) copy[overrideRole] = next;
      else delete copy[overrideRole];
      return copy;
    });
  };
  useOpenModels(overrideRole, settingsPicks?.[overrideRole] ?? "", ownPick, setOwnPick, false);
  // A picture on one of the free generations' models says so in place of its price (where models depend on credit).
  const freeGenerations = useFreeGenerations();
  // With no credit of one's own, a video or a picture after the free generations waits for credit (Locked until ready).
  const modelLock = useModelLock();
  // Free pictures are made at the model's default size or smaller; a larger one is paid from credit.
  const stillCaps = outputs?.[useAs === "edit" ? "imageEdit" : "image"];
  // A picture's size is one its model lists. Switching between a new picture and an edit switches models (Image, Image edit),
  // which may list other sizes: a size the new one lacks becomes its default. A restored size stays until then.
  const stillRole = useRef<"image" | "imageEdit">("image");
  useEffect(() => {
    const role = useAs === "edit" ? "imageEdit" : "image";
    if (stillRole.current === role || stillCaps?.status !== "ready") return;
    stillRole.current = role;
    if (!stillCaps.resolutions.length) return;
    setFormats(current => stillCaps.resolutions.includes(current.still.resolution) ? current : { ...current, still: { ...current.still, resolution: stillCaps.defaultResolution } });
  }, [useAs, stillCaps]);
  const freeSize = freeAtSize(freeGenerations, modelLock, ownPick ? overrideRoleValue(ownPick) : settingsPicks?.[overrideRole], stillCaps?.status === "ready" ? stillCaps.resolutions : [], formats.still.resolution);
  const freeLeft = output === "still" ? freeSize.freeLeft : null;
  const largerNeedsCredit = output === "still" && freeSize.needsCredit;
  const needsCredit = modelLock !== null && (output === "video" || modelLock.freeLeft <= 0 || largerNeedsCredit);
  const [viewAngleId, setViewAngleId] = useState<string | null>(initialView ?? null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [library, setLibrary] = useState<LibraryRow[]>([]);
  const [avatars, setAvatars] = useState<AvatarRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [drafting, setDrafting] = useState(false);
  // With blocking on, the canvas shows the layout or the takes; a new take goes back to the takes.
  const [canvasView, setCanvasView] = useState<"layout" | "takes">("takes");
  const ripAfterDraft = useRef(false);
  const mounted = useRef(true);
  const resumed = useRef(false);
  const [jobs, setJobs] = useState<JobView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(initialTake?.id ?? null);
  const [pendingPacks, setPendingPacks] = useState<string[]>([]);
  const groupRef = useRef<string | null>(null);
  const lock = useRef(false);
  const dispatching = useRef(false);
  const activeWork = useRef(false);
  const working = jobs.some(job => job.status === "queued" || job.status === "running" || job.qa?.status === "running");
  activeWork.current = working;
  const skipFormSave = useRef(true);
  const referenceLoad = useRef(false);
  // What the takes on this strip have cost so far, from the usage ledger (as Planner and Recast say it).
  const [spent, setSpent] = useState<Spent | null>(null);

  const refresh = useCallback(async () => {
    // A guest has no takes yet: the strip is empty, never an error.
    if (visitor) { setLoading(false); setJobs([]); return [] as JobView[]; }
    const groupId = groupRef.current;
    if (!groupId) return;
    const got = await readJobs(groupId, initialTake?.id);
    if (!got.ok) {
      setError(true);
      setLoading(false);
      return;
    }
    setError(false);
    setLoading(false);
    setSpent(got.spent);
    setJobs(got.items);
    return got.items;
  }, [initialTake?.id, visitor]);
  // A cost recorded or settled after the takes finished still reaches Spent so far in Create, as it reaches the header.
  useLedgerChange(refresh);

  // A take that starts uses a free generation and one that ends with nothing kept gives it back, so the count is read again.
  const takeStates = jobs.map((job) => `${job.id}:${job.status}`).join(",");
  useEffect(() => {
    if (!takeStates) return;
    refreshFreeGenerations();
    // What the screen suggests (the free images used up) changes with the same takes.
    refreshEngagement();
  }, [takeStates]);

  useEffect(() => {
    groupRef.current = initialTake?.groupId ?? sessionId();
    if (initialTake?.projectId) rememberProject(initialTake.projectId);
    void refresh();
  }, [refresh, initialTake?.groupId, initialTake?.projectId]);

  // The strip follows the tab's project, including the first one a new tab is given.
  useEffect(() => {
    const relist = () => void refresh();
    window.addEventListener("riff:project", relist);
    return () => window.removeEventListener("riff:project", relist);
  }, [refresh]);

  // A different project starts a clean draft. Output, shape, length, size and model picks are preferences, so they stay.
  useEffect(() => onProjectChange(() => {
    setPrompt("");
    setRefs([]);
    setSelectedCast([]);
    setSavedStart(null);
    setEndFrame(null);
    setMotionClip(null);
    setOverrideLook(false);
    setStylePresetId(null);
    setLookPresetId(null);
    setBlocking(current => ({ ...current, scene: null }));
    writePendingDraft(DRAFT_SCOPE, null);
    setDraftedFrom(null);
    setLayoutHint(null);
    setSelectedId(null);
    setNotice(null);
    setPaid(null);
    setImproveTarget(null);
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has("job")) { url.searchParams.delete("job"); window.history.replaceState(window.history.state, "", url); }
    } catch { /* The strip already shows the new project. */ }
  }), []);

  useEffect(() => {
    takeTryThis();
    const snap = readForm();
    if (snap.overrideLook === true || (snap.overrideLook === undefined && (snap.stylePresetId || snap.lookPresetId))) setOverrideLook(true);
    if (Array.isArray(snap.selectedCast)) setSelectedCast(snap.selectedCast);
    if (typeof snap.lens === "string") setLens(snap.lens);
    if (typeof snap.viewpoint === "string") setViewpoint(snap.viewpoint);
    if (snap.savedStart?.id) setSavedStart(snap.savedStart);
    if (snap.endFrame?.id) setEndFrame(snap.endFrame);
    if (snap.harness) setHarness({ ...HARNESS_DEFAULT, ...snap.harness });
    if (snap.formats && typeof snap.formats === "object") {
      const restored = snap.formats;
      for (const kind of ["video", "still"] as const) { const value = restored[kind]; if (value && typeof value.aspectRatio === "string" && typeof value.resolution === "string" && (value.durationSec === undefined || typeof value.durationSec === "number")) setFormats(current => ({ ...current, [kind]: value })); }
    }
    if (typeof snap.prompt === "string") setPrompt(snap.prompt);
    if (!initialMode && (snap.mode === "text" || snap.mode === "image" || snap.mode === "style")) setMode(snap.mode);
    if (!initialOutput && (snap.output === "still" || snap.output === "video")) setOutput(snap.output);
    if (!initialUseAs && snap.useAs) setUseAs(parseImageUse(snap.useAs));
    if (!initialStep && snap.step) setStep(parseGenerateStep(snap.step));
    if (snap.motionMode === "fast" || snap.motionMode === "advanced" || snap.motionMode === "advanced-face") {
      setMotionMode(snap.motionMode);
    }
    if (snap.motionClip && typeof snap.motionClip.assetId === "string") setMotionClip(snap.motionClip);
    if (typeof snap.generateAudio === "boolean") setGenerateAudio(snap.generateAudio);
    if (typeof snap.cameraPresetId === "string" || snap.cameraPresetId === null) setCameraPresetId(snap.cameraPresetId ?? null);
    if (typeof snap.stylePresetId === "string" || snap.stylePresetId === null) setStylePresetId(snap.stylePresetId ?? null);
    if (Array.isArray(snap.refs)) setRefs(snap.refs);
    if (typeof snap.seed === "string" && /^\d{0,10}$/.test(snap.seed)) setSeed(snap.seed);
    if (snap.picks && typeof snap.picks === "object") setPicks(snap.picks);
    if (snap.blocking && (snap.blocking.mode === "model" || snap.blocking.mode === "manual" || snap.blocking.mode === "off")) {
      // A saved scene that no longer validates is dropped, never repaired.
      const kept = snap.blocking.scene ? parseSceneSpec(snap.blocking.scene) : null;
      setBlocking({ mode: snap.blocking.mode, scene: kept?.ok ? kept.spec : null });
    }
    if (typeof snap.lookPresetId === "string" && isLookPresetId(snap.lookPresetId)) setLookPresetId(snap.lookPresetId);
  }, [initialMode, initialOutput, initialStep, initialUseAs]);

  useEffect(() => {
    if (skipFormSave.current) {
      skipFormSave.current = false;
      return;
    }
    try {
      const snap: FormSnap = { overrideLook, selectedCast, lens, viewpoint, savedStart, endFrame, harness,
        formats,
        prompt,
        mode,
        output,
        useAs,
        step,
        motionMode,
        motionClip,
        generateAudio,
        cameraPresetId,
        stylePresetId,
        refs,
        seed,
        picks,
        lookPresetId,
        blocking,
      };
      sessionStorage.setItem(FORM_KEY, JSON.stringify(snap));
    } catch {
      /* quota */
    }
  }, [formats, prompt, mode, output, useAs, step, motionMode, motionClip, generateAudio, cameraPresetId, stylePresetId, refs, seed, picks, lookPresetId, overrideLook, selectedCast, lens, viewpoint, savedStart, endFrame, harness, blocking]);

  useEffect(() => {
    const selected = jobs.find((j) => j.id === selectedId);
    if (selected && selected.id === initialTake?.id) return;
    if (selected?.qa?.status === "fail" && selected.qa.autoReshoot) {
      const busy = jobs.some((j) => j.status === "queued" || j.status === "running" || j.qa?.status === "running");
      if (busy) return;
      const held = jobs.find((j) => j.qa?.status === "held");
      if (held && held.id !== selectedId) setSelectedId(held.id);
      return;
    }
    if (selectedId && jobs.some((j) => j.id === selectedId)) return;
    const newest = jobs[0]?.id ?? null;
    if (newest) setSelectedId(newest);
  }, [jobs, selectedId, initialTake?.id]);

  useEffect(() => {
    if (visitor) return;
    void getJson<{ items: Array<{ id: string; name: string; assetId: string }> }>("/api/library/clips").then((got) => {
      if (got.ok) setMotionClips(got.data.items);
    });
  }, [visitor]);

  useEffect(() => {
    if (referenceLoad.current || (!initialRefId && step !== "look" && mode !== "style" && !stylePresetId && refs.length === 0)) return;
    referenceLoad.current = true;
    void Promise.all([
      fetchAllPages<LibraryRow>("/api/library/references"),
      fetchAllPages<AvatarRow>("/api/library/avatars"),
    ]).then(([got, avs]) => {
      if (got.ok) setLibrary(got.items);
      if (avs.ok) setAvatars(avs.items);
      if (!initialRefId || !got.ok) return;
      const row = got.items.find((r) => r.id === initialRefId);
      if (!row) return;
      setRefs([
        {
          use: { source: { type: "reference", id: row.id }, role: defaultRoleForKind(row.kind), strength: 0.8 },
          name: row.name,
          thumb: row.assetIds[0] ? `/api/media/${row.assetIds[0]}?poster=1` : null,
        },
      ]);
    });
  }, [initialRefId, step, mode, stylePresetId, refs.length]);

  const refAssetApplied = useRef(false);
  useEffect(() => {
    if (!initialRefAssetId || refAssetApplied.current) return;
    refAssetApplied.current = true;
    setRefs(current => current.some(row => row.use.source.type === "asset" && row.use.source.id === initialRefAssetId) ? current : [...current, { use: { source: { type: "asset", id: initialRefAssetId }, role: "identity", strength: 0.8 }, name: "From Assets", thumb: `/api/media/${initialRefAssetId}?poster=1` }]);
  }, [initialRefAssetId]);

  // A picture the check finds a fault in is made once more, just after it ends.
  const workSeen = useRef({ at: 0 });
  useEffect(() => watchJobs({ initial: jobs, read: refresh, visible: () => document.visibilityState !== "hidden", next: { seen: workSeen.current, leadsOn: rows => rows.some(madeAgain) } }), [jobs, refresh]);

  useEffect(() => {
    const done = jobs.filter((job) => job.kind === "image" && job.status === "succeeded" && job.payload.stylePackId);
    if (done.length === 0) return;
    void fetchAllPages<LibraryRow>("/api/library/references").then((got) => {
      if (got.ok) setLibrary(got.items);
    });
  }, [jobs]);

  const [sameTake, setSameTake] = useState<{ job: JobView; body: Record<string, unknown> } | null>(null);

  const enqueue = useCallback(
    async (body: Record<string, unknown>) => {
      // A guest signs in first, over this page; the form stays as it is (it is kept in this tab), and they press again.
      if (visitor) { askSignIn(); return null; }
      if (dispatching.current || activeWork.current || loading) return null;
      dispatching.current = true; setBusy(true);
      try {
      const requestQuote = typeof body.draftJobId === "string" ? `hd:${body.draftJobId}:${body.hdMode ?? "auto"}` : typeof body.reshoot === "string" ? `reshoot:${body.reshoot}` : quoteInput.current;
      const groupId = groupRef.current ?? sessionId();
      groupRef.current = groupId;
      const res = await fetch("/api/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...formats[output],
          prompt: prompt.trim(),
          mode: output === "video" && mode === "image" ? "image" : "text",
          cameraPresetId,
          ...(overrideLook ? { stylePresetId, lookPresetId, photoreal: harness.photoreal } : {}),
          ...body,
          groupId,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as JobView & { message?: string; hint?: string; sameInputs?: JobView; reviewRequired?: Estimate };
      if (!res.ok) {
        setDropError(data.message ?? "The job could not be started.");
        return null;
      }
      if (data.reviewRequired) {
        setReplacementQuote({ key: requestQuote, estimate: data.reviewRequired });
        setDropError("The inputs or cost changed. Review the updated estimate, then Let it rip.");
        return null;
      }
      if (data.sameInputs) {
        setSameTake({ job: data.sameInputs, body });
        return null;
      }
      setSameTake(null); setForceNew(false);
      activeWork.current = true;
      setJobs((prev) => [data, ...prev.filter((j) => j.id !== data.id)]);
      setSelectedId(data.id);
      return data;
      } catch { setDropError("The request could not be started. Check the job list before trying again."); return null; }
      finally { dispatching.current = false; setBusy(false); }
    },
    [cameraPresetId, mode, output, prompt, refs, stylePresetId, useAs, loading, formats, overrideLook, lookPresetId, harness.photoreal, visitor, askSignIn],
  );

  const reshootJob = useCallback(
    (job: JobView, reviewKey?: string) => {
      if (lock.current || dispatching.current || activeWork.current) return;
      const uses = job.payload.references ?? refs.map((row) => row.use);
      if (job.kind === "image") {
        void enqueue({
          retry: true, reviewKey,
          reshoot: job.id,
          resolution: job.payload.resolution,
          n: job.payload.n,
          viewAngleId: job.payload.viewAngleId,
          output: "still",
          mode: "text",
          useAs: job.payload.useAs ?? "keyframe",
          aspectRatio: job.payload.aspectRatio ?? "16:9",
          prompt: job.payload.prompt,
          stylePresetId: job.payload.stylePresetId ?? null,
          stylePackId: job.payload.stylePackId ?? null,
          references: uses,
        });
        return;
      }
      void enqueue({
        retry: true, reviewKey,
        reshoot: job.id,
        resolution: job.payload.resolution,
        durationSec: job.payload.durationSec ?? 4,
        aspectRatio: job.payload.aspectRatio ?? "16:9",
        startImageAssetId: job.payload.startImageAssetId ?? null,
        lastImageAssetId: job.payload.lastImageAssetId ?? null,
        prompt: job.payload.prompt,
        mode: jobMode(job),
        cameraPresetId: job.payload.cameraPresetId ?? null,
        stylePresetId: job.payload.stylePresetId ?? null,
        generateAudio: job.payload.generateAudio === true,
        motionGuide: job.payload.motionGuide ?? null,
        references: uses,
      });
    },
    [cameraPresetId, enqueue, refs, stylePresetId],
  );

  const tryOtherJob = useCallback(
    (job: JobView, reviewKey?: string) => {
      if (lock.current || dispatching.current || activeWork.current) return;
      if (job.kind === "image") return;
      const current = modelIdKey(job.routedModel ?? job.payload.model ?? "");
      const rejected = job.recovery?.rejectedIds ?? [...(job.payload.rejectedFaceModels ?? []), current].filter(Boolean);
      void enqueue({
        retry: true, reviewKey,
        reshoot: job.id,
        rejectedFaceModels: rejected,
        resolution: job.payload.resolution,
        durationSec: job.payload.durationSec ?? 4,
        aspectRatio: job.payload.aspectRatio ?? "16:9",
        startImageAssetId: job.payload.startImageAssetId ?? null,
        lastImageAssetId: job.payload.lastImageAssetId ?? null,
        prompt: job.payload.prompt,
        mode: jobMode(job),
        cameraPresetId: job.payload.cameraPresetId ?? null,
        stylePresetId: job.payload.stylePresetId ?? null,
        generateAudio: job.payload.generateAudio === true,
        motionGuide: job.payload.motionGuide ?? null,
        references: job.payload.references ?? refs.map((row) => row.use),
      });
    },
    [cameraPresetId, enqueue, refs],
  );

  const hdJob = useCallback(
    (job: JobView, hdMode?: HdMode, reviewKey?: string) => {
      if (lock.current || dispatching.current || activeWork.current) return;
      void enqueue(hdRequest(job, hdMode, reviewKey));
    },
    [cameraPresetId, enqueue, refs, stylePresetId],
  );

  const takeAction = useCallback(
    async (jobId: string, action: "keep-take" | "use-take" | "score-again") => {
      if (action === "score-again" && (dispatching.current || activeWork.current || lock.current)) return;
      if (dispatching.current) return;
      dispatching.current = true;
      setBusy(true);
      try {
        const response = await fetch(`/api/jobs/${jobId}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action }),
        });
        if (!response.ok) {
          const error = await response.json().catch(() => ({})) as { message?: string };
          setDropError(error.message ?? "The take could not be updated. Try again.");
          return;
        }
        await refresh();
      } catch { setDropError("The take could not be updated. Check your connection and try again."); }
      finally { dispatching.current = false; setBusy(false); }
    },
    [refresh],
  );

  const hasAvatars = refs.some(row => row.use.source.type === "avatar");
  useEffect(() => {
    if (!hasAvatars) return;
    setStylePresetId(null);
    setStartFile(null);
    setStartName(null);
    setMode("text"); setSavedStart(null); setEndFrame(null); setOverrideLook(true);
    replaceQuery({ mode: "text" });
    setRefs(current => current.filter(row => row.use.source.type === "avatar").map(row => ({ ...row, use: { ...row.use, role: "identity" } })));
  }, [hasAvatars]);

  // The cast the settings bring: pinned or picked. Cast named in the words is read when Let it rip is pressed, never while typing.
  const projectReferences = projectData.cast
    .filter(item => item.pin === "always" || selectedCast.includes(item.id))
    .flatMap(item => item.references);
  const hasReferences = refs.length > 0 || projectReferences.length > 0;
  const editing = output === "still" && useAs === "edit";
  // An edit keeps the shape of the picture it changes until another shape is picked for it.
  const [editShape, setEditShape] = useState<string | null>(null);
  const keepPictureShape = editing && editShape === null;
  const activeStep = visibleGenerateStep(step, output);
  const sentViewAngleId = canChooseView(output, useAs, [...refs.map(row => row.use), ...projectReferences]) ? viewAngleId : null;

  useEffect(() => {
    if (step === activeStep) return;
    setStep(activeStep);
    window.history.replaceState(null, "", writeGenerateQuery({ current: window.location.search, step: activeStep, output }));
  }, [step, activeStep, output]);
  const allowed = editing ? canImageEdit : output === "still" ? canImage : canGenerate;

  function replaceQuery(next: { sent?: boolean; step?: GenerateStep; output?: GenerateOutput; mode?: GenerateMode; use?: ImageUseAs; view?: string | null }) {
    if (typeof window === "undefined") return;
    window.history.replaceState(null, "", writeGenerateQuery({ current: window.location.search, ...next }));
  }

  function goOutput(next: GenerateOutput) {
    setStartFile(null); setSavedStart(null); setStartName(null); setMode("text");
    setOutput(next);
    if (next === "video") {
      setUseAs("keyframe");
      setViewAngleId(null);
    }
    replaceQuery({ output: next, mode: "text", step: visibleGenerateStep(step, next) });
  }

  function goMode(next: GenerateMode) {
    if (next !== "image") { setStartFile(null); setSavedStart(null); setStartName(null); }
    setMode(next);
    replaceQuery({ mode: next });
  }

  const builtinNames = new Set(STYLE_PACKS.map((row) => row.label));
  const stylePacks: StylePackTile[] = [
    ...STYLE_PACKS.map((pack) => {
      const ref = library.find((row) => row.kind === "style" && row.name === pack.label);
      return {
        id: pack.id,
        label: pack.label,
        phrase: pack.phrase,
        thumb: ref?.assetIds[0] ? `/api/media/${ref.assetIds[0]}?poster=1` : null,
        assetCount: ref?.assetIds.length ?? 0,
      };
    }),
    ...library
      .filter((row) => row.kind === "style" && !builtinNames.has(row.name))
      .map((row) => ({
        id: row.id,
        label: row.name,
        phrase: packPhraseFromNotes(row.notes) ?? "",
        thumb: row.assetIds[0] ? `/api/media/${row.assetIds[0]}?poster=1` : null,
        assetCount: row.assetIds.length,
      })),
  ];
  const selectedPack = stylePacks.find((row) => row.id === effectiveStyle) ?? null;
  const stylePhraseText =
    stylePhrase(effectiveStyle) ?? (selectedPack?.phrase.trim() ? selectedPack.phrase : null);
  const stillRefMax = editing ? imageEditReferenceMax : imageReferenceMax;
  const stillPromptOnly = editing ? imageEditTakesPromptOnly : imageTakesPromptOnly;
  const refCap = output === "still" ? stillRefMax : videoReferenceMax;
  let userImageCount = 0;
  for (const row of refs) {
    const room = Math.max(0, refCap - userImageCount);
    if (row.use.source.type === "asset") userImageCount += 1;
    else if (row.use.source.type === "avatar") {
      const avatar = avatars.find((a) => a.id === row.use.source.id);
      userImageCount += avatar ? expandAvatar(avatar, row.use.strength, room).length : 0;
    } else {
      const lib = library.find((r) => r.id === row.use.source.id);
      userImageCount += lib?.assetIds.length ?? 0;
    }
  }
  const packAssetCount = selectedPack?.assetCount ?? 0;
  const packImagesLeftOut = packAssetCount > 0 && userImageCount + packAssetCount > refCap;

  let inputIssue: string | null = null;
  if (!prompt.trim()) inputIssue = "Describe the shot first.";
  else if (prompt.length > promptLimit) inputIssue = `The prompt is ${prompt.length - promptLimit} characters over this model's limit. Shorten it, or use Improve.`;
  else if (output === "video" && mode === "image" && startFile && startAsset?.file !== startFile) inputIssue = "Saving the start frame. Review the model and cost when it is ready.";
  else if (output === "video" && mode === "image" && !startFile && !savedStart) inputIssue = "Add a start frame in Frames.";
  // Cast named in the words can still bring a picture; that is checked when Let it rip is pressed.
  else if (output === "still" && editing && !hasReferences && !projectData.cast.some(item => item.references.length > 0)) inputIssue = "Add a reference in Cast & references.";

  else if (refs.length > 0 && output === "still" && stillPromptOnly) inputIssue = "Choose a model that accepts references in Settings.";
  else if (userImageCount > refCap) inputIssue = `${referenceRoomLine(refCap)} ${refCap ? "Remove one" : "Remove them"} in Cast & references.`;
  const previewParsed = parseRolePick(picks.videoPreview ? overrideRoleValue(picks.videoPreview) : previewPick ?? "") ?? { provider: defaultProviderFor("videoPreview"), id: "" };
  // The model a new take goes to, for "See what's sent": a clip's preview model; a still's own pick, else Settings' pick for
  // its role (a picture, or an edit of one).
  const sentModel = output === "video" ? previewParsed.id : parseRolePick(ownPick ? overrideRoleValue(ownPick) : settingsPicks?.[overrideRole] ?? "")?.id ?? "";
  const faceRoute =
    output === "video" && hasPhotorealFace(refs.map((row) => row.use)) && previewParsed.id
      ? planFaceRoute({
          provider: previewParsed.provider,
          id: previewParsed.id,
          role: "videoPreview",
          hasPhotorealFace: true,
        })
      : null;
  if (!inputIssue && faceRoute?.blocked) inputIssue = `${faceRoute.blocked.message} ${faceRoute.blocked.hint}`;
  // Whether the words still fit once Camera and Style are added: worked out when Let it rip is pressed, not while typing.
  const fitIssue = (): string | null => {
    try {
      const styled = output === "still" ? applyStyle(prompt, stylePhraseText, promptLimit) : applyLook(prompt, cameraPresetId, stylePhraseText, promptLimit, effectiveLook);
      if (editing) applyView(styled, sentViewAngleId);
      return null;
    } catch (error) {
      return isRiffError(error) ? `${error.message} Shorten the prompt.` : "Shorten the prompt to fit Camera and Style.";
    }
  };
  const format = editing && editShape ? { ...formats.still, aspectRatio: editShape } : formats[output];
  const outputCaps = outputs?.[output === "video" ? "video" : editing ? "imageEdit" : "image"];
  // The picture's own shape is sent as the nearest shape the model takes, or its own match: never a shape issue.
  const keptAspect = outputCaps?.status === "ready" && outputCaps.aspect.kind === "choices" ? outputCaps.aspect.values[0] ?? "16:9" : "16:9";
  // A clip that starts from a picture takes that picture's shape on some models, so the shape picked here is no issue there.
  const startsFromPicture = output === "video" && mode === "image" && Boolean(startFile || savedStart);
  const formatIssue = outputCaps ? outputIssue(outputCaps, keepPictureShape ? { ...format, aspectRatio: keptAspect } : format, hasReferences, startsFromPicture) : null;
  if (!inputIssue && formatIssue) inputIssue = formatIssue.message;
  // Blocking with no layout yet is always drafted by the model when Let it rip runs; nothing fills in stand-ins on its own.
  useEffect(() => {
    if (blocking.mode === "manual" && !blocking.scene) setBlocking({ ...blocking, mode: "model" });
  }, [blocking]);
  // Blocking: a 3D layout sets the shot's camera, positions, length and shape. It needs a scene, and it takes the place of a motion clip or start frame.
  const blockingScene = output === "video" && blocking.mode !== "off" ? blocking.scene : null;
  const buildScene = (parts: LayoutParts) => parts.startingScene({ prompt, aspect: (format.aspectRatio as AspectRatio) ?? "16:9", durationSec: format.durationSec ?? 4, presetId: cameraPresetId, shotType: harness.shotType || undefined, lens: lens || undefined, viewpoint: viewpoint || undefined, cast: projectData.cast.filter(item => selectedCast.includes(item.id)).map(item => ({ id: item.id, name: item.name })) });
  // Model drafts it with no layout yet: Let it rip drafts it first, so that is not a missing input.
  const needsDraft = output === "video" && blocking.mode === "model" && !blocking.scene;
  const draftRequest = { prompt, aspect: format.aspectRatio, durationSec: format.durationSec ?? 4, castNames: projectData.cast.filter(item => selectedCast.includes(item.id)).map(item => item.name), presetId: cameraPresetId, shotType: harness.shotType };
  if (!inputIssue && output === "video" && blocking.mode !== "off") {
    if (blocking.mode === "manual" && !blocking.scene) inputIssue = "Place the stand-ins first, or turn blocking off.";
    else if (motionClip || motionFile) inputIssue = "A layout and a motion clip both guide the camera. Remove one.";
    else if (mode === "image" || endFrame) inputIssue = "A layout can't be combined with a start or end frame yet. Remove the frame, or turn blocking off.";
  }
  const estimateQuery = output === "still" ? { kind: "image", ...format, imageTask: useAs, references: refs.map(row => row.use), count: useAs === "sheet" ? Math.min(4, imageCountMax) : pickBest && imageCountMax >= 2 ? 2 : 1, hasReferences, pickBest: pickBest && useAs !== "sheet", modelOverride: ownPick } : { kind: "video", ...format, motionGuideAssetId: motionClip?.assetId, references: refs.map(row => row.use), startImageAssetId: startFile && startAsset?.file === startFile ? startAsset?.id : savedStart?.id ?? null, lastImageAssetId: endFrame?.id ?? null, stylePresetId: effectiveStyle, hasReferences, hasGuide: Boolean(motionFile || motionClip), hasAudio: nativeAudio && generateAudio, modelOverride: ownPick, ...(blockingScene ? { durationSec: blockingScene.durationSec, aspectRatio: blockingScene.aspect, layout: { durationSec: blockingScene.durationSec, cuts: blockingScene.cuts } } : {}) };
  // The price shown follows the settings only: typing the words sends nothing. The words are reviewed when Let it rip is pressed.
  const projectEstimateQuery = { ...estimateQuery, projectId: projectData.project?.id, projectRevision: projectData.revision, castIds: selectedCast, ...(harness.useProject ? { useProject: true } : {}), photoreal: effectivePhotoreal };
  // A quote the review at Let it rip (or the server) replaced holds for these settings and these words; the key is only compared here.
  const estimateKey = JSON.stringify({ ...projectEstimateQuery, prompt });
  quoteInput.current = estimateKey;
  const fetchedEstimate = useEstimate(projectEstimateQuery);
  const reviewEstimate = replacementQuote?.key === estimateKey ? replacementQuote.estimate : fetchedEstimate;
  // Drafting the layout is part of the same Let it rip, so its call is in the one price shown.
  const draftEstimate = useEstimate(needsDraft ? { kind: "plan", count: 1, ...(blocking.revise ? { reviseScene: true } : {}) } : null);
  const shownEstimate = needsDraft && draftEstimate && reviewEstimate ? { ...reviewEstimate, ...combineEstimates([draftEstimate, reviewEstimate]) } : reviewEstimate;

  if (allowed && !inputIssue) inputIssue = reviewEstimate?.reviewError ?? null; // Let it rip stays locked until the review is back (`enabled`), without a line saying so.
  // The chosen model cannot take what is attached, so this take is made on another: said before it is paid for, and again on
  // the finished take. A layout names its model in its own section.
  const moved = output === "video" && blocking.mode === "off" && !inputIssue && !busy && !working ? reviewEstimate?.review?.faceNote : null, movedNote = moved ? `${moved}.` : null;
  // A guest has no project yet; their Let it rip only asks them to sign in, so it needs none.
  const enabled = !needsCredit && allowed && (visitor || (projectData.state === "ready" && Boolean(projectData.project))) && Boolean(reviewEstimate) && !busy && !working && !loading && !pickerOpen && !inputIssue && (output === "still" || !motionFile);

  // What will be sent, previewed with the same pure compile the server runs (See what's sent). Only what the person set is sent as the spec.
  const harnessBody = useMemo(() => ({
    spec: { ...(harness.shotType ? { shotType: harness.shotType } : {}), camera: { motion: "static", ...(cameraPresetId ? { presetId: cameraPresetId } : {}), ...(viewpoint ? { viewpoint } : {}), ...(lens ? { lens } : {}) }, subjects: projectData.cast.filter(item => selectedCast.includes(item.id)).map(item => ({ castId: item.id, label: item.name, action: "" })) },
    ...(harness.sendAsWritten ? { sendAsWritten: true } : {}),
    ...(harness.useProject ? { useProject: true } : {}),
    ...(overrideLook ? { photoreal: harness.photoreal } : {}),
    ...(forceNew ? { newTake: true } : {}),
    ...(projectData.project ? { projectId: projectData.project.id, memoryProjectId: projectData.project.id } : {}),
  }), [harness, forceNew, overrideLook, cameraPresetId, viewpoint, lens, projectData.cast, selectedCast]);
  const prompter = promptParts.use(prompt.trim() !== "");
  useIdlePreload(promptParts);
  useEffect(() => {
    const onFocus = (event: FocusEvent) => { if ((event.target as HTMLElement | null)?.id === "generate-prompt") promptParts.load().catch(() => {}); };
    document.addEventListener("focusin", onFocus);
    return () => document.removeEventListener("focusin", onFocus);
  }, []);
  // The same compile runs only where its result is looked at: the Sent tab, or the sent length in Advanced. Never per keystroke elsewhere.
  const compileSent = useCallback(() => prompter && prompt.trim() ? prompter.compileShot({
    userText: prompt,
    spec: prompter.parseShotSpec(harnessBody.spec),
    memory: projectData.memory,
    modelId: output === "video" ? previewParsed.id || null : null,
    photoreal: effectivePhotoreal,
    // A take carries its own context: the project's place, pinned cast and rules join it only when it is tied to the project.
    scope: harness.useProject ? "tied" : "own",
    projectLook: !overrideLook,
    // The same picture rules the server adds: every still; a clip only when pictures are attached.
    rules: output === "still" || refs.length > 0 ? prompter.takeRuleLines({ words: prompt, full: output === "still" ? projectData.cast.filter(item => selectedCast.includes(item.id) && item.kind !== "product").length : 0, backs: [], object: refs.some(row => row.use.role === "object"), identity: refs.some(row => row.use.role === "identity"), still: output === "still", attached: refs.length > 0 }) : [],
    sendAsWritten: harness.sendAsWritten,
    hasStartFrame: mode === "image",
    room: Math.max(0, promptLimit - prompt.length - 200),
  }) : null, [prompter, prompt, harness, output, previewParsed.id, mode, harnessBody, projectData.memory, effectivePhotoreal, overrideLook, refs, selectedCast, projectData.cast, promptLimit]);
  const sentShown = frame.inspector && frame.tab === "sent";
  const compiled = useMemo(() => sentShown ? compileSent() : null, [sentShown, compileSent]);
  const sentPrompt = (made: typeof compiled) => {
    const base = made?.prompt ?? prompt;
    try { return output === "still" ? applyStyle(base, stylePhraseText, promptLimit) : applyLook(base, cameraPresetId, stylePhraseText, promptLimit, effectiveLook); } catch { return base; }
  };

  // Start from a take restores its frozen inputs; the next paid run remains explicit.
  function startFromTake(job: JobView, opts: { newSeed?: boolean } = {}) {
    const p = job.payload;
    const kind: GenerateOutput = job.kind === "image" ? "still" : "video";
    setOutput(kind);
    setPrompt(p.userText ?? p.prompt ?? "");
    setSeed(opts.newSeed || typeof p.seed !== "number" ? "" : String(p.seed));
    setCameraPresetId(p.cameraPresetId ?? null);
    setOverrideLook(true);
    setStylePresetId(p.stylePresetId ?? null);
    setHarness({ ...HARNESS_DEFAULT, shotType: p.compile?.check?.spec.shotType ?? "", sendAsWritten: p.compile?.asWritten ?? false, photoreal: p.compile?.look?.photoreal ?? false });
    setLens(p.compile?.check?.spec.camera?.lens ?? ""); setViewpoint(p.compile?.check?.spec.camera?.viewpoint ?? "");
    setMode(jobMode(job));
    setBlocking(p.layout?.sceneSpec ? { mode: "manual", scene: p.layout.sceneSpec } : BLOCKING_OFF);
    setSavedStart(p.startImageAssetId ? { id: p.startImageAssetId, name: "From take" } : null);
    setEndFrame(p.lastImageAssetId ? { id: p.lastImageAssetId, name: "From take" } : null);
    setLookPresetId(typeof p.lookPresetId === "string" && isLookPresetId(p.lookPresetId) ? p.lookPresetId : null);
    setFormats(current => ({ ...current, [kind]: { ...current[kind], ...(p.aspectRatio ? { aspectRatio: p.aspectRatio } : {}), ...(p.resolution ? { resolution: p.resolution } : {}), ...(typeof p.durationSec === "number" && kind === "video" ? { durationSec: p.durationSec } : {}) } }));
    const uses = Array.isArray(p.references) ? p.references : [];
    setRefs(current => uses.map(use => current.find(row => row.use.source.id === use.source.id) ?? { use, name: "Reference", thumb: use.source.type === "asset" ? `/api/media/${use.source.id}?poster=1` : null }));
    replaceQuery({ output: kind, sent: false });
  }

  // Redraft the layout from the words, with an optional note on what to change. One planning call, priced beside the button.
  async function redraftLayout(note: string) {
    if (lock.current || drafting) return;
    setDrafting(true); setDropError(null); setLayoutHint(null); setCanvasView("layout");
    try {
      const request = note ? { ...draftRequest, prompt: `${prompt}\nLayout change: ${note}` } : draftRequest;
      const scene = await draftScene(request, { groupId: groupRef.current ?? "group_blocking", revise: blocking.revise === true, onJob: id => writePendingDraft(DRAFT_SCOPE, { id, reviewFirst: true }) });
      if (mounted.current) writePendingDraft(DRAFT_SCOPE, null);
      setBlocking(current => ({ ...current, scene }));
      setDraftedFrom(prompt); setStaleKept(false);
      setLayoutHint("Redrafted. Press Play to check the action, then Let it rip to make the take.");
    } catch (err) {
      if (mounted.current) writePendingDraft(DRAFT_SCOPE, null);
      setDropError(err instanceof Error ? err.message : "The layout could not be drafted.");
    } finally { setDrafting(false); }
  }

  // Let it rip reviews what only the words decide, once: that they fit with Camera and Style, the cast named in them, and the
  // face route and price that follow. A problem is said then and nothing starts. The server's checks when the job is made
  // stay the real guard.
  const reviewWords = async (): Promise<{ issue: string } | { reviewKey?: string }> => {
    const fit = fitIssue();
    if (fit) return { issue: fit };
    const named = new Set(namedCast(shownIn(prompt), projectData.memory));
    if (editing && !hasReferences && !projectData.cast.some(item => named.has(item.name) && item.references.length > 0)) return { issue: "Add a reference in Cast & references." };
    if (!projectData.project) return { reviewKey: reviewEstimate?.reviewKey };
    const reviewed = await reviewEstimateNow({ ...projectEstimateQuery, prompt });
    if (reviewed.reviewError) return { issue: reviewed.reviewError };
    if (!sameQuote(reviewEstimate, reviewed)) {
      // The words change the model or the price (a photoreal face named in them, say): the new price is shown before anything runs.
      setReplacementQuote({ key: estimateKey, estimate: reviewed });
      return { issue: "The inputs or cost changed. Review the updated estimate, then Let it rip." };
    }
    return { reviewKey: reviewed.reviewKey };
  };

  const submit = useCallback(async () => {
    if (visitor && enabled) { askSignIn(); return; }
    if (lock.current || !enabled) return;
    lock.current = true;
    setLayoutHint(null);
    setBusy(true);
    setDropError(null);
    try {
      const words = await reviewWords();
      if ("issue" in words) { setDropError(words.issue); return; }
      if (needsDraft) {
        // One Let it rip: draft the layout, then make the take once the price for the drafted layout is back.
        setDrafting(true);
        setCanvasView("layout");
        try {
          const scene = await draftScene(draftRequest, { groupId: groupRef.current ?? "group_blocking", revise: blocking.revise === true, onJob: id => writePendingDraft(DRAFT_SCOPE, { id, reviewFirst: blocking.reviewFirst !== false }) });
          if (mounted.current) writePendingDraft(DRAFT_SCOPE, null);
          setBlocking(current => ({ ...current, scene }));
          setDraftedFrom(prompt); setStaleKept(false);
          if (blocking.reviewFirst !== false) setLayoutHint("Layout ready. Look it over: press Play to check the action, fix anything below, then Let it rip to make the take.");
          else ripAfterDraft.current = true;
        } catch (err) {
          if (mounted.current) writePendingDraft(DRAFT_SCOPE, null);
          setDropError(err instanceof Error ? err.message : "The layout could not be drafted.");
        } finally {
          setDrafting(false);
        }
        return;
      }
      if (output === "still") {
        await enqueue({
          output: "still",
          askSame: true,
          useAs,
          viewAngleId: sentViewAngleId,
          ...(pickBest && useAs !== "sheet" ? { pickBest: true } : {}),
          ...harnessBody,
          ...format,
          // No shape picked for an edit: none is sent, and the picture keeps its own.
          ...(keepPictureShape ? { aspectRatio: undefined } : {}),
          references: refs.map((row) => row.use),
          ...(ownPick ? { modelOverride: ownPick } : {}),
        });
        return;
      }
      let startImageAssetId: string | null = null;
      if (mode === "image") {
        if (!startFile && !savedStart) {
          setDropError("Add a start frame, or switch to text.");
          return;
        }
        if (startFile && startAsset?.file !== startFile) return;
        startImageAssetId = startFile ? startAsset!.id : savedStart!.id;
      }
      const motionGuide: { clipAssetId: string; mode: typeof motionMode } | null = motionClip
        ? { clipAssetId: motionClip.assetId, mode: motionMode }
        : null;
      if (!motionGuide && motionFile) return;
      await enqueue({
        ...format,
        reviewKey: words.reviewKey,
        startImageAssetId,
        lastImageAssetId: endFrame?.id ?? null,
        motionGuide,
        generateAudio: nativeAudio && generateAudio,
        references: refs.map((row) => row.use),
        ...(blockingScene ? { layout: { sceneSpec: blockingScene, presetId: cameraPresetId } } : {}),
        ...(seed ? { seed: Number(seed) } : {}),
        ...(overrideLook ? { lookPresetId } : {}),
        ...harnessBody,
        ...(ownPick ? { modelOverride: ownPick } : {}),
      });
      if (blockingScene) setCanvasView("takes");
    } catch {
      setDropError("The upload or request failed. Check your connection and the job list before trying again.");
    } finally {
      setUploading(null);
      setBusy(false);
      lock.current = false;
    }
  }, [visitor, askSignIn, needsDraft, draftRequest, blocking.revise, blocking.reviewFirst, harnessBody, blockingScene, cameraPresetId, enabled, enqueue, generateAudio, mode, motionClip, motionFile, motionMode, nativeAudio, output, refs, startFile, startAsset, useAs, sentViewAngleId, format, seed, ownPick, lookPresetId, pickBest, overrideLook, savedStart, endFrame, reviewWords]);

  // After a draft, the take starts as soon as the price for the drafted layout is checked.
  useEffect(() => {
    if (!ripAfterDraft.current || !blockingScene) return;
    if (enabled) { ripAfterDraft.current = false; void submit(); }
    else if (inputIssue && reviewEstimate) { ripAfterDraft.current = false; }
  }, [enabled, blockingScene, inputIssue, reviewEstimate, submit]);
  // A layout job opened from History or Activity shows its result: the scene to look over, still working, or the reason it has none.
  const openedScene = useRef(false);
  useEffect(() => {
    if (!initialScene || openedScene.current) return;
    openedScene.current = true;
    resumed.current = true;
    setCanvasView("layout");
    const parsed = initialScene.spec ? parseSceneSpec(initialScene.spec) : null;
    if (parsed?.ok) { setBlocking({ mode: "manual", scene: parsed.spec }); setDraftedFrom(promptRef.current); setLayoutHint("This is the layout from that draft. Change anything you like, then Let it rip to make the take."); return; }
    setBlocking(current => ({ ...current, mode: "model", scene: null }));
    if (initialScene.status === "queued" || initialScene.status === "running") {
      setDrafting(true);
      void waitForScene(initialScene.id).then(scene => { if (mounted.current) { setBlocking({ mode: "manual", scene }); setDraftedFrom(promptRef.current); setLayoutHint("Layout ready. Look it over: press Play to check the action, fix anything below, then Let it rip to make the take."); } })
        .catch(err => { if (mounted.current) setDropError(err instanceof Error ? err.message : "The layout could not be drafted."); })
        .finally(() => { if (mounted.current) setDrafting(false); });
    } else setDropError(initialScene.line ?? "That layout draft did not finish. Try again, or turn blocking off.");
  }, [initialScene]);
  // Leaving Create mid-draft keeps the job; coming back picks it up again instead of looking idle.
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    if (resumed.current) return;
    resumed.current = true;
    const pending = readPendingDraft(DRAFT_SCOPE);
    if (!pending) return;
    setDrafting(true);
    setCanvasView("layout");
    setBlocking(current => current.mode === "off" ? { ...current, mode: "model" } : current);
    void waitForScene(pending.id).then(scene => {
      if (!mounted.current) return;
      writePendingDraft(DRAFT_SCOPE, null);
      setBlocking(current => ({ ...current, mode: current.mode === "off" ? "model" : current.mode, scene }));
      setDraftedFrom(promptRef.current); setStaleKept(false);
      if (pending.reviewFirst) setLayoutHint("Layout ready. Look it over: press Play to check the action, fix anything below, then Let it rip to make the take.");
      else ripAfterDraft.current = true;
    }).catch(err => {
      if (!mounted.current) return;
      writePendingDraft(DRAFT_SCOPE, null);
      setDropError(err instanceof Error ? err.message : "The layout could not be drafted.");
    }).finally(() => { if (mounted.current) setDrafting(false); });
  }, []);
  // Turning blocking on shows the layout; turning it off shows the takes.
  useEffect(() => { setCanvasView(output === "video" && blocking.mode !== "off" ? "layout" : "takes"); }, [blocking.mode, output]);
  useEffect(() => { setSameTake(null); }, [prompt, refs, formats, mode, output, useAs, viewAngleId, pickBest, ownPick, cameraPresetId, stylePresetId, motionClip, startFile]);
  const sameTakeView = sameTake
    ? (() => {
        const at = jobs.findIndex((row) => row.id === sameTake.job.id);
        return {
          label: at >= 0 ? `take ${jobs.length - at}` : "an earlier take",
          onReuse: () => {
            setJobs((prev) => (prev.some((row) => row.id === sameTake.job.id) ? prev : [sameTake.job, ...prev]));
            setSelectedId(sameTake.job.id);
            setSameTake(null);
          },
          onNewTake: () => {
            const body = sameTake.body;
            setSameTake(null);
            void enqueue({ ...body, newTake: true });
          },
        };
      })()
    : null;

  // Home's Generate starts here once, through the same checks and estimate as Let it rip.
  const pendingStart = useRef<number | null | undefined>(undefined);
  useEffect(() => { if (pendingStart.current === undefined) { const start = takeGenerateStart(); pendingStart.current = initialTake ? null : start; } }, [initialTake]);
  useEffect(() => {
    if (typeof pendingStart.current !== "number" || !enabled) return;
    const fresh = startStillFresh(pendingStart.current);
    pendingStart.current = null;
    if (fresh) void submit();
  }, [enabled, submit]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector?.("dialog[open]") || (e.target as HTMLElement | null)?.closest?.("[data-media-actions]")) return;
      if (pickerOpen) return;
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        void submit();
        return;
      }
      if (isPlainKey(e, "r")) {
        const target = e.target as HTMLElement | null;
        if (target && (target.tagName === "TEXTAREA" || target.tagName === "INPUT" || target.isContentEditable)) return;
        const selected = jobs.find((j) => j.id === selectedId);
        const ready = (job: JobView) => job.status === "succeeded" || job.status === "failed";
        const pick = selected && ready(selected) ? selected : jobs.find(ready);
        if (pick) {
          e.preventDefault();
          setPaid({ kind: pick.error?.code === "likeness_rejected" ? "recover" : "reshoot", job: pick });
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [jobs, pickerOpen, reshootJob, selectedId, submit, tryOtherJob]);

  useEffect(() => {
    if (!startFile) { setStartThumb(null); return; }
    const url = URL.createObjectURL(startFile); setStartThumb(url);
    return () => URL.revokeObjectURL(url);
  }, [startFile]);

  function onFile(file: File | null) {
    if (busy) return;
    if (!file) {
      setStartFile(null);
      setSavedStart(null);
      setStartName(null);
      return;
    }
    if (!isStartFrameType(file.type) || file.size > START_FRAME_MAX_BYTES) {
      setDropError("Use a PNG, JPEG, or WebP under 20 MB.");
      return;
    }
    setDropError(null);
    setSavedStart(null); setStartFile(file);
    setStartName(file.name);
  }

  const selectedJob = jobs.find(job => job.id === selectedId && job.status !== "cancelled" && !job.cancelRequested) ?? null;
  const selectedAsset = selectedJob?.result?.assetId ?? selectedJob?.result?.assetIds?.[0];
  const visibleJobs = jobs.filter(job => job.status !== "cancelled" && !job.cancelRequested);
  const [initialPane, setInitialPane] = useState(false);
  useEffect(() => {
    if (initialPane || !frame.ready) return;
    setInitialPane(true);
    if (initialSent || initialStep) frame.show(initialSent ? "sent" : initialStep === "review" ? "review" : "settings");
  }, [initialPane, initialSent, initialStep, frame]);
  const reviewOpened = useRef<string | null>(null);
  useEffect(() => {
    if (!selectedJob || !["held", "fail", "unreadable"].includes(selectedJob.qa?.status ?? "") || reviewOpened.current === selectedJob.id) return;
    reviewOpened.current = selectedJob.id; frame.show("review");
  }, [selectedJob, frame]);
  const pendingJob = paid && "job" in paid ? paid.job : null;
  const fetchedPaidEstimate = useEstimate(paid?.kind === "style" ? { kind: "style-previews", packs: 1 } : paid?.kind === "score" ? { kind: "qa", count: 1 } : pendingJob ? { kind: paid?.kind === "hd" ? "hd" : pendingJob.kind === "image" ? "image" : "reshoot", jobId: pendingJob.id, durationSec: pendingJob.payload.durationSec ?? 4, references: pendingJob.payload.references ?? [], upscale: paid?.kind === "hd", startImageAssetId: pendingJob.payload.startImageAssetId, lastImageAssetId: pendingJob.payload.lastImageAssetId, ...(hdMode ? { hdMode } : {}) } : null);
  const paidQuoteKey = pendingJob ? paid?.kind === "hd" ? `hd:${pendingJob.id}:${hdMode ?? "auto"}` : `reshoot:${pendingJob.id}` : "";
  const paidEstimate = replacementQuote?.key === paidQuoteKey ? replacementQuote.estimate : fetchedPaidEstimate;
  function openRefs() {
    void Promise.all([fetchAllPages<LibraryRow>("/api/library/references"), fetchAllPages<AvatarRow>("/api/library/avatars")]).then(([got, avs]) => { if (got.ok) setLibrary(got.items); if (avs.ok) setAvatars(avs.items); });
    setPickerOpen(true);
  }
  async function uploadEnd(file: File | null) {
    if (!file) { setEndFrame(null); return; }
    if (!isStartFrameType(file.type) || file.size > START_FRAME_MAX_BYTES) { setDropError("Use a PNG, JPEG, or WebP under 20 MB."); return; }
    setUploading(`Uploading end frame · ${file.name}`); setDropError(null);
    try { setEndFrame({ id: await uploadedAsset(await postUpload(file)), name: file.name }); }
    catch (cause) { setDropError(cause instanceof UploadRefused ? cause.message : "The end frame could not be saved. Choose it again."); }
    finally { setUploading(null); }
  }
  async function useProjectValue(kind: "cast" | "look" | "scene") {
    if (!selectedJob || !projectData.project || !selectedAsset) return;
    const effective = selectedJob.payload.compile?.look ?? { stylePackId: selectedJob.payload.stylePresetId ?? null, lookPresetId: selectedJob.payload.lookPresetId ?? null, photoreal: false, notes: "" };
    const ok = kind === "look" ? await projectData.save({ look: effective }) : kind === "scene" ? await projectData.save({ sceneReferences: [...(projectData.world?.sceneReferences ?? []), { source: { type: "asset", id: selectedAsset }, role: "scene", strength: 0.8 }] }) : await projectData.save({ cast: parseMemory({ cast: [...projectData.cast, { id: `cast_${crypto.randomUUID()}`, name: selectedJob.displayName ?? (selectedJob.payload.userText ?? selectedJob.payload.prompt ?? "Character").slice(0, 48), kind: "person", pin: "named", references: [{ source: { type: "asset", id: selectedAsset }, role: "identity", strength: 0.8 }] }] }).cast });
    if (ok && kind === "look") setOverrideLook(false);
    if (ok) { setNotice(kind === "cast" ? "Added to project cast." : kind === "scene" ? "Added to World." : "Project look saved."); setMoreOpen(false); }
  }
  async function makePreview(packId: string) {
    if (dispatching.current || activeWork.current || loading) return;
    dispatching.current = true; setBusy(true); setPendingPacks(prev => [...prev, packId]);
    try { const res = await fetch("/api/jobs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ stylePackId: packId, groupId: groupRef.current ?? sessionId() }) }); const body = await res.json(); if (!res.ok) { setDropError(body.message ?? "The preview could not be started."); return; } if (!body.skipped) { activeWork.current = true; setJobs(prev => [body, ...prev]); setSelectedId(body.id); } }
    finally { dispatching.current = false; setBusy(false); setPendingPacks(prev => prev.filter(id => id !== packId)); }
  }
  function ask(action: PaidAction) {
    setMoreOpen(false);
    setHdMode(action.kind === "hd" ? suggestedHdMode(action.job) : null);
    setPaid(action);
  }
  function confirmPaid() {
    if (!paid) return;
    setPaid(null);
    const key = paidEstimate?.reviewKey;
    switch (paid.kind) {
      case "style": void makePreview(paid.pack); break;
      case "hd": hdJob(paid.job, hdMode ?? undefined, key); break;
      case "recover": tryOtherJob(paid.job, key); break;
      case "reshoot": reshootJob(paid.job, key); break;
      case "score": void takeAction(paid.job.id, "score-again"); break;
    }
  }
  const paidLabels = { hd: "Make it HD", style: "Make previews", recover: "Try another model", reshoot: "Reshoot", score: "Score again" };
  const locked = busy || working || drafting || Boolean(uploading);
  const currentLookLabel = [effectiveStyle ? STYLE_PACKS.find(row => row.id === effectiveStyle)?.label ?? "Saved pack" : null, effectiveLook, effectivePhotoreal ? "Photoreal" : null, projectData.look?.notes].filter(Boolean).join(" · ") || "No project look set.";
  const takeName = selectedJob?.displayName ?? (selectedJob ? `Take ${visibleJobs.length - visibleJobs.findIndex(job => job.id === selectedJob.id)}` : "New take");
  function openImprove(job: JobView, assetId: string) {
    setImproveTarget({ media: job.kind === "image" ? "image" : "video", assetId, jobId: job.id, aspectRatio: job.payload.aspectRatio ?? null, durationSec: job.payload.durationSec ?? null, name: job.displayName ?? takeName });
  }
  const frozen = selectedJob?.payload.compile;
  const blocked = output === "video" && blocking.mode !== "off";
  const layout = layoutParts.use(blocked);
  const sheets = createSheets.use(pickerOpen || summaryOpen || compareOpen || moreOpen || improveTarget !== null);
  useIdlePreload(createSheets);
  const settingsPart = createSettings.use(frame.inspector);
  useIdlePreload(createSettings);
  const showLayout = blocked && canvasView === "layout";
  const layoutStale = Boolean(blocking.scene) && draftedFrom !== null && draftedFrom !== prompt && !staleKept && !drafting;
  const lengths = outputCaps && "duration" in outputCaps && outputCaps.duration?.kind === "choices" ? outputCaps.duration.values : null;
  const pacing = output === "video" && format.durationSec ? pacingIssue(prompt, format.durationSec, lengths) : null;
  const workspace = <>
    <Workspace className={`create-v3${initialPane ? " create-ready" : ""}`}>
      <CanvasHeader title="Create" children={blocked ? <div className="kit-view-switch" role="group" aria-label="Canvas">{(["layout", "takes"] as const).map(v => <button key={v} type="button" aria-pressed={canvasView === v} className={canvasView === v ? "camera-chip camera-chip-on" : "camera-chip"} onClick={() => setCanvasView(v)}>{v === "layout" ? "Layout" : "Takes"}</button>)}{showLayout && blocking.scene ? <LayoutRedraft disabled={locked} onRedraft={note => void redraftLayout(note)} /> : null}</div> : undefined} actions={visibleJobs.length >= 2 ? <button type="button" className="btn-quiet min-h-11" onClick={() => setCompareTakes(true)}>Compare</button> : null} more={<button type="button" className="kit-icon" aria-label="Take menu" disabled={!selectedJob} title={selectedJob ? undefined : "Make a take first."} onClick={() => setMoreOpen(true)}>⋯</button>} />
      <Canvas className="create-canvas" label={showLayout ? "Layout canvas" : "Take canvas"}><UploadStatus message={uploading} />{showLayout
        ? <div className="layout-canvas"><BlockingSwitch part="choices" state={blocking} onChange={setBlocking} disabled={locked} />{blocking.scene ? !layout ? null : <layout.LayoutStage status={drafting ? <p className="text-muted" role="status">Blocking the shot…</p> : null} stale={layoutStale} onKeepStale={() => setStaleKept(true)} hint={layoutHint} onRedraft={note => void redraftLayout(note)} /> : <div className="layout-empty" data-layout-empty><p className="label">{drafting ? "Blocking the shot…" : "Layout"}</p><p className="text-muted">{drafting ? "The model is placing the figures, props and camera. The take starts as soon as it is done." : blocking.reviewFirst !== false ? "Let it rip drafts the layout from your words and stops here so you can look at it." : "Let it rip drafts the layout from your words, then makes the take."}</p></div>}</div>
        : <TakeStage jobs={jobs} selectedId={selectedId} />}</Canvas>
      <div className="create-docks">
        {(dropError || pickCapsError || notice || projectData.note || !allowed || (prompt.trim() && inputIssue) || sameTakeView || movedNote) ? <div className="create-notice" role={dropError || pickCapsError ? "alert" : "status"}>{dropError ?? pickCapsError ?? notice ?? projectData.note ?? (!allowed ? "Add a key to generate" : inputIssue ?? (sameTakeView ? null : movedNote))}{sameTakeView ? <div data-same-take><p>Same inputs as {sameTakeView.label}. Reuse it or make a new take.</p><button className="btn-quiet min-h-11" onClick={sameTakeView.onReuse}>Reuse it</button><button className="btn-quiet min-h-11" onClick={sameTakeView.onNewTake}>Let it rip · Make a new take</button></div> : null}</div> : null}
        {pacing ? <div className="create-pacing" role="status" data-pacing><p>That is {pacing.beats} actions in {pacing.durationSec} s, which will feel rushed.{pacing.suggestedSec ? "" : " Cut some actions or pick a longer length."}</p>{pacing.suggestedSec ? <button type="button" className="btn-quiet min-h-11" onClick={() => setFormats(current => ({ ...current, video: { ...current.video, durationSec: pacing.suggestedSec! } }))}>Make it {pacing.suggestedSec} s</button> : null}</div> : null}
        <TipLine tipKey="plan-free-used" className="eng-create-note" />
        <Dock variant="composer"><Composer prompt={prompt} cap={promptLimit} capFrom={promptCaps?.status === "ready" ? promptCaps.promptFrom : "riff"} output={output} busy={locked} onPrompt={setPrompt} onOpenRefs={openRefs} cast={projectData.cast}
          improve={<ImproveButton prompt={prompt} model={previewParsed.id || null} media={output === "still" ? "image" : "video"} projectId={projectData.project?.id ?? null} onAccept={setPrompt} groupId={groupRef.current ?? "group_improve"} disabled={locked} />}
          chip={<span ref={outputChip} className="contents"><SummaryChip label="Output settings" summary={[output === "video" ? "Video" : "Image", keepPictureShape ? "Picture's shape" : format.aspectRatio, output === "video" && format.durationSec ? `${format.durationSec} s` : null, ownPick ? modelName(deployment, ownPick) : "Auto"].filter(Boolean).join(" · ")} onOpen={() => setSummaryOpen(true)} /></span>}
          line={<p data-harness-line><button type="button" className="text-link" onClick={() => { setSentPreview(true); frame.update({ inspector: true, tab: "sent" }); replaceQuery({ sent: true }); }}>See what's sent</button></p>}
          blocking={output === "video" && CAN_BLOCK ? <BlockingSwitch part="toggle" state={blocking} onChange={setBlocking} disabled={locked} /> : undefined}
          action={<>{spent && spent.microUsd > 0 ? <span className="font-mono text-xs text-muted" data-create-spent="" title="What the takes listed here have cost, their checks included.">Spent so far in Create: ${(spent.microUsd / 1_000_000).toFixed(2)}{spent.estimated ? " (estimated)" : ""}</span> : null}{needsCredit ? <span className="price-line font-mono text-xs text-muted" data-needs-credit="">{output === "video" ? "Videos need credit" : largerNeedsCredit ? "Larger sizes need credit" : "No free generations left"} · <a className="underline underline-offset-2 hover:text-[color:var(--text)]" href="/settings/plan">Add credit</a></span> : <PriceLine estimate={shownEstimate} compact freeLeft={freeLeft} />}<button type="button" className="btn-primary cut label min-h-11 px-6" disabled={!enabled || Boolean(uploading)} onClick={() => void submit()}>{drafting ? "Blocking…" : locked ? "Working…" : "Let it rip"}</button></>} />
        </Dock>
        {showLayout && !visibleJobs.length && !loading ? null : <Dock variant="takes"><TakeStrip jobs={jobs} selectedId={selectedId} loading={loading} error={error} onSelect={id => { setSelectedId(id); setSentPreview(false); }} onStartFrom={startFromTake} /></Dock>}
      </div>
      <Inspector name={takeName} onTab={tab => replaceQuery({ sent: tab === "sent", step: tab === "review" ? "review" : "shot" })} settings={settingsPart ? <settingsPart.CreateSettings defaultSection={initialStep === "look" || initialMode === "style" ? "look" : initialStep === "motion" ? "frames" : "shot"} blocking={blocking} layout={blocked && blocking.scene ? layout ? <layout.LayoutSections /> : <></> : undefined} blockingNote={reviewEstimate?.review?.faceNote ?? null} sentLength={() => sentPrompt(compiled ?? compileSent()).length} sentLimit={promptLimit} output={output} busy={locked} harness={{ ...harness, photoreal: effectivePhotoreal }} onHarness={patchHarness} camera={cameraPresetId} onCamera={setCameraPresetId} lens={lens} viewpoint={viewpoint} onLens={setLens} onViewpoint={setViewpoint}
        cast={projectData.cast} selectedCast={selectedCast} onCast={(id, selected) => setSelectedCast(current => selected ? [...current, id] : current.filter(item => item !== id))} references={refs} projectReferences={projectReferences} onOpenRefs={openRefs} onRemoveRef={index => {
          const next = refs.filter((_, i) => i !== index);
          setRefs(next);
          if (!canChooseView(output, useAs, [...next.map(row => row.use), ...projectReferences])) {
            setViewAngleId(null);
            replaceQuery({ view: null });
          }
        }}
        start={startFile ? { id: startAsset?.id ?? "", name: startName ?? startFile.name, thumb: startThumb } : savedStart ? { ...savedStart, thumb: `/api/media/${savedStart.id}?poster=1` } : null} end={endFrame ? { ...endFrame, thumb: `/api/media/${endFrame.id}?poster=1` } : null} startOn={mode === "image"} onStartOn={on => goMode(on ? "image" : "text")} onStart={onFile} onEnd={file => void uploadEnd(file)}
        motion={motionClip} motionClips={motionClips} onMotionFile={setMotionFile} onMotion={clip => { setMotionClip(clip); setMotionFile(null); }} motionMode={motionMode} onMotionMode={setMotionMode} nativeAudio={nativeAudio} audio={generateAudio} onAudio={setGenerateAudio}
        overrideLook={overrideLook} onOverrideLook={on => { if (on) { setStylePresetId(effectiveStyle); setLookPresetId(effectiveLook); patchHarness({ photoreal: effectivePhotoreal }); } setOverrideLook(on); }} lookLabel={currentLookLabel} lookPresetId={effectiveLook} onLook={setLookPresetId}
        style={effectiveStyle} packs={stylePacks} onStyle={setStylePresetId} previewing={new Set([...pendingPacks, ...jobs.filter(job => job.payload.stylePackId && ["queued", "running"].includes(job.status)).map(job => job.payload.stylePackId!)])} canPreview={canImage && !locked && !loading} onPreview={pack => ask({ kind: "style", pack })} packImagesLeftOut={packImagesLeftOut}
        seed={seed} onSeed={setSeed} pickBest={pickBest} onPickBest={setPickBest} imageCountMax={imageCountMax} useAs={useAs} onUseAs={value => { setUseAs(value); if (value !== "edit") setViewAngleId(null); replaceQuery({ use: value, output: "still", view: value === "edit" ? sentViewAngleId : null }); }} angle={sentViewAngleId} onAngle={id => { setViewAngleId(id); replaceQuery({ view: id, output: "still" }); }} promptOnly={stillPromptOnly} frontOnly={false} /> : <></>}
        sent={<TakeSent words={!sentPreview && selectedJob ? selectedJob.payload.userText ?? selectedJob.payload.prompt : prompt} prompt={!sentPreview && selectedJob ? selectedJob.payload.prompt : sentShown ? sentPrompt(compiled) : prompt} model={!sentPreview && selectedJob ? selectedJob.payload.model : sentModel} compile={!sentPreview && selectedJob ? frozen : compiled && prompter ? prompter.freezeCompile(compiled) : undefined} references={!sentPreview && selectedJob ? picturesSent(selectedJob) : refs.map(row => row.use)} />}
        review={selectedJob ? <><TakeReview jobId={selectedJob.id} status={selectedJob.status} qa={selectedJob.qa} approved={selectedJob.approved} canApprove={selectedJob.kind === "video"} disabled={locked} onChange={async () => { await refresh(); }} onReshoot={() => ask({ kind: "reshoot", job: selectedJob })} onScore={() => ask({ kind: "score", job: selectedJob })} onHd={selectedJob.kind !== "image" && selectedJob.payload.quality !== "final" && !selectedJob.payload.improvedFrom ? () => ask({ kind: "hd", job: selectedJob }) : undefined} onImprove={selectedAsset && (selectedJob.kind === "image" || selectedJob.kind === "video") ? () => openImprove(selectedJob, selectedAsset) : undefined} />
          {selectedJob.error?.code === "likeness_rejected" && selectedJob.recovery ? <button type="button" className="btn-quiet min-h-11" onClick={() => ask({ kind: "recover", job: selectedJob })}>Try {selectedJob.recovery.label}</button> : null}
          {selectedJob.faceNote || selectedJob.result?.note ? <p className="text-muted">{selectedJob.faceNote ?? selectedJob.result?.note}</p> : null}
          {(() => { const check = (selectedJob.result as { check?: { faults?: Array<{ id: string; what: string }>; note?: string; kept?: string } } | null | undefined)?.check; const note = check?.faults?.length ? pictureFaultNote(check.faults as never) : check?.note ?? ""; return note ? <p role="status" data-picture-note="">{note}{check?.kept ? " The earlier take is the better of the two." : ""}</p> : null; })()}
          {selectedJob.result?.pick ? <p data-pick-line>{selectedJob.result.pick.index ? `Picked still ${selectedJob.result.pick.index} of 2. ` : ""}{selectedJob.result.pick.reason}{selectedJob.result.assetIds?.[1] ? <> <a href={`/api/media/${selectedJob.result.assetIds[1]}`} target="_blank" rel="noreferrer">See the other</a></> : null}</p> : null}
        </> : undefined} />
    </Workspace>
    {summaryOpen && sheets ? <Sheet title="Output settings" size="sm" dismiss="light" onClose={() => setSummaryOpen(false)} footer={<button type="button" className="btn-outline cut label min-h-11 px-4 text-xs" data-dialog-initial="" onClick={() => setSummaryOpen(false)}>Done</button>}>
      <Select id="create-output" ariaLabel="Output" value={output} options={[{ value: "video", label: "Video" }, { value: "still", label: "Image" }]} onChange={value => goOutput(value as GenerateOutput)} disabled={locked} />
      <ModelControls role={overrideRole} settingsPick={settingsPicks?.[overrideRole] ?? ""} value={ownPick} disabled={locked} onChange={setOwnPick} />
      {outputCaps ? <sheets.OutputControls compact caps={outputCaps} value={keepPictureShape ? { ...format, aspectRatio: PICTURE_SHAPE } : format} pictureShape={editing} onChange={value => {
        if (editing) { setEditShape(value.aspectRatio === PICTURE_SHAPE ? null : value.aspectRatio); setFormats(current => ({ ...current, still: { ...value, aspectRatio: current.still.aspectRatio } })); return; }
        setFormats(current => ({ ...current, [output]: value }));
      }} hasReferences={hasReferences} startsFromPicture={startsFromPicture} disabled={locked} free={output === "still" && freeSize.upTo ? { upTo: freeSize.upTo, locked: freeSize.locked } : null} delivery={output !== "video" ? "none" : jobs.some(job => job.kind === "video" && job.status === "succeeded") ? "ready" : "locked"} /> : null}
    </Sheet> : null}
    {sheets ? <sheets.CompareDialog open={compareOpen} onClose={() => setCompareOpen(false)} models={<ModelControls role={overrideRole} settingsPick={settingsPicks?.[overrideRole] ?? ""} value={ownPick} disabled={locked} onChange={setOwnPick} />} estimate={reviewEstimate} freeLeft={freeLeft} canRun={enabled} busy={locked} hint={inputIssue ?? movedNote} onRun={() => { setCompareOpen(false); void submit(); }} /> : null}
    {improveTarget && sheets ? <sheets.ImproveTake target={improveTarget} groupId={groupRef.current ?? "group_improve"} onClose={() => setImproveTarget(null)} onStarted={id => { setNotice("Improving. The new take appears here when it is ready."); setSelectedId(id); void refresh(); }} /> : null}
    {moreOpen && sheets ? <Sheet title={takeName} label="Take menu" size="sm" dismiss="light" onClose={() => setMoreOpen(false)}>
      {selectedJob ? <div className="create-menu-actions"><button type="button" className="btn-quiet min-h-11" onClick={() => { setMoreOpen(false); startFromTake(selectedJob, { newSeed: true }); setForceNew(true); setNotice("Ready for another take. Review the estimate, then Let it rip."); }}>More like this</button>
        <button type="button" className="btn-quiet min-h-11" disabled={locked || !selectedAsset || selectedJob.status !== "succeeded"} onClick={() => { setMoreOpen(false); if (selectedAsset) openImprove(selectedJob, selectedAsset); }}>Improve this take</button>
        <button type="button" className="btn-quiet min-h-11" disabled={locked || selectedJob.kind === "image"} onClick={() => { setMoreOpen(false); startFromTake(selectedJob); setCompareOpen(true); }}>Compare models</button>
        <button type="button" className="btn-quiet min-h-11" onClick={() => { setMoreOpen(false); startFromTake(selectedJob); }}>Edit inputs</button>
        {selectedAsset && selectedJob.status === "succeeded" ? <><button type="button" className="btn-quiet min-h-11" disabled={!projectData.project} onClick={() => void useProjectValue("look")}>Use as project look</button>
          {selectedJob.kind === "image" ? <><button type="button" className="btn-quiet min-h-11" disabled={!projectData.project} onClick={() => void useProjectValue("cast")}>Add to cast</button><button type="button" className="btn-quiet min-h-11" disabled={!projectData.project} onClick={() => void useProjectValue("scene")}>Use as scene</button></> : <AddToEdit jobId={selectedJob.id} disabled={locked} openAfter />}
          <sheets.MediaActions assetId={selectedAsset} kind={selectedJob.kind === "image" ? "image" : "video"} initialName={takeName} onRenamed={name => setJobs(current => current.map(job => job.id === selectedJob.id ? { ...job, displayName: name } : job))} /><a className="btn-quiet min-h-11" href={`/api/media/${selectedAsset}?download=1`}>Download</a>
        </> : null}</div> : <p className="text-muted">Make a take to see its actions.</p>}
    </Sheet> : null}
    {paid ? <Sheet title={paidLabels[paid.kind]} label="Confirm generation" size="sm" onClose={() => setPaid(null)} footer={<><button type="button" className="btn-quiet" data-dialog-initial="" onClick={() => setPaid(null)}>Cancel</button><button type="button" className="btn-primary cut label min-h-11 px-6" disabled={locked || !paidEstimate || Boolean(paidEstimate.reviewError)} onClick={confirmPaid}>Let it rip</button></>}>
      {paid.kind === "hd" ? <div role="radiogroup" aria-label="How to make it HD">{(["upscale-draft", "rerender"] as const).map(mode => <button type="button" className="btn-quiet min-h-11" key={mode} role="radio" aria-checked={hdMode === mode} onClick={() => setHdMode(mode)}>{HD_MODE_LABELS[mode]}</button>)}</div> : null}
      {paid.kind === "hd" ? <p className="text-muted">{hdModeSays(hdMode)}</p> : null}<PriceLine estimate={paidEstimate} />{paidEstimate?.reviewError ? <p role="alert">{paidEstimate.reviewError}</p> : null}
    </Sheet> : null}
    {compareTakes ? <Sheet title="Compare takes" size="lg" dismiss="light" onClose={() => setCompareTakes(false)}><div className="create-compare-grid">{visibleJobs.filter(job => job.status === "succeeded").slice(0, 2).map(job => <TakeStage key={job.id} jobs={[job]} selectedId={job.id} />)}</div></Sheet> : null}
    {sheets ? <sheets.Picker
      open={pickerOpen}
      modelCap={output === "still" ? stillRefMax : videoReferenceMax}
      initial={refs.map((row) => row.use)}
      onUse={(next) => {
        if (!canChooseView(output, useAs, next)) {
          setViewAngleId(null);
          replaceQuery({ view: null });
        }
        const chip = (use: (typeof next)[number], items: LibraryRow[], avatarItems: AvatarRow[]): RefChip => {
          if (use.source.type === "asset") {
            return { use, name: "Upload", thumb: `/api/media/${use.source.id}?poster=1` };
          }
          if (use.source.type === "avatar") {
            const row = avatarItems.find((r) => r.id === use.source.id);
            const cover = row ? [...row.views].sort((a, b) => a.position - b.position)[0]?.assetId : null;
            return {
              use,
              name: row?.name ?? "Missing reference",
              thumb: cover ? `/api/media/${cover}?poster=1` : null,
            };
          }
          const row = items.find((r) => r.id === use.source.id);
          return {
            use,
            name: row?.name ?? "Missing reference",
            thumb: row?.assetIds[0] ? `/api/media/${row.assetIds[0]}?poster=1` : null,
          };
        };
        setRefs(next.map((use) => chip(use, library, avatars)));
        void Promise.all([
          fetchAllPages<LibraryRow>("/api/library/references"),
          fetchAllPages<AvatarRow>("/api/library/avatars"),
        ]).then(([got, avs]) => {
          const items = got.ok ? got.items : library;
          const avatarItems = avs.ok ? avs.items : avatars;
          if (got.ok) setLibrary(items);
          if (avs.ok) setAvatars(avatarItems);
          setRefs(current => current.map(row => chip(row.use, items, avatarItems)));
        });
      }}
      onClose={() => setPickerOpen(false)}
    /> : null}
    </>;
  // The canvas layout view and the inspector's layout sections share one editing state.
  return blocked && blocking.scene && layout ? <layout.LayoutEditorProvider scene={blocking.scene} onChange={scene => setBlocking(current => ({ ...current, scene }))} onReset={() => buildScene(layout)} disabled={locked}>{workspace}</layout.LayoutEditorProvider> : workspace;
}
