"use client";

import { ConfirmDialog, Sheet } from "../dialog";
import { Menu, MenuList, type MenuGroup } from "../kit/menu";
import { offerUndo } from "../undo";
import { copyProject, deleteProject, onProjectChange, registerProjectSave, rememberProject, selectedProject, syncProjectQuery } from "../project-context";
import { OrderedSave } from "../ordered-save";
import { newsDue } from "../job-polling";
import { SaveStatus } from "../save-status";
import { MediaActions } from "@/ui/media-actions";
import { castTicked, type FilmModels, isBlockedShot, layoutPeople, samePerson,
  blockedNeedsPicture,
  adFormat,
  FALLBACK_MAX_SEC,
  GENRES,
  formatBlocker,
  planTemplate,
  planLooks,
  ASPECT_RATIOS,
  hasPhotorealFace,
  parseRolePick,
  planFaceRoute,
  type ModelRole,
  LIGHTING_OPTIONS,
  MOOD_OPTIONS,
  filmLength,
  lengthProblem,
  JOIN_JUMP_LIMIT,
  clockLabel,
  readScript,
  jobNeedsYou,
  outcomeLabel,
  progressCopy,
  BRIEF_MEDIA,
  mediaMix,
  mediaUseLine,
  startPictures,
  templatesForMedia,
  type BudgetCaps,
  type Estimate,
  clipsQuote,
  filmCut,
  musicQuote,
  picturesQuote,
  planHd,
  soundsQuote,
  type Shot,
  DEFAULT_BUDGET,
  formatPrice,
  shortModelName,
  toolShown,
} from "@riff/core";
import type { ReferenceUse } from "@riff/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLedgerChange } from "@/ui/usage/usage-events";
import { changedPieces, firstFrameOf, inParagraphs, looksShown, piecesToReplan, scriptPieces, scriptRows as rowsOfScript, shotName, shotPromptRoom } from "@riff/core";
import { ShotScene, isSceneUse } from "./scene-stills";
import { carriesOn, looksSaid, withLooks, type LooksPatch } from "./shot-cast";
import { ShotCastRow } from "./shot-cast-row";
import { ShotPicture, takesPicture } from "./shot-picture";
import { playedLengths } from "./film-time";
import { FramesSwitch, ShotBoard, boardLength, boardScenes, type BoardFrames } from "./shot-board";
import { andList, BriefPanel } from "./brief-panel";
import { BatchPanel } from "./batch-panel";
import { needsWords, shotWords } from "./shot-words";
import { WatchPlayer } from "./watch-player";
import { ModelControls } from "@/ui/generate/model-controls";
import { ChevronIcon } from "@/ui/nav-icons";
import { modelsLine, QualityModels, type ModelPicks, type ModelRow } from "@/ui/generate/quality-models";
import { defaultDraftScope, draftScopeLine, draftScopeShots, type DraftScope } from "./draft-scope";
import { FramesExtras } from "./frames-extras";
import { FormatPanel, productItem, type PlannerSound } from "./format-panel";
import { needsPicture } from "./cast-pictures";
import { FRAMING_OPTIONS } from "@riff/core";
import { ShotBlocking, draftMissingLayouts, needsLayout } from "@/ui/blocking/shot-blocking";
import { CameraRow } from "@/ui/cameras/camera-row";
import { FieldLabel } from "@/ui/fields";
import { isPlainKey } from "@/ui/hotkeys";
import { Canvas, CanvasHeader, Dock, EmptyState, Inspector, InspectorGroup, InspectorSection, SummaryChip, Workspace, useAppFrame } from "@/ui/kit";
import { useProject } from "../use-project";
import { TakeSent, TakeReview } from "../kit/take-inspector";
import { picturesSent } from "../pictures-sent";
import { Picker } from "../references/picker";
import { STYLE_PACKS } from "@riff/core";
import { getJson, sendJson } from "@/settings/api";
import {
  writePlannerQuery,
  type PlannerStep,
  viewOfStep,
  type ShotPanel,
  type ShotEdit,
} from "./steps";
import { type QaView } from "@/ui/qa/qa-block";
import { PriceLine } from "@/ui/price-line";
import { Select } from "@/ui/select";
import { useEstimate, type EstimateQuery } from "@/ui/use-estimate";
import { queueIdea, takePlannerIdea } from "@/ui/generate/handoff";
import { beingWritten, ideaFailed, ideaLeft, leaveIdea, openIdea } from "./new-idea";
import { takePlanMedia, type PlanPicture } from "./plan-media";
import { ImproveButton } from "@/ui/generate/harness-bar";
import { deployment } from "@/brand";
import { useGuest } from "@/ui/guest";
import { keyLine } from "@/ui/key-line";
import { useBalance, useFreeGenerations, usesFreeGeneration } from "@/ui/model-access";
import { FailureReport } from "@/ui/failure-report";
import { ShotRefused, ShotsRefused, isRefused, refusedInARow } from "./shot-refused";
import { JobWait } from "@/ui/job-loader/job-loader";
import { ImproveTake, type ImproveTarget } from "@/ui/improve/improve-take";
import { Versions, type Version } from "./versions";

type PlanOutput = "shots" | "story" | "alternatives";
type RenderOutput = "draft" | "hd" | "pick" | "reshoot" | "resume" | "from" | "chain" | "score";
type GenerationReview = { title: string; detail: string; body: Record<string, unknown>; estimate: EstimateQuery; issue: string | null; jobId?: string;
  /** The shots it makes: each needs words first (`needsWords`). */ shots?: readonly Shot[] };

/** Let it rip in a dialog that shows a price: locked until that price is there, as Create's is. */
function PricedRun({ query, disabled, busy = false, label = "Let it rip", onRun }: { query: EstimateQuery; disabled: boolean; busy?: boolean; label?: string; onRun: () => void }) {
  const estimate = useEstimate(query);
  const short = useShortOfCredit(query, estimate);
  return <button type="button" className="btn-primary cut label min-h-11 px-4 text-xs" disabled={disabled || estimate === null || short !== null} aria-busy={busy || undefined} onClick={onRun}>{busy ? "Starting…" : label}</button>;
}

/**
 * What a run may cost at most, where people pay from a balance and theirs does not cover it; null when it does, and in the
 * free app. A run is many calls, each held before it starts, so one the balance cannot cover would stop partway through a
 * film. A picture a free generation pays for counts only for what is left to pay.
 */
function useShortOfCredit(query: EstimateQuery, estimate: Estimate | null): { most: number; have: number } | null {
  const have = useBalance();
  const free = useFreeGenerations();
  if (have === null || !estimate) return null;
  const most = estimate.upTo ?? estimate.oneTake ?? 0;
  const pictures = query.kind === "image" && free && usesFreeGeneration(free, estimate.review?.output ? `${estimate.review.output.model.provider}:${estimate.review.model}` : null) && (query.count ?? 1) <= free.left;
  const paid = pictures ? most - (estimate.lines.find(line => line.label === "Still")?.microUsd ?? 0) : most;
  return paid > Math.max(0, have) || (have <= 0 && !pictures && paid > 0) ? { most: paid, have: Math.max(0, have) } : null;
}

function PlannerPrice({ query, compact = false, extra }: { query: EstimateQuery; compact?: boolean; /** A paid extra: the price reads "+ $X for …". */ extra?: string }) {
  const estimate = useEstimate(query);
  const short = useShortOfCredit(query, estimate);
  // A shot no model can make is named with its fix, and the shots that go to another model are counted with the reason.
  return <><PriceLine estimate={estimate} compact={compact} extra={extra} />{!compact && estimate?.review?.settingsNote ? <p className="font-mono text-xs text-muted">{estimate.review.settingsNote}</p> : null}
    {!compact && estimate?.routeLines?.length ? <ul className="text-xs text-muted" data-route-lines="">{estimate.routeLines.map(line => <li key={line}>{line}</li>)}</ul> : null}
    {!compact && short ? <p className="text-sm" role="status" data-needs-credit="">This may take up to {formatPrice(short.most)} and you have {formatPrice(short.have)}. <a className="underline underline-offset-2" href="/settings/plan">Add credit</a></p> : null}
    {!compact && estimate?.reviewError ? <p className="text-sm" role="alert" data-route-refusal="">{estimate.reviewError}</p> : null}</>;
}

/** Fixed list plus None; keeps an unknown saved value selectable until changed. */
function shotLookOptions(
  rows: readonly { id: string; label: string }[],
  current: string,
): Array<{ value: string; label: string }> {
  const base = [{ value: "", label: "None" }, ...rows.map((row) => ({ value: row.id, label: row.label }))];
  if (current && !base.some((opt) => opt.value === current)) {
    return [...base, { value: current, label: current }];
  }
  return base;
}

type JobRow = {
  id: string;
  kind: string;
  status: string;
  approved?: boolean;
  checkpoint?: { faceNote?: string | null } | null;
  payload: { userText?: string; model?: string; compile?: import("@riff/core").FrozenCompile; references?: ReferenceUse[]; faceNote?: string | null; short?: string; prompt?: string; storyHelp?: boolean; projectId?: string; mode?: string; variant?: unknown; format?: string | null; genre?: string | null; /** A plan made from another idea (`openIdea`). */ newIdea?: { aspectRatio?: string }; shotId?: string | null; quality?: string; shotIds?: string[]; shotPicture?: "first" | "preview" | "end"; castSheet?: { castId: string }; planner?: { use: "voice" | "lipsync" | "effects"; shotId: string }; op?: string; editSource?: { assetId: string; change?: string }; improvedFrom?: { jobId: string; change: string } };
  progress: { fraction: number; label: string; etaSec: number | null } | null;
  result: { shotCount?: number; story?: string; assetIds?: string[]; assetId?: string; generationId?: string; joins?: Array<{ shotId: string; fromShotId: string; jump: number }>; sound?: { problems: Array<{ id: string; problem: string }> } } | null;
  error: { code?: string; message: string; hint: string } | null;
  createdAt: string;
  cancelRequested?: boolean;
  qa?: QaView | null;
};

type RecipeRow = { id: string; name: string; format: string };

type PlannerData = {
  projects?: Array<{ id: string; title: string; world: { variantOf?: string; variant?: { setting: string; value: string }; shots: Array<{ prompt?: string }> } }>;
  project: { id: string; title: string; aspectRatio: string; aspectSource?: "legacy" | "user"; world: { logline: string; story: string; format: string | null; genre?: string; variantOf?: string; sceneNotes?: Record<string, { summary: string; places: Array<{ name: string; what: string }> }>; script?: { text: string; scriptSec: number | null; notes: Record<string, string>; madeFrom?: Record<string, number> }; keptJoins?: string[]; models?: FilmModels; defaults?: { references: ReferenceUse[]; stylePresetId: string | null }; multiShotClips?: boolean } };
  shots: Shot[];
  recipes: RecipeRow[];
  jobs: JobRow[];
  caps: { nativeAudio: boolean; outputs?: { video?: import("@riff/core").OutputCapabilities } };
  canPlan: boolean;
  canImage: boolean;
  canRender: boolean;
  canHd: boolean;
  canScore: boolean;
  sound?: PlannerSound;
  modelRoles?: Record<ModelRole, string>;
  budget: BudgetCaps & { /** Calls this project has used, so a limit is named only when it is near. */ projectCallsUsed?: number };
  /** What this project has cost so far (reported where the provider said, else the listed-rate estimate). */
  spent?: { microUsd: number; estimated: boolean };
  /** Where each shot's draft goes, made again on every read: shots no model can make, with the fix. */
  routing?: { problems: Array<{ shotId: string; shot: number; message: string; fix: string; parts?: number }>; lines: string[]; /** How many characters of each shot's words its own model is sent, by shot. */ rooms?: Record<string, number> };
  lastAssetId: Record<string, string>;
  /** The approval gate (Plan options): pictures and drafts wait until the film as it is now is approved. */
  film?: { gate: boolean; approved: boolean };
  /** Milliseconds each shot keeps in the Editor sequence, or null before an Editor sequence exists. */
  sequenceMs?: { byShot: Record<string, number>; totalMs: number } | null;
};

const CAN_BLOCK = toolShown(deployment, "blocking");

/** What the main button calls each step that is not a run of clips. */
const STEP_WORD: Record<string, string> = { voices: "Make voices", effects: "Make the sounds", music: "Make the music", "lip-sync": "Lip sync", stitch: "Join the cut" };
const modelKey = (model: { provider: string; id: string } | null | undefined) => (model ? `${model.provider}:${model.id}` : "");
/** A shot's settings on this model, or on the default with none. */
function onModel(spec: Shot["spec"], pick: { provider: string; id: string } | null): Record<string, unknown> {
  const { model: _model, ...rest } = (spec ?? {}) as Record<string, unknown>;
  void _model;
  return pick ? { ...rest, model: { provider: pick.provider, id: pick.id } } : rest;
}

/** What a guest sees: an empty plan, ready for a brief. Nothing of anyone's is read, and starting it asks them to sign in. */
const GUEST_PLAN: PlannerData = {
  project: { id: "guest", title: "", aspectRatio: "16:9", world: { logline: "", story: "", format: null } },
  shots: [], recipes: [], jobs: [], caps: { nativeAudio: false }, canPlan: true, canImage: true, canRender: true, canHd: true, canScore: true,
  budget: { ...DEFAULT_BUDGET }, lastAssetId: {},
};

const NO_SHOTS: Shot[] = [];
const SESSION_KEY = "riff.session";

/** Every picture version of a shot, oldest first: each take it made, and each improvement with the change asked for. A picture in use that no take made (an upload) comes first. */
function pictureVersions(jobs: JobRow[], shot: Shot): Version[] {
  const made = jobs.filter(job => job.kind === "image" && job.status === "succeeded" && job.payload.shotId === shot.id && job.payload.shotPicture === "first")
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .flatMap(job => (job.result?.assetIds?.slice(0, 1) ?? []).map(assetId => ({ assetId, change: job.payload.editSource?.change })));
  const rows = shot.startImageAssetId && !made.some(row => row.assetId === shot.startImageAssetId) ? [{ assetId: shot.startImageAssetId, change: undefined as string | undefined, own: true }, ...made] : made;
  return rows.map((row, i) => ({ key: row.assetId, assetId: row.assetId, media: "image" as const, label: `Version ${i + 1}${row.change ? " · improved" : "own" in row ? " · your picture" : ""}`, ...(row.change ? { note: row.change } : {}), inUse: row.assetId === shot.startImageAssetId }));
}

/** Every finished clip version of a shot, oldest first: drafts, HD, reshoots and improvements. The one the shot uses is marked. */
function clipVersions(jobs: JobRow[], shot: Shot): Version[] {
  return jobs.filter(job => job.kind === "video" && job.status === "succeeded" && job.payload.shotId === shot.id && job.result?.assetId)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map((job, i) => ({ key: job.id, assetId: job.result!.assetId!, media: "video" as const, label: `Version ${i + 1}${job.payload.improvedFrom ? " · improved" : job.payload.quality === "final" ? " · HD" : ""}`, ...(job.payload.improvedFrom?.change ? { note: job.payload.improvedFrom.change } : {}), inUse: Boolean(job.result?.generationId && job.result.generationId === shot.latestGenerationId) }));
}

/** The take a shot shows: the one it uses, else its newest that has not failed. Improvements and version picks follow from this. */
function videoJobFor(jobs: JobRow[], shotId: string, generationId?: string | null): JobRow | undefined {
  const rows = jobs.filter((job) => job.kind === "video" && job.payload.shotId === shotId);
  const used = generationId ? rows.find((job) => job.result?.generationId === generationId) : undefined;
  return used ?? rows.find((job) => job.status !== "failed" && job.status !== "cancelled") ?? rows[0];
}

/**
 * The newest take asked for on a shot, where it failed and the shot still shows an earlier one. It stays said until a later take
 * is made: a model can take minutes to refuse, and whoever asked may be on another page by then.
 */
function failedBehind(jobs: JobRow[], shot: Shot): JobRow | undefined {
  const takes = jobs.filter((job) => job.kind === "video" && job.payload.shotId === shot.id && job.status !== "cancelled");
  const newest = takes.reduce<JobRow | undefined>((last, job) => (!last || job.createdAt > last.createdAt ? job : last), undefined);
  return newest?.status === "failed" && videoJobFor(jobs, shot.id, shot.latestGenerationId)?.id !== newest.id ? newest : undefined;
}

function failedShotNumber(shots: Shot[], jobs: JobRow[]): number | null {
  for (let i = 0; i < shots.length; i++) {
    const shot = shots[i];
    if (!shot) continue;
    if (videoJobFor(jobs, shot.id, shot.latestGenerationId)?.status === "failed") return i + 1;
  }
  return null;
}

function canResumeShot(shot: Shot, prevLast: string | undefined): boolean {
  if (shot.startImageAssetId && (shot.cut === "hard" || shot.startFrom === "image")) return true;
  return Boolean(prevLast);
}

function progressLine(job: JobRow): string | null {
  if (job.status !== "running" && job.status !== "queued") return null;
  if (job.status === "queued") return outcomeLabel("queued");
  return progressCopy({ kind: job.kind, quality: job.payload.quality, etaSec: job.progress?.etaSec });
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

function StepRail({ step, onStep }: { step: PlannerStep; onStep: (next: PlannerStep) => void }) {
  return <div role="tablist" aria-label="Planner views" className="kit-view-switch">{([ ["idea", "Script"], ["shots", "Board"], ["render", "Watch"] ] as const).map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={viewOfStep(step) === viewOfStep(id)} onClick={() => onStep(id)}>{label}</button>)}</div>;
}

const fmtSec = (n: number) => `${Math.round(n * 10) / 10} s`;
type Sequenced = NonNullable<PlannerData["sequenceMs"]>;
/** Authored length is what the shot asks the model for; the Editor sequence may keep less, more, or none of it. */
function lengthLine(shot: { id: string; durationSec: number }, seq: Sequenced | null | undefined): string {
  const kept = seq && shot.id in seq.byShot ? seq.byShot[shot.id]! / 1000 : seq && seq.totalMs > 0 ? 0 : null;
  return kept === null || Math.abs(kept - shot.durationSec) < 0.05 ? `Authored ${fmtSec(shot.durationSec)}` : `Authored ${fmtSec(shot.durationSec)} · In the Editor sequence ${fmtSec(kept)}`;
}
function sequenceLine(shots: Array<{ durationSec: number }>, seq: Sequenced | null | undefined): string {
  const authored = shots.reduce((sum, shot) => sum + shot.durationSec, 0);
  return !seq || Math.abs(seq.totalMs / 1000 - authored) < 0.05 ? `Sequence ${fmtSec(authored)}` : `Sequence ${fmtSec(authored)} authored · ${fmtSec(seq.totalMs / 1000)} in the Editor sequence`;
}

/** "Volt", "Volt and Grim", "Volt, Grim and Marella". */

export function PlannerStudio({ initialStep, initialPanel = "list", initialEdit = "prompt", initialJobId, initialProjectId = null }: { initialStep: PlannerStep; initialPanel?: ShotPanel; initialEdit?: ShotEdit; initialJobId?: string; initialProjectId?: string | null }) {
  const frame = useAppFrame();
  const { visitor, ask: askSignIn } = useGuest();
  const [shotMenuAt, setShotMenuAt] = useState<{ id: string; anchor: HTMLElement } | null>(null);
  const [editScriptOpen, setEditScriptOpen] = useState(false);
  const [reviewScriptOpen, setReviewScriptOpen] = useState(false);
  const [pickCast, setPickCast] = useState(false);
  /** Whose looks are open in the shot's Cast: one person at a time. */
  const [openLook, setOpenLook] = useState<string | null>(null);
  const [improveTarget, setImproveTarget] = useState<ImproveTarget | null>(null);
  const [showCast, setShowCast] = useState(false);
  const [boardFrames, setBoardFrames] = useState<BoardFrames>("start");
  const [joinAsk, setJoinAsk] = useState<{ shot: Shot; cut: Shot["cut"] } | null>(null);
  const [skipPictures, setSkipPictures] = useState(false);
  const [replan, setReplan] = useState(false);
  const [replanFrom, setReplanFrom] = useState<{ output: PlanOutput; genre: string | null } | null>(null);
  const planChip = useRef<HTMLDivElement>(null);
  const scopeRevert = useRef<{ renderOutput: typeof renderOutput; skipPictures: boolean; scope: DraftScope | null } | null>(null);
  const [openSection, setOpenSection] = useState<ShotEdit>(initialEdit);
  // Null until the person chooses: the scope then starts at the shots without a clip when only some have one.
  const [scopeChoice, setScopeKind] = useState<DraftScope | null>(null);
  const [step, setStep] = useState<PlannerStep>(initialStep);
  const [panel, setPanel] = useState<ShotPanel>(initialPanel);
  const [edit] = useState<ShotEdit>(initialEdit);
  const [data, setData] = useState<PlannerData | null>(null);
  const projectContext = useProject(data?.project.id ?? null);
  const [short, setShort] = useState("");
  // The starter text the app wrote into the brief box, while the person has not changed it. Focusing the box
  // selects it all, so typing replaces it; choosing another format replaces it. The person's own text is never touched.
  const [starter, setStarter] = useState<string | null>(null);
  const untouchedStarter = starter !== null && short === starter;
  const [incomingBrief, setIncomingBrief] = useState(false);
  const [templateAspect, setTemplateAspect] = useState<string | null>(null);
  // Pictures brought on Home with the idea: they go into the plan with it. A kind that sells a product takes the first as the
  // product, saved to the project's cast once the project is read (`broughtProduct`).
  const [planPictures, setPlanPictures] = useState<PlanPicture[]>([]);
  const [pendingProduct, setPendingProduct] = useState<ReferenceUse | null>(null);
  const [broughtProduct, setBroughtProduct] = useState(false);
  // An idea sent from Home, search or a template fills the box once, then is forgotten.
  useEffect(() => {
    const pending = takePlannerIdea();
    if (!pending) return;
    setIncomingBrief(true);
    const written = pending.template ? `${pending.idea}\n\nAim for ${pending.template.shots} shots.${pending.template.music ? " Cut to the beat." : ""}` : pending.idea;
    setShort(written);
    if (pending.template) setStarter(written);
    const media = takePlanMedia(pending.idea);
    // The film's shape follows the brought media where they make it clear, else the kind's own.
    setTemplateAspect(media?.aspect ?? pending.template?.aspect ?? null);
    if (media) {
      const asProduct = pending.template?.media.pictures === "product";
      setPendingProduct(asProduct ? media.pictures[0]!.use : null);
      setBroughtProduct(asProduct);
      setPlanPictures(asProduct ? media.pictures.slice(1) : media.pictures);
    }
    // A template is a format: it shapes the plan, and Plan options shows what it asks for.
    if (pending.template) { setFormat(pending.template.id); if (pending.template.needs.length) setPlanOptionsOpen(true); }
  }, []);
  // A guest's brief is kept as they write it, the way Home hands an idea over, so signing in with Google (which leaves the
  // page) brings them back to it. Signed in without leaving, the box still holds it and the kept copy is dropped.
  const kept = useRef(false);
  useEffect(() => {
    if (visitor && short.trim()) { queueIdea(short); kept.current = true; }
    else if (kept.current) { takePlannerIdea(); kept.current = false; }
  }, [visitor, short]);
  // A product brought on Home becomes the project's product once the project has been read, as Plan options' Product sets it.
  useEffect(() => {
    if (!pendingProduct || projectContext.state !== "ready") return;
    setPendingProduct(null);
    setProduct(pendingProduct);
  }, [pendingProduct, projectContext.state]);
  const [planOutput, setPlanOutput] = useState<PlanOutput>("shots");
  const [renderOutput, setRenderOutput] = useState<RenderOutput>("draft");
  const [pickedShots, setPickedShots] = useState<string[]>([]);
  const [joinMode, setJoinMode] = useState(false);
  const [joinPicked, setJoinPicked] = useState<string[]>([]);
  const [reviewCut, setReviewCut] = useState(false);
  const [reviewShotId, setReviewShotId] = useState<string | null>(null);
  const [reviewJobId, setReviewJobId] = useState(initialJobId);
  const [replaceRequest, setReplaceRequest] = useState<Record<string, unknown> | null>(null);
  const [format, setFormat] = useState<string | null>(null);
  const [genre, setGenre] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [recipesOpen, setRecipesOpen] = useState(false);
  const [stopAsk, setStopAsk] = useState(false);
  const [planOptionsOpen, setPlanOptionsOpen] = useState(false);
  const pendingSelect = useRef<Set<string> | null>(null);
  const [recipeName, setRecipeName] = useState("");
  const [recipePick, setRecipePick] = useState("");
  const [busy, setBusy] = useState(false);
  /** The request `post` is sending, so the button that sent it can say so. */
  const [posting, setPosting] = useState<Record<string, unknown> | null>(null);
  /** Counts the questions `post` asks (replace this plan?), so a sheet that sent a request closes only if no new one was asked. */
  const asked = useRef(0);
  const [modelsOpen, setModelsOpen] = useState(false);
  const [recipeSaved, setRecipeSaved] = useState<{ name: string; ok: boolean } | null>(null);
  const [error, setError] = useState<{ message: string; hint: string; replace?: boolean; /** The job that failed, so its report can be sent. */ jobId?: string } | null>(null);
  const [blockingLine, setBlockingLine] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<"plan" | "recipe" | "brief" | null>(null);
  const [scopeAsk, setScopeAsk] = useState(false);
  const [multiIds, setMulti] = useState<string[]>([]);
  const [pictureAsk, setPictureAsk] = useState<{ title: string; detail: string; body: Record<string, unknown>; count: number; hasReferences: boolean } | null>(null);
  const [hardCutAsk, setHardCutAsk] = useState<{ shotId: string; assetId: string } | null>(null);
  const [deleteAsk, setDeleteAsk] = useState(false);
  const [, setDone] = useState<{ title: string; detail: string } | null>(null);
  const seenJobs = useRef<Map<string, string> | null>(null);
  const mountedAt = useRef(Date.now());
  const doneTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [generateAudio, setGenerateAudio] = useState(false);
  const [voiceConsent, setVoiceConsent] = useState(false);
  const lock = useRef(false);
  const joining = useRef(false);
  const groupRef = useRef<string | null>(null);
  const loadedProject = useRef<string | null>(null);
  const readVersion = useRef(0);
  const projectRef = useRef<string | null>(null);
  const [edits] = useState(() => new OrderedSave<Record<string, unknown>>(async (key, patch) => {
    const [projectId, shotId] = key.split("/");
    const got = await sendJson("/api/planner", "POST", { action: "patch-shot", projectId, shotId, patch });
    if (!got.ok) throw new Error(`${got.message} ${got.hint}`);
  }));
  useEffect(() => registerProjectSave(() => edits.flush()), [edits]);

  const load = useCallback(async () => {
    // A guest has no plan yet: an empty one, nothing read. Starting it, or changing it, asks them to sign in first.
    if (visitor) { setData(GUEST_PLAN); return; }
    const version = ++readVersion.current;
    const epoch = edits.epoch;
    const groupId = groupRef.current ?? sessionId();
    groupRef.current = groupId;
    const read = () => getJson<PlannerData>(`/api/planner?groupId=${encodeURIComponent(groupId)}${projectRef.current ? `&project=${encodeURIComponent(projectRef.current)}` : ""}`, { revision: epoch });
    let got = await read();
    // A remembered plan that was deleted (here or in another tab) falls back to the latest plan.
    if (!got.ok && projectRef.current) { projectRef.current = null; got = await read(); }
    if (version !== readVersion.current) return;
    if (!got.ok) {
      setError({ message: "The planner could not be loaded.", hint: "Reload the page." });
      return;
    }
    if (epoch !== edits.epoch) return;
    projectRef.current = got.data.project.id;
    rememberProject(got.data.project.id);
    syncProjectQuery(got.data.project.id, true);
    setData({ ...got.data, shots: got.data.shots.map(row => ({ ...row, ...edits.overlay(`${got.data.project.id}/${row.id}`) })) });
    if (loadedProject.current !== got.data.project.id) {
      const initial = loadedProject.current === null;
      loadedProject.current = got.data.project.id;
      setShort(previous => initial ? previous || got.data.project.world.logline || "" : got.data.project.world.logline || "");
      setFormat(previous => initial ? previous ?? got.data.project.world.format : got.data.project.world.format);
      setGenre(previous => initial ? previous ?? got.data.project.world.genre ?? null : got.data.project.world.genre ?? null);
    }
    setSelectedId((prev) => prev ?? got.data.shots[0]?.id ?? null);
  }, [edits, visitor]);
  // A cost recorded or settled after the clips finished still reaches Spent so far in Planner, as it reaches the header.
  useLedgerChange(load);

  // A project the person switched to is named in the address, so a reload or a shared link opens it.
  useEffect(() => onProjectChange(change => syncProjectQuery(change.to)), []);

  useEffect(() => {
    // A link names its project; the tab adopts it now, before a new tab's default could pick another.
    if (initialProjectId && projectRef.current === null && selectedProject() !== initialProjectId) rememberProject(initialProjectId);
    projectRef.current ??= initialProjectId ?? selectedProject();
    void load();
  }, [load, initialProjectId]);

  useEffect(() => {
    const changed = () => { const id = selectedProject(); if (id && id !== projectRef.current) { projectRef.current = id; syncProjectQuery(id, true); setSelectedId(null); setMulti([]); edits.invalidateReads(); void load(); } };
    window.addEventListener("riff:project", changed);
    return () => window.removeEventListener("riff:project", changed);
  }, [load, edits]);

  const workSeen = useRef({ at: 0 });
  useEffect(() => {
    if (!newsDue(workSeen.current, data?.jobs ?? [])) return;
    const t = setInterval(() => void load(), 2000);
    return () => clearInterval(t);
  }, [data?.jobs, load]);

  // Work you started on a step finishes with a short success note, then the next step opens. A page you merely open stays as it is.
  useEffect(() => {
    if (!data) return;
    const before = seenJobs.current;
    seenJobs.current = new Map(data.jobs.map(job => [job.id, job.status]));
    if (!before) return;
    // Work that was running here and failed says why. A shot's first clip says it on the shot's own card; a plan or a picture has
    // none, and a new take or an HD clip is behind the clip the shot still shows.
    const shotOf = (job: JobRow) => data.shots.find(shot => shot.id === job.payload.shotId);
    // Over since the last look: seen at work before, or begun and ended since this page opened.
    const justEnded = (job: JobRow) => ["queued", "running"].includes(before.get(job.id) ?? "") || (!before.has(job.id) && Date.parse(job.createdAt) >= mountedAt.current - 1000);
    const failed = data.jobs.find(job => job.status === "failed" && justEnded(job) && (job.kind !== "video" || (shotOf(job) && videoJobFor(data.jobs, shotOf(job)!.id, shotOf(job)!.latestGenerationId)?.id !== job.id)));
    if (failed?.payload.newIdea) setError(ideaFailed(failed, data.shots.length > 0));
    else if (failed) setError({ message: `${failed.kind === "video" ? `Shot ${shotOf(failed)!.index + 1}: ` : ""}${failed.error?.message ?? "That did not finish."}`, hint: failed.error?.hint ?? "Try again.", jobId: failed.id });
    const finished = data.jobs.filter(job => job.status === "succeeded" && justEnded(job));
    if (!finished.length) return;
    // HD was chosen for one run. Once its film is joined, the dock goes back to what comes next: the film itself.
    if (finished.some(job => job.kind === "stitch" && job.payload.quality === "final")) { setRenderOutput(current => current === "hd" ? "draft" : current); setSkipPictures(false); }
    const picturing = data.jobs.some(job => job.kind === "image" && job.payload.shotPicture && (job.status === "queued" || job.status === "running"));
    let note: { title: string; detail: string; next?: PlannerStep } | null = null;
    const planned = finished.find(job => job.kind === "plan");
    if (step === "idea" && planned) note = { title: "Shots planned", detail: `${planned.result?.shotCount ?? data.shots.length} shots, ready to review.`, next: "shots" };
    else if (step === "shots" && !picturing && finished.some(job => job.kind === "image" && job.payload.shotPicture === "first")) note = { title: "Pictures ready", detail: "The board has your pictures." };
    else if (step === "render") { const cut = finished.find(job => job.kind === "stitch"); if (cut) note = { title: cut.payload.quality === "final" ? "Your HD cut is ready" : "Your cut is ready", detail: "Preview and download it below." }; }
    if (!note) return;
    const { next, ...shown } = note;
    setDone(shown);
    if (doneTimer.current) clearTimeout(doneTimer.current);
    doneTimer.current = setTimeout(() => { setDone(null); if (next) goStep(next); }, 1500);
  }, [data?.jobs]);
  useEffect(() => () => { if (doneTimer.current) clearTimeout(doneTimer.current); }, []);

  function goStep(next: PlannerStep) {
    if (doneTimer.current) { clearTimeout(doneTimer.current); doneTimer.current = null; }
    setStep(next);
    const nextPanel = next === "shots" ? panel : "list";
    if (next !== "shots") setPanel("list");
    window.history.replaceState(null, "", writePlannerQuery(next, nextPanel, edit));
  }

  function goPanel(next: ShotPanel) {
    setPanel(next);
    window.history.replaceState(null, "", writePlannerQuery("shots", next, edit));
  }


  const [stopping, setStopping] = useState(false);
  /** Cancels everything still queued in this short. Jobs already running finish, so nothing paid for is thrown away. */
  async function stopAll() {
    setStopping(true);
    try {
      await fetch("/api/planner", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ projectId: data?.project.id, action: "stop-all", groupId: groupRef.current ?? sessionId() }) }).catch(() => null);
      edits.invalidateReads();
      await load();
    } finally { setStopping(false); }
  }
  // Sound settings save in order, each with every value chosen so far, and never wait on or block a paid start.
  const soundSaves = useRef<Promise<unknown>>(Promise.resolve());
  function saveSound(next: Omit<Pick<PlannerSound, "music" | "narratorVoiceId" | "captions" | "endCard" | "effects" | "splitEdits">, never> & { talking: import("@riff/core").TalkingChoice }) {
    // Following the model is settled by the server; until it answers, speech stays as it was.
    setData(current => current?.sound ? { ...current, sound: { ...current.sound, ...next, talking: next.talking === "model" ? current.sound.talking : next.talking, talkingChoice: next.talking } } : current);
    const projectId = data?.project.id;
    soundSaves.current = soundSaves.current.then(async () => {
      const res = await fetch("/api/planner", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "set-sound", projectId, sound: next }) }).catch(() => null);
      if (!res?.ok) setError({ message: "That setting was not saved.", hint: "Choose it again." });
    });
  }
  async function post(body: Record<string, unknown>, replace = false) {
    if (body.action === "patch-shot" && data?.project && typeof body.shotId === "string") {
      edits.enqueue(`${data.project.id}/${body.shotId}`, body.patch as Record<string, unknown>);
      return true;
    }
    if (lock.current) return false;
    lock.current = true;
    setBusy(true); setPosting(body);
    setError(null);
    try {
      if (!await edits.flush()) return false;
      const groupId = groupRef.current ?? sessionId();
      groupRef.current = groupId;
      const res = await fetch("/api/planner", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: data?.project.id, ...body, replace, groupId }),
      });
      const json = (await res.json().catch(() => ({}))) as { message?: string; hint?: string };
      if (!res.ok) {
        // Only a plan or recipe over existing shots asks to replace them; a busy short or other conflict just says why.
        const replaceAsk = res.status === 409 && ["plan", "story-help", "variants", "load-recipe"].includes(String(body.action)) && !json.message?.startsWith("This short already has a job working");
        setError({ message: json.message ?? "The plan could not be read.", hint: json.hint ?? "Plan again.", replace: replaceAsk });
        if (replaceAsk) {
          asked.current += 1;
          setReplaceRequest({ projectId: data?.project.id, ...body });
          setConfirm(body.action === "load-recipe" ? "recipe" : json.message === "This project already has a plan." ? "brief" : "plan");
        }
        return false;
      }
      edits.invalidateReads();
      if (body.action === "select-project") { setSelectedId(null); setShort(""); setFormat(null); setTemplateAspect(null); setIncomingBrief(false); setPlanOutput("shots"); setRenderOutput("draft"); setReviewShotId(null); setPlanPictures([]); setBroughtProduct(false); }
      // A plan that started is no longer "re-plan needed", whichever button started it (the dock, or Replace this plan
      // after the question): the dock then follows the new plan with no reload.
      if (["plan", "story-help", "variants"].includes(String(body.action))) { setIncomingBrief(false); setTemplateAspect(null); setReplan(false); setReplanFrom(null); }
      if (body.action === "clear-script") { setSelectedId(null); setShort(""); setFormat(null); setTemplateAspect(null); setIncomingBrief(false); setReviewJobId(undefined); setPlanPictures([]); setBroughtProduct(false); }
      if (body.action === "load-recipe") { setRenderOutput("draft"); setReviewShotId(null); }
      if (body.action === "select-project" && typeof body.projectId === "string") projectRef.current = body.projectId;
      // A plan may start a new project, so the page follows wherever it landed. Alternatives are made beside the project on
      // screen, which stays: following the last project touched anywhere moved the page off it and hid its alternatives.
      if (["plan", "story-help", "delete-project", "duplicate-project"].includes(String(body.action))) projectRef.current = null;
      await load();
      return true;
    } catch {
      setError({ message: "The action could not be started.", hint: "Check the job list before trying again." });
      return false;
    } finally {
      setBusy(false); setPosting(null);
      lock.current = false;
    }
  }
  /** A question sheet's answer: the sheet stays open, its button saying so, until the request is sent. */
  function answer(body: Record<string, unknown>, replace: boolean, close: () => void) {
    const before = asked.current;
    void post(body, replace).then(() => { if (asked.current === before) close(); });
  }
  const closeReplace = () => { setConfirm(null); setReplaceRequest(null); };
  const replacing = Boolean(posting && replaceRequest && posting.action === replaceRequest.action);

  useEffect(() => {
    const before = pendingSelect.current;
    if (!before || !data) return;
    const added = data.shots.find(row => !before.has(row.id));
    if (added) { pendingSelect.current = null; setSelectedId(added.id); setOpenSection("prompt"); frame.show("settings"); }
  }, [data]);
  useEffect(() => {
    if (!data) return;
    const query = new URLSearchParams(window.location.search);
    if (query.get("render") === "1") { setSkipPictures(true); setScopeAsk(true); }
    const id = query.get("shot");
    const job = data.jobs.find(row => row.id === reviewJobId);
    if (job?.payload.shotId || id) setSelectedId(job?.payload.shotId ?? id);
    if (initialPanel === "shot" || id || job) frame.show(job || query.get("tab") === "review" ? "review" : "settings");
  }, [data?.project.id, frame.ready]);
  // The short's sound choice sets the Native sound default; a plan or a cast picture changes the project cast, so memory reloads.
  useEffect(() => { if (data?.sound) setGenerateAudio(data.sound.talking === "native"); }, [data?.sound?.talking]);
  const projectStamp = (data?.project as { updatedAt?: string } | undefined)?.updatedAt;
  useEffect(() => { if (projectStamp) void projectContext.reload(); }, [projectStamp]);
  // Another idea for this film. The film keeps its last plan until the new one is ready, so while that is being written the page
  // shows the idea and how far it is, as it does for a first plan. If it fails or is stopped, the last plan is there again.
  const idea = openIdea(data?.jobs ?? [], data?.project.id);
  const replanning = Boolean(idea && beingWritten(idea));
  const shots = replanning ? NO_SHOTS : data?.shots ?? NO_SHOTS;
  // The idea stays in the brief box until its plan is ready, also where it was asked for in another tab or by an AI app.
  useEffect(() => {
    if (!idea || !data || (!replanning && ideaLeft(data.project.id, idea.id))) return;
    if (!short.trim() || short.trim() === data.project.world.logline.trim()) {
      setShort(idea.payload.short ?? ""); setFormat(idea.payload.format ?? null); setGenre(idea.payload.genre ?? null);
      setTemplateAspect(idea.payload.newIdea?.aspectRatio ?? null); setPlanOutput(idea.payload.storyHelp ? "story" : "shots");
    }
    if (replanning) return;
    setIncomingBrief(true);
    if (idea.status === "failed") setError(current => current ?? ideaFailed(idea, data.shots.length > 0));
  }, [idea?.id, replanning]);
  const multi = multiIds.filter(id => shots.some(shot => shot.id === id));
  const selected = shots.find((row) => row.id === selectedId) ?? shots[0] ?? null;
  // An Undo pressed later writes to the shots as they are by then.
  const shotsNow = useRef(shots);
  useEffect(() => { shotsNow.current = shots; }, [shots]);
  const linked = data?.jobs.find(job => job.id === reviewJobId && (!job.payload.shotId || job.payload.shotId === selected?.id));
  const shotJob = linked?.kind === "video" ? linked : selected ? videoJobFor(data?.jobs ?? [], selected.id, selected.latestGenerationId) : undefined;
  const stageAsset = shotJob?.status === "succeeded" ? shotJob.result?.assetId : undefined;
  const story = replanning ? "" : data?.project.world.story ?? "";
  const defaultRefs = projectContext.memory ? [...projectContext.cast.flatMap(item => item.references), ...projectContext.memory.sceneReferences] : data?.project.world.defaults?.references ?? [];
  const pasted = useMemo(() => readScript(short), [short]);
  // A blocked shot needs its set picture (the empty place) even when it has a composed picture: that one is never sent.
  const allMissingPictures = shots.filter(shot => takesPicture(shot) && shot.prompt.trim() && (!shot.startImageAssetId || blockedNeedsPicture(shot)));
  // What a run makes is chosen by its scope, for pictures and for clips alike: the shots picked together, else the whole short.
  const scopeKind: DraftScope = scopeChoice ?? defaultDraftScope(shots, multi.length);
  const scopedShots = draftScopeShots(shots, scopeKind, multi.length > 1 ? multi : selected ? [selected.id] : [], selected?.index ?? null);
  const inScope = new Set(scopedShots.map(shot => shot.id));
  const missingPictures = allMissingPictures.filter(shot => inScope.has(shot.id));
  // People in those shots without a picture get one first; the shot pictures follow from it. A blocked shot's people are in its
  // layout, not its subjects: those with no cast picture yet are made first too.
  function picturedFirst(missing: Shot[]) {
    const cast = projectContext.cast.filter(item => needsPicture(item) && missing.some(shot => shot.spec?.subjects?.some(subject => subject.castId === item.id)));
    const layout = [...new Set(missing.filter(shot => isBlockedShot(shot)).flatMap(shot => layoutPeople(shot)))].filter(name => !projectContext.cast.some(item => samePerson(item.name, name) && !needsPicture(item)));
    return { count: cast.length, names: [...new Set([...cast.map(item => item.name), ...layout.filter(name => !cast.some(item => samePerson(item.name, name)))])], then: missing.length > 0 && missing.every(shot => isBlockedShot(shot)) ? "the empty place" : missing.length === 1 ? "the shot" : "each shot" };
  }
  const peopleFirst = picturedFirst(missingPictures);
  // A format suggests its ratio until one is chosen; the plan applies the suggestion.
  const chosenAspect = data?.project.aspectSource === "user";
  const suggestedAspect = !chosenAspect ? adFormat(format)?.aspect ?? null : null;
  const ideaAspect = templateAspect ?? suggestedAspect ?? data?.project.aspectRatio ?? "16:9";
  const aspectHint = suggestedAspect && suggestedAspect !== data?.project.aspectRatio ? `Suggested for ${adFormat(format)!.label}.` : null;
  // A pasted script already is the story, so the story output falls back to the shot plan.
  const output: PlanOutput = pasted.kind !== "brief" && planOutput === "story" ? "shots" : planOutput;
  const savedScript = data?.project.world.script;
  // The script as pieces, each beside the shots made from it, and the pieces that changed since the shots were planned.
  const byParagraph = useMemo(() => inParagraphs(savedScript?.text, savedScript?.madeFrom), [savedScript?.text, savedScript?.madeFrom]);
  const pieces = useMemo(() => scriptPieces(short, byParagraph), [short, byParagraph]);
  const changedNow = useMemo(() => (savedScript?.text && shots.length ? changedPieces(savedScript.text, short, byParagraph) : []), [savedScript?.text, short, shots.length, byParagraph]);
  // The changed pieces that can be planned again while every other shot stays; null where the whole film has to be.
  const replannable = useMemo(() => (savedScript?.text && shots.length ? piecesToReplan(savedScript.text, short, shots.map(shot => shot.id), savedScript.madeFrom) : null), [savedScript?.text, savedScript?.madeFrom, short, shots]);
  const [highlightPiece, setHighlightPiece] = useState<number | null>(null);
  /** A plain press picks this shot alone; `also` keeps its whole scene picked with it. */
  function openShot(shotId: string, also: string[] = []) {
    setReviewJobId(undefined);
    setSelectedId(shotId);
    pickShots(also.length > 1 ? also : []);
    setReviewCut(false);
    setOpenSection("prompt");
    frame.show("settings");
    setHighlightPiece(shots.findIndex(shot => shot.id === shotId));
    const url = new URL(window.location.href); url.searchParams.set("shot", shotId); url.searchParams.set("panel", "shot"); window.history.replaceState(null, "", url);
  }
  /** Shots picked together: their settings change together, and the next run makes only them, whatever was chosen before. */
  function pickShots(ids: string[]) { setMulti(ids); if (ids.length > 1) setScopeKind(null); }
  /** Adds a shot to the ones picked, or takes it out. One left alone is simply the selected shot. */
  function togglePick(id: string) {
    const next = multi.includes(id) ? multi.filter(value => value !== id) : multi.length === 0 && selected && selected.id !== id ? [selected.id, id] : [...multi, id];
    if (next.length === 1) setSelectedId(next[0]!);
    pickShots(next.length > 1 ? next : []);
  }
  const isPicked = (shot: Shot | undefined) => Boolean(shot && (multi.length > 1 ? multi.includes(shot.id) : selected?.id === shot.id));
  const cutToTrack = planTemplate(format)?.sound === "track" && Boolean(data?.sound?.music);
  const played = playedLengths(shots, cutToTrack);
  const scriptLine = savedScript && savedScript.text === short && savedScript.scriptSec !== null && shots.length
    ? `Script ${clockLabel(savedScript.scriptSec)} · Planned ${clockLabel(played.reduce((sum, shot) => sum + shot.durationSec, 0))}`
    : null;
  const nativeAudio = data?.caps.nativeAudio === true;
  const videoOutput = data?.caps.outputs?.video;
  const durationChoices = videoOutput?.status === "ready" && videoOutput.duration?.kind === "choices" ? videoOutput.duration.values : null;
  // A shot may hold a whole scene, so it is never capped. The clip gets the room of the model this shot goes to, the number AI apps
  // are told too; until it has words, and so a model, the standing model's. One that lists no limit gets the planner's fallback, not
  // the Create one.
  const shotRoom = data?.routing?.rooms?.[selected?.id ?? ""] ?? (videoOutput?.status === "ready" ? shotPromptRoom(videoOutput.promptFrom === "model" ? videoOutput.promptMax : null, videoOutput.model.id) : null);
  // A typed length follows the render model's own range; Riff's 30 s only when the model publishes no longest length.
  const durationRange = videoOutput?.status === "ready" && videoOutput.duration?.kind === "range" ? { min: videoOutput.duration.min, max: videoOutput.duration.max } : { min: 1, max: FALLBACK_MAX_SEC };
  const canPlan = data?.canPlan === true;
  const jobs = data?.jobs ?? [];
  const selectedQa = selected ? videoJobFor(jobs, selected.id, selected.latestGenerationId)?.qa ?? null : null;
  const missingClip = shots.findIndex((shot) => videoJobFor(jobs, shot.id, shot.latestGenerationId)?.status !== "succeeded");
  const clipsReady = shots.length > 0 && missingClip < 0;
  const stitchJobs = jobs.filter(job => job.kind === "stitch" && job.payload.shotIds?.join("|") === shots.map(shot => shot.id).join("|"));
  // A cut of chosen clips only is shown too, but only a cut of every shot unlocks HD.
  const shownStitchJobs = jobs.filter(job => job.kind === "stitch" && (job.payload.shotIds ?? []).length > 0 && (job.payload.shotIds ?? []).every(id => shots.some(shot => shot.id === id)));
  // The cut that is the film now: every shot, in order, on the clip it uses. One joined earlier is it again when a shot goes back
  // to the clip that cut holds.
  const filmNow = filmCut(shots, jobs);
  const stitchJob = filmNow.current && stitchJobs[0]?.id === shownStitchJobs[0]?.id && stitchJobs[0]?.status === "succeeded" ? filmNow.current : shownStitchJobs[0];
  const clipShots = shots.filter(shot => videoJobFor(jobs, shot.id, shot.latestGenerationId)?.status === "succeeded");
  const joinList = clipShots.filter(shot => joinPicked.includes(shot.id));
  const stitchDone = stitchJob?.status === "succeeded";
  const stitchAsset = stitchJob?.result?.assetId;
  // What comes next follows the film as it is: a shot made again since the join, or added, asks for the join again before HD.
  const cutReady = filmNow.current !== null;
  const filmAsset = filmNow.finished ? filmNow.current?.result?.assetId : undefined;
  // Shots picked together are what the next run makes, also when every one of them has a clip and the cut is joined.
  const again = multi.length > 1 && clipsReady;
  // Continue joins measured on the last joined cut that jump more than the limit, unless kept for this take.
  const jumps = stitchDone ? (stitchJob?.result?.joins ?? []).filter(row => {
    const shot = shots.find(item => item.id === row.shotId);
    return row.jump > JOIN_JUMP_LIMIT && shot && !(data?.project.world.keptJoins ?? []).includes(`${shot.id}:${shot.latestGenerationId ?? ""}`);
  }) : [];
  // Takes the cut would carry that failed or could not be scored, so the person sees them before exporting.
  const weakTakes = shots.flatMap((shot, i) => { const status = shot.latestGenerationId ? videoJobFor(jobs, shot.id, shot.latestGenerationId)?.qa?.status : undefined; return status === "fail" || status === "held" || status === "unreadable" ? [i] : []; });
  const stitchLine =
    stitchJob?.status === "running" || stitchJob?.status === "queued" ? progressLine(stitchJob) : null;
  // What the free sound checks found on the joined cut: said on the cut, so it is seen before the cut is called finished.
  const cutSound = stitchDone ? stitchJob?.result?.sound?.problems ?? [] : [];
  const running = jobs.some(job => job.status === "queued" || job.status === "running" || job.qa?.status === "running");
  // A film's first plan, while it is written: there is nothing else on the canvas to show for it yet.
  const planning = shots.length ? undefined : jobs.find(job => job.kind === "plan" && (job.status === "queued" || job.status === "running"));
  const planJob = planning ? { status: planning.status, progress: planning.progress, startedAt: Date.parse(planning.createdAt), words: progressLine(planning) ?? "" } : null;
  const target = shots.find(shot => shot.id === reviewShotId) ?? selected;
  const targetIndex = target ? shots.findIndex(shot => shot.id === target.id) : -1;
  const targetJob = target?.id === selected?.id ? shotJob : target ? videoJobFor(jobs, target.id, target.latestGenerationId) : undefined;
  const remainingShots = targetIndex >= 0 ? shots.slice(targetIndex) : [];
  const canResumeTarget = Boolean(target && ((targetIndex === 0 && targetJob && jobNeedsYou(targetJob)) || (targetIndex > 0 && canResumeShot(target, data?.lastAssetId[shots[targetIndex - 1]!.id]) && (!targetJob || jobNeedsYou(targetJob)))));
  // Later shots that continue from this one start on its last frame, so a new take here leaves them out of step.
  /** "Shot 2 has a new clip", "Shots 2 and 5 have new clips". */
  function shotNumbers(ids: readonly string[]): string {
    const n = ids.map(id => shots.findIndex(shot => shot.id === id) + 1);
    return n.length === 1 ? `Shot ${n[0]} has a new clip` : `Shots ${n.slice(0, -1).join(", ")} and ${n.at(-1)} have new clips`;
  }
  /** The shots a clip run makes, as its request names them. */
  function runShots(request: Record<string, unknown>): Shot[] {
    const body = request as { action?: string; shotId?: string; scope?: { kind: string; shotIds?: string[]; shotId?: string } };
    const at = (id?: string) => shots.findIndex(shot => shot.id === id);
    return body.action === "reshoot" ? shots.filter(shot => shot.id === body.shotId)
      : body.scope?.kind === "shots" ? shots.filter(shot => body.scope!.shotIds?.includes(shot.id))
      : body.scope?.kind === "from" ? shots.slice(Math.max(0, at(body.scope.shotId)))
      : body.scope?.kind === "chain" ? [shots[at(body.scope.shotId)], ...dependentShots].filter((shot): shot is Shot => Boolean(shot))
      : shots;
  }
  // The models this film is made on, chosen beside Let it rip. A film from before it kept its own has the same one on every shot.
  const filmModels = data?.project.world.models ?? null;
  const oneOnAll = !filmModels?.clips && shots.length > 0 && shots.every(shot => shot.spec?.model && modelKey(shot.spec.model) === modelKey(shots[0]!.spec?.model)) ? shots[0]!.spec!.model! : null;
  const filmClips = (filmModels?.clips ?? oneOnAll) as ModelRow["value"], filmPictures = (filmModels?.pictures ?? null) as ModelRow["value"];
  const modelRows: [ModelRow, ModelRow] = [
    { role: "videoPreview", label: "Clips", standing: data?.modelRoles?.videoPreview ?? "", value: filmClips },
    { role: "image", label: "Pictures", standing: data?.modelRoles?.image ?? "", value: filmPictures },
  ];
  const ownModels = oneOnAll ? 0 : shots.filter(shot => shot.spec?.model && modelKey(shot.spec.model) !== (modelKey(filmClips) || modelRows[0].standing)).length;
  const dependentShots = (() => { const out: Shot[] = []; for (const shot of shots.slice(targetIndex + 1)) { if (shot.cut !== "continue") break; out.push(shot); } return targetIndex >= 0 ? out : []; })();
  const pickedList = shots.filter(shot => pickedShots.includes(shot.id));
  const pickedBusy = pickedList.some(shot => { const job = videoJobFor(jobs, shot.id, shot.latestGenerationId); return job?.status === "queued" || job?.status === "running"; });
  const draftsStarted = shots.some(shot => Boolean(videoJobFor(jobs, shot.id, shot.latestGenerationId)));
  const videoEstimate = (items: Shot[], kind: "video" | "hd" = "video"): EstimateQuery => clipsQuote(items, shots, { kind, hasAudio: nativeAudio && generateAudio });
  // An idea on its way to being planned stays in the box, so the last plan is never shown for a moment beside its words.
  const showBrief = shots.length === 0 || incomingBrief || posting?.briefChoice === "replace";
  const isPlanning = shots.length === 0 || replan || (incomingBrief && step === "idea");
  // Once every shot has a clip, missing start pictures no longer hold up the next step.
  // With end pictures on, the shots that land on a pose get one once their start pictures exist, before any clip is made.
  const endsDue = (data?.sound?.endPicturesDue ?? []).filter(id => inScope.has(id));
  const shouldPicture = !isPlanning && !skipPictures && (missingPictures.length > 0 || endsDue.length > 0) && !clipsReady;
  // Once every start picture is made, what is left to make is named: "Pictures" beside a board full of pictures read as making them again.
  const picturesLeft = missingPictures.length || !endsDue.length ? "pictures" : endsDue.length === 1 ? "end picture" : "end pictures";
  const effectiveRenderOutput = !skipPictures && renderOutput === "draft" && cutReady && !again ? "hd" : renderOutput;
  // HD makes the clips of the joined cut that are not in HD yet, and joins them with the ones that are.
  const hd = planHd(shots, jobs);
  const hdShots = hd.problem ? shots : shots.filter(shot => hd.make.includes(shot.id));
  const hdKept = hd.problem ? 0 : hd.run.filter(row => row.kept).length;
  const sound = data?.sound ?? null;
  // Captions follow the film's setting, else its format's: the Watch preview and the joined cut agree.
  const captionsOn = sound?.captions ?? planTemplate(format)?.captions ?? false;
  const voiceMode = sound?.talking !== "native";
  const voicesDue = Boolean(sound && voiceMode && sound.voicesMissing > 0);
  // Ambience and effects for silent clips, when the short has them on (Plan options): offered with their price before the join.
  const effectsDue = Boolean(sound?.effects && (sound.effectsMissing ?? 0) > 0);
  // A music bed, when the short has it on and no track is chosen: offered with its price before the join.
  const musicDue = Boolean(sound?.musicDue);
  // One person on screen speaking: only those shots are lip synced, and only on the HD clips.
  const talkingShots = voiceMode ? shots.filter(shot => { const lines = shot.spec?.sound?.dialogue ?? []; const who = new Set(lines.map(row => row.who.trim().toLowerCase())); return lines.length > 0 && who.size === 1 && !/^narrator$/i.test(lines[0]!.who); }) : [];
  const lipSyncRunning = jobs.some(job => job.kind === "edit" && job.payload.planner?.use === "lipsync" && (job.status === "queued" || job.status === "running"));
  // Lip sync comes after the voices and before HD: it runs on each talking shot's current clip, so a draft is checked with
  // its mouths synced, and HD (the last step) syncs its new clips again on its own.
  const lipSyncDue = Boolean(sound && voiceMode && (sound.lipSyncMissing ?? 0) > 0 && clipsReady && !voicesDue && !lipSyncRunning);
  const resyncOnHd = Math.min(sound?.lipSyncSynced ?? 0, hdKept ? talkingShots.filter(shot => hdShots.includes(shot)).length : Infinity);
  // Paid extras are on unless turned off, and are switched where their price is shown, not in Plan options.
  const setExtra = (action: "set-effects" | "set-end-pictures", on: boolean) => { if (!data?.project) return; void sendJson("/api/planner", "POST", { action, projectId: data.project.id, on }).then(got => { if (!got.ok) setError({ message: got.message, hint: got.hint }); else void load(); }); };
  const extrasOff = [
    sound && sound.effects === false && clipsReady && !cutReady ? { id: "effects", action: "set-effects" as const, label: "Ambience and effects are" } : null,
    sound && sound.endPictures === false && shots.length > 0 && !clipsReady ? { id: "end-pictures", action: "set-end-pictures" as const, label: "End pictures are" } : null,
  ].filter((row): row is NonNullable<typeof row> => Boolean(row));
  // A product brought on Home counts as added while it is being saved, so planning does not ask for one it already has.
  const formatBlocked = formatBlocker(planTemplate(format), { product: !!productItem(projectContext.cast) || Boolean(pendingProduct), track: !!sound?.music });
  // What was brought with the brief: the kinds that suit it in Plan options (the chosen one stays listed), and one line on how
  // the plan uses it, said as it really is used.
  const broughtPictures = planPictures.length + (broughtProduct ? 1 : 0);
  const suitedKinds = templatesForMedia(mediaMix({ pictures: broughtPictures, clips: 0 }));
  const chosenKind = planTemplate(format);
  const formatKinds = chosenKind && !suitedKinds.includes(chosenKind) ? [...suitedKinds, chosenKind] : suitedKinds;
  // A kind that starts from a picture moves the brought photo itself: the plan's first shot starts from it, with no picture made.
  const startUses = startPictures(chosenKind?.media ?? BRIEF_MEDIA, planPictures);
  const broughtLine = broughtPictures ? mediaUseLine({ ...BRIEF_MEDIA, pictures: broughtProduct ? "product" : startUses.length ? "start" : "cast" }, { pictures: broughtPictures, clips: 0 }) : null;
  // Shots that start from a brought photo need no picture: Make pictures leaves them out of its count and its price, and says so.
  const broughtAssets = new Set(planPictures.flatMap(row => row.assetId ? [row.assetId] : []));
  const fromPhoto = scopedShots.filter(shot => takesPicture(shot) && shot.startImageAssetId && broughtAssets.has(shot.startImageAssetId));
  const fromPhotoLine = fromPhoto.length ? ` ${fromPhoto.length === 1 ? `Shot ${fromPhoto[0]!.index + 1} starts` : `${fromPhoto.length} shots start`} from your photo, so no picture is made for ${fromPhoto.length === 1 ? "it" : "them"}.` : "";
  // Pictures brought with the brief go into the plan beside the project's own cast and places.
  const planBody = { short, format, genre, ...(templateAspect ? { aspectRatio: templateAspect } : {}),
    ...(planPictures.length ? { references: [...(data?.project.world.defaults?.references ?? []), ...planPictures.map(row => row.use)] } : {}) };
  const planStarts = startUses.length ? { starts: startUses.map(row => row.use) } : {};
  /** One plan of the brief, with the pictures it looks at first: what planning it, updating it and starting again each ask for. */
  const briefQuote: EstimateQuery = { kind: "plan", count: 1, planReview: true, looks: planLooks([...defaultRefs, ...planPictures.map(row => row.use)], projectContext.memory) };
  const planWait = !canPlan ? keyLine("Add a planning key in Settings.") : !short.trim() ? "Describe the short and plan the shots." : null;
  let generation: GenerationReview | null = null;
  if (isPlanning) {
    const alternatives = output === "alternatives";
    generation = {
      title: alternatives ? "Generate 3 alternative plans" : output === "story" ? "Generate a story and shot plan" : "Generate a shot plan",
      detail: `${alternatives ? "Creates three separate AI shot plans, one planning request each. Review and choose a plan before generating media." : output === "story" ? "AI writes a story and shot list. Review them before generating images or video." : "AI turns your brief into shot descriptions. Review them before generating images or video."}${startUses.length && !alternatives ? " Shot 1 starts from your photo as it is, so no picture is made or paid for it." : ""}`,
      body: { ...(replan && !incomingBrief && replannable ? { replanIndices: replannable } : {}), action: alternatives ? "variants" : output === "story" ? "story-help" : "plan", ...planBody,
        ...(alternatives ? {} : planStarts) },
      estimate: alternatives ? { kind: "plan", count: 3 } : briefQuote,
      issue: planWait ?? (alternatives && !format ? "Choose a format for the three alternatives." : formatBlocked),
    };
  } else if (shouldPicture) {
    generation = { title: missingPictures.length ? "Make pictures" : `Make ${endsDue.length} ${picturesLeft}`, detail: `${scopeKind === "all" ? "" : `${draftScopeLine(scopeKind, scopedShots, shots.length).detail} `}${peopleFirst.names.length ? `${andList(peopleFirst.names)} first, then ${peopleFirst.then}.` : missingPictures.length ? (scopeKind === "all" ? "Makes the missing shot pictures before you make clips." : "") : "Each shot that lands on a pose gets the picture it ends on, made from its start picture."}${missingPictures.length ? fromPhotoLine : ""}`, body: { action: "missing-pictures", ...(scopeKind === "all" ? {} : { scope: { kind: "shots", shotIds: scopedShots.map(shot => shot.id) } }) }, estimate: picturesQuote({ count: (missingPictures.length || endsDue.length) + peopleFirst.count, hasReferences: defaultRefs.length > 0 }, filmPictures), issue: !data?.canImage ? keyLine("Add an image key in Settings.") : null };
  } else if (voicesDue && (clipsReady || sound!.canSpeak) && !cutReady && renderOutput === "draft") {
    // Voices come before the clips: a talking shot is then made at its voice's length. Clips already made stay as they are.
    const unvoiced = sound!.voiceDefaults ?? 0;
    generation = { title: `Make ${sound!.voicesMissing} ${sound!.voicesMissing === 1 ? "voice line" : "voice lines"}`, detail: `One voice per line. ${clipsReady ? "The clips stay as they are." : "Each talking shot is then made as long as its voice."}${unvoiced ? ` ${unvoiced} ${unvoiced === 1 ? "line has" : "lines have"} no voice chosen and will use the speech model's default: choose one in Project, Cast.` : ""}`, body: { action: "voices", consent: voiceConsent }, estimate: { kind: "edit", op: "speech", count: sound!.voicesMissing, characters: sound!.voiceCharacters }, issue: !sound!.canSpeak ? keyLine("Add a speech key in Settings.") : null };
  } else if (effectsDue && clipsReady && !cutReady && !again && renderOutput === "draft") {
    const count = sound!.effectsMissing ?? 0;
    generation = { title: `Make ${count} ${count === 1 ? "sound" : "sounds"} for the silent clips`, detail: "Ambience and effects for clips with no sound of their own: one bed for each place, and each shot's own sound line. The clips stay as they are.", body: { action: "effects" }, estimate: soundsQuote(sound!.effectsSeconds ?? Array.from({ length: count }, () => 4)), issue: !sound!.canEffects ? keyLine("Add a sound effects key in Settings.") : null };
  } else if (musicDue && clipsReady && !cutReady && !again && renderOutput === "draft") {
    generation = { title: "Make the music", detail: "One instrumental bed for the whole cut, from the format, the genre and the mood of the shots. It plays low under the voices. The clips stay as they are.", body: { action: "music" }, estimate: musicQuote(sound!.musicSeconds ?? 30), issue: !sound!.canMusic ? keyLine("Add a key for the music model in Settings.") : null };
  } else if (lipSyncDue && !again && renderOutput === "draft") {
    const count = sound!.lipSyncMissing ?? talkingShots.length;
    generation = { title: `Lip sync ${count} talking ${count === 1 ? "shot" : "shots"}`, detail: "Syncs mouths on the current clips, then joins the cut again. Making it HD later syncs the HD clips again.", body: { action: "lip-sync", consent: voiceConsent }, estimate: { kind: "edit", op: "lipsync", count, durationSec: talkingShots.length ? Math.round(talkingShots.reduce((n, shot) => n + shot.durationSec, 0) / talkingShots.length) : 4 }, issue: !sound!.canLipSync ? keyLine("Add a lip sync key in Settings.") : null };
  } else if (clipsReady && !cutReady && !again && renderOutput === "draft") {
    generation = { title: "Join the cut", detail: `${filmNow.changed.length ? `${shotNumbers(filmNow.changed)} since the last cut. ` : ""}Joins the clips in shot order.`, body: { action: "stitch" }, estimate: { kind: "stitch" }, issue: null };
  } else {
    if (effectiveRenderOutput === "draft") generation = { title: `Generate ${scopedShots.length ? `${scopedShots.length} ` : ""}draft ${scopedShots.length === 1 ? "video" : "videos"}`, detail: `${draftScopeLine(scopeKind, scopedShots, shots.length).detail} Each shot makes one clip.`, body: { action: "render", scope: scopeKind === "selected" || scopeKind === "missing" ? { kind: "shots", shotIds: scopedShots.map(shot => shot.id) } : scopeKind === "from" ? { kind: "from", shotId: selected?.id } : { kind: "all" }, confirmRerender: draftsStarted, generateAudio: nativeAudio && generateAudio }, estimate: videoEstimate(scopedShots), issue: !data?.canRender ? keyLine("Add a draft video key in Settings.") : scopedShots.length === 0 ? (scopeKind === "missing" ? "Every shot has a clip." : "Select a shot first.") : null, shots: scopedShots };
    else if (effectiveRenderOutput === "hd") generation = { title: `Generate ${hdShots.length ? `${hdShots.length} ` : ""}HD ${hdShots.length === 1 ? "video" : "videos"}`, detail: `${hdKept ? `Makes only what is not in HD yet, then joins it with the ${hdKept === 1 ? "clip that is" : `${hdKept} clips that are`}.` : "Makes each shot of your cut again in HD, then joins them."}${resyncOnHd ? ` The ${resyncOnHd} lip-synced ${resyncOnHd === 1 ? "shot is" : "shots are"} synced again on ${resyncOnHd === 1 ? "its" : "their"} HD ${resyncOnHd === 1 ? "clip" : "clips"}, at the lip sync price.` : ""}`, body: { action: "hd", generateAudio: nativeAudio && generateAudio }, estimate: videoEstimate(hdShots, "hd"), issue: !data?.canHd ? keyLine("Add an HD video key in Settings.") : hd.problem ? `${hd.problem.message} ${hd.problem.hint}` : !jobs.find(job => job.id === hd.cut.id)?.approved ? "Press “Use this take” in Review first." : null };
    else if (effectiveRenderOutput === "pick") generation = { title: `Generate ${pickedList.length} selected ${pickedList.length === 1 ? "video" : "videos"}`, detail: "Makes a draft video for each shot you ticked. Shots you leave out keep their takes. A continue shot starts from the last frame of the shot before it.", body: { action: "render", scope: { kind: "shots", shotIds: pickedList.map(shot => shot.id) }, generateAudio: nativeAudio && generateAudio }, estimate: videoEstimate(pickedList), issue: !data?.canRender ? keyLine("Add a draft video key in Settings.") : pickedList.length === 0 ? "Tick the shots to generate." : pickedBusy ? "A selected shot is already rendering." : null, shots: pickedList };
    else if (effectiveRenderOutput === "reshoot") generation = { title: `Generate a new take for shot ${targetIndex + 1}`, detail: "Generates one new draft video for this shot using its saved references and current prompt.", body: { action: "reshoot", shotId: target?.id, generateAudio: nativeAudio && generateAudio }, estimate: { kind: "reshoot", jobId: targetJob?.status === "failed" ? targetJob.id : null, references: target?.references, startImageAssetId: target?.startImageAssetId, durationSec: target?.durationSec ?? 4, hasReferences: (target?.references.length ?? 0) > 0, hasAudio: nativeAudio && generateAudio }, issue: !data?.canRender ? keyLine("Add a draft video key in Settings.") : !target?.prompt.trim() || !targetJob || !["succeeded", "failed", "cancelled"].includes(targetJob.status) ? "Choose a finished or failed shot to reshoot." : null };
    else if (effectiveRenderOutput === "from") generation = { title: `Redo from shot ${targetIndex + 1}`, detail: `Makes new drafts for shot ${targetIndex + 1} and the ${remainingShots.length - 1} after it. Earlier shots keep their takes.`, body: { action: "render", scope: { kind: "from", shotId: target?.id }, generateAudio: nativeAudio && generateAudio }, estimate: videoEstimate(remainingShots), issue: !data?.canRender ? keyLine("Add a draft video key in Settings.") : !targetJob || !["succeeded", "failed", "cancelled"].includes(targetJob.status) ? "Choose a finished or failed shot to redo from." : null, shots: remainingShots };
    else if (effectiveRenderOutput === "chain") generation = { title: `Redo shot ${targetIndex + 1} and what continues`, detail: `Makes new drafts for shot ${targetIndex + 1} and the ${dependentShots.length} after it that continue from it. Other shots keep their takes.`, body: { action: "render", scope: { kind: "chain", shotId: target?.id }, generateAudio: nativeAudio && generateAudio }, estimate: videoEstimate([...(target ? [target] : []), ...dependentShots]), issue: !data?.canRender ? keyLine("Add a draft video key in Settings.") : !targetJob || !["succeeded", "failed", "cancelled"].includes(targetJob.status) ? "Choose a finished or failed shot to redo." : null, shots: [...(target ? [target] : []), ...dependentShots] };
    else if (effectiveRenderOutput === "resume") generation = { title: `Generate videos from shot ${targetIndex + 1}`, detail: `Starts again at this shot and goes on to the end, ${remainingShots.length} ${remainingShots.length === 1 ? "shot" : "shots"} in all. Earlier shots keep their takes.`, body: { action: "resume", shotId: target?.id }, estimate: videoEstimate(remainingShots), issue: !data?.canRender ? keyLine("Add a draft video key in Settings.") : !canResumeTarget ? "Choose a stopped shot with the required starting frame." : null, shots: remainingShots };
    else generation = { title: `Generate a new score for shot ${targetIndex + 1}`, detail: "Uses AI to score the existing take again. The video is kept.", body: { action: "score-again" }, jobId: targetJob?.id, estimate: { kind: "qa" }, issue: !data?.canScore ? keyLine("Add a quality scoring key in Settings.") : !targetJob || targetJob.qa?.status !== "unreadable" ? "Choose a take whose score could not be read." : null };
  }
  // A shot with no words cannot be made: the bar names it and opens it.
  const wordless = generation && !generation.issue ? needsWords(generation.shots ?? []) : null;
  if (generation && wordless) generation = { ...generation, issue: wordless.line };
  // With the approval gate on, pictures and drafts wait for the film to be watched and approved in Watch.
  if (generation && data?.film?.gate && !data.film.approved && (generation.body.action === "missing-pictures" || generation.body.action === "render")) generation = { ...generation, issue: generation.issue ?? "Watch the film and approve it first." };
  // A draft run that includes a shot no model can make is stopped here, with the fix, before it can be confirmed.
  let splitting: { issue: string; shotIds: string[]; label: string } | null = null;
  if (generation && ["render", "reshoot", "resume"].includes(String(generation.body.action)) && !["hd", "score"].includes(effectiveRenderOutput)) {
    const ids = generation.estimate.shotIds;
    const stuck = data?.routing?.problems.filter(row => !ids || ids.includes(row.shotId)) ?? [], first = stuck[0];
    if (first && !generation.issue) {
      const long = first.parts ? stuck.filter(row => row.parts) : [];
      // Shots too long for the model the film is on now are parted where they cut, all of them at once.
      const issue = long.length > 1 ? `Shots ${long.slice(0, -1).map(row => row.shot).join(", ")} and ${long.at(-1)!.shot} are longer than their model's clips.` : `Shot ${first.shot} cannot be made: ${first.message} ${first.fix}`;
      if (long.length) splitting = { issue, shotIds: long.map(row => row.shotId), label: long.length > 1 ? `Split ${long.length} shots` : `Split shot ${first.shot}` };
      generation = { ...generation, issue };
    }
  }
  // The shots this run would make clips for with no picture to start from.
  const unpictured = generation?.body.action === "render" ? allMissingPictures.filter(shot => generation!.estimate.shotIds?.includes(shot.id)) : [];
  // Pressed now, a shot with no picture is made from its words and cast, which can be on another model: the price asked for is that one.
  if (generation && ["render", "resume"].includes(String(generation.body.action)) && generation.estimate.kind === "video" && allMissingPictures.some(shot => generation!.estimate.shotIds?.includes(shot.id))) generation = { ...generation, estimate: { ...generation.estimate, asItIs: true } };
  // Another run of a finished film is a choice made in Plan options, never the next thing offered.
  const handOver = Boolean(filmAsset) && renderOutput === "draft" && !skipPictures && !again && !isPlanning && !shouldPicture;
  // Why the button waits, said beside it: a tooltip alone never reaches a phone. It stays while a change is being saved, so the
  // page does not move under an open menu.
  const waitsFor = !isPlanning && !running && !handOver ? generation?.issue ?? null : null;
  const primaryEnabled = Boolean(generation && !generation.issue && !busy && !running && !confirm && !handOver);
  const primaryLabel = (() => {
    if (busy || running) {
      if (step === "idea") return output === "story" ? "Writing…" : "Planning…";
      return "Working…";
    }
    return "Let it rip";
  })();
  const hasSets = (data?.projects ?? []).some(
    (project) => project.world.variantOf === (data?.project.world.variantOf ?? data?.project.id),
  );
  function reviewGeneration(output: RenderOutput, shotId?: string) {
    setReviewCut(output === "hd");
    setRenderOutput(output);
    setReviewShotId(shotId ?? selected?.id ?? null);
    if (shotId) setSelectedId(shotId);
    setSkipPictures(true);
    frame.show("review");
    setScopeAsk(true);
  }

  const scopeText = isPlanning ? `Plan from your ${pasted.kind === "script" ? "script" : "brief"}${shots.length ? " · replaces the shot list" : ""}` : renderOutput === "draft" && (generation?.body.action === "render" || generation?.body.action === "missing-pictures") ? draftScopeLine(scopeKind, scopedShots, shots.length).scope : effectiveRenderOutput === "hd" && hdKept ? `Scope: ${shots.length - hdKept} of ${shots.length} shots, not in HD yet` : renderOutput === "draft" || renderOutput === "hd" ? `Scope: whole sequence · ${shots.length} ${shots.length === 1 ? "shot" : "shots"}` : renderOutput === "pick" ? `Scope: ${pickedList.length} of ${shots.length} ${shots.length === 1 ? "shot" : "shots"} selected` : renderOutput === "chain" ? `Scope: shot ${targetIndex + 1} and the ${dependentShots.length} that continue` : (renderOutput === "resume" || renderOutput === "from") ? `Scope: shot ${targetIndex + 1} onward · ${remainingShots.length} ${remainingShots.length === 1 ? "shot" : "shots"}` : `Scope: shot ${targetIndex + 1} only`;
  const readyDrafts = shots.filter(shot => videoJobFor(data?.jobs ?? [], shot.id, shot.latestGenerationId)?.status === "succeeded").length;
  const outputWord: Record<string, string> = { draft: "Draft clips", hd: "HD clips", pick: "Selected shots", reshoot: "New take", from: "Redo from here", chain: "Redo and what continues", resume: "Resume", score: "New score" };
  const moreOptions: Array<{ value: RenderOutput; label: string }> = [
    { value: "draft", label: "Draft clips" }, { value: "hd", label: "HD clips" }, { value: "pick", label: "Selected shots" },
    ...(targetJob ? [{ value: "reshoot" as RenderOutput, label: "New take for the selected shot" }, { value: "from" as RenderOutput, label: "Redo from the selected shot" }] : []),
    ...(canResumeTarget ? [{ value: "resume" as RenderOutput, label: "Resume from the selected shot" }] : []),
    ...(targetJob?.qa?.status === "unreadable" ? [{ value: "score" as RenderOutput, label: "New score for the selected take" }] : []),
  ];

  async function onPrimary() {
    if (!primaryEnabled || !generation || lock.current) return;
    if (generation.jobId) {
      setError(null);
      lock.current = true;
      setBusy(true);
      try {
        const response = await fetch(`/api/jobs/${encodeURIComponent(generation.jobId)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(generation.body) });
        if (!response.ok) setError({ message: "The score could not be started.", hint: "Check the job list before trying again." });
        await load();
      } catch { setError({ message: "The score could not be started.", hint: "Check the job list before trying again." }); }
      finally { lock.current = false; setBusy(false); }
    } else {
      // Shots on Model drafts it get their layout first, in this same action, then render with it.
      if (generation.body.action === "render" || generation.body.action === "reshoot") {
        const scope = runShots(generation.body);
        if (scope.some(needsLayout)) {
          lock.current = true; setBusy(true); setError(null);
          const done = await draftMissingLayouts(scope, data?.project.aspectRatio ?? "16:9", async (shotId, spec) => {
            setData(cur => cur ? { ...cur, shots: cur.shots.map(row => row.id === shotId ? { ...row, spec } as typeof row : row) } : cur);
            lock.current = false;
            const saved = await post({ action: "patch-shot", shotId, patch: { spec } });
            lock.current = true;
            return saved;
          }, (n, total) => setBlockingLine(`Blocking the shot${total > 1 ? `s · ${n + 1} of ${total}` : ""}…`));
          setBlockingLine(null); lock.current = false; setBusy(false);
          if (!done.ok) { setError({ message: done.message, hint: "Nothing was rendered." }); return; }
        }
      }
      joining.current = generation.body.action === "stitch"; const started = await post({ ...generation.body, joinAfter: false, projectId: data?.project.id }); if (started) { setReplan(false); setRenderOutput("draft"); } else joining.current = false; }
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector?.("dialog[open]") || (e.target as HTMLElement | null)?.closest?.("[data-media-actions]")) return;
      if (confirm || scopeAsk || planOptionsOpen || shotMenuAt || recipesOpen || stopAsk || pictureAsk || hardCutAsk || joinAsk || editScriptOpen || reviewScriptOpen) return;
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        if (!e.repeat && primaryEnabled) askRun();
      }
      if (isPlainKey(e, "j")) {
        const target = e.target as HTMLElement | null;
        if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
        const idx = shots.findIndex((row) => row.id === selectedId);
        const next = shots[idx + 1] ?? shots[0];
        if (next) { setSelectedId(next.id); pickShots([]); }
      }
      if (isPlainKey(e, "r")) {
        const target = e.target as HTMLElement | null;
        if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
        const shot = shots.find((row) => row.id === selectedId) ?? shots[0];
        const job = shot ? videoJobFor(jobs, shot.id, shot.latestGenerationId) : undefined;
        if (!busy && !running && data?.canRender && shot?.prompt.trim() && (job?.status === "succeeded" || job?.status === "failed")) {
          e.preventDefault();
          reviewGeneration("reshoot", shot.id);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });


  const view = viewOfStep(step);
  const pictureFor = (shot: Shot) => shot.startImageAssetId ?? shot.previewAssetId ?? (videoJobFor(jobs, shot.id, shot.latestGenerationId)?.status === "succeeded" ? videoJobFor(jobs, shot.id, shot.latestGenerationId)?.result?.assetId : undefined);
  /** The frame a shot opens on, whichever shot it comes from: a shot that carries on opens where the one before ends. */
  const opensOn = (shot: Shot) => { const own = pictureFor(shot); if (own) return own; const first = firstFrameOf(shot, shots, data?.lastAssetId ?? {}); return "assetId" in first ? first.assetId : undefined; };
  /** Shown at once; a join that could not be saved goes back to what it was. */
  async function saveJoin(shot: Shot, cut: Shot["cut"]) {
    const show = (as: Shot["cut"]) => setData(current => current ? { ...current, shots: current.shots.map(row => row.id === shot.id ? { ...row, cut: as, ...(row.spec ? { spec: { ...row.spec, join: as === "continue" ? { kept: true as const } : undefined } } : {}) } : row) } : current);
    show(cut);
    const saved = await post({ action: "patch-shot", shotId: shot.id, patch: { cut } });
    if (!saved) show(shot.cut);
    return saved;
  }
  /** The shots whose clips open on a frame that changing this join takes away: this one, and those that carry on from it. */
  const joinReaches = (shot: Shot) => { const out = [shot]; for (const row of shots.slice(shot.index + 1)) { if (row.cut !== "continue") break; out.push(row); } return out.filter(row => row.latestGenerationId); };
  function askEndPicture(shotId: string) { setPictureAsk({ title: "Make an end picture", detail: "Made from the frame the shot opens on: the same people, place and light, at how the shot ends. A model that takes a last frame ends on it.", body: { action: "end-picture", shotId }, count: 1, hasReferences: true }); }
  /** Changes how a shot starts. It runs at once with Undo, unless a clip would no longer match or a start picture would go. */
  function changeJoin(shot: Shot, cut: Shot["cut"]) {
    if (shot.cut === cut) return;
    if (joinReaches(shot).length || (cut === "continue" && shot.startImageAssetId)) { setJoinAsk({ shot, cut }); return; }
    void saveJoin(shot, cut).then(ok => { if (ok) offerUndo(cut === "hard" ? `Shot ${shot.index + 1} now starts on a cut.` : `Shot ${shot.index + 1} now carries on from shot ${shot.index}.`, () => saveJoin(shot, shot.cut)); });
  }
  function patchShot(patch: Record<string, unknown>) {
    if (!selected || !data) return;
    edits.enqueue(`${data.project.id}/${selected.id}`, patch);
    setData(current => current ? { ...current, shots: current.shots.map(shot => shot.id === selected.id ? { ...shot, ...patch } : shot) } : current);
    void edits.flush();
  }
  /** How somebody looks in one shot. The shots that go straight on from it follow at once, as they do where it is saved. */
  function saveLooks(shotId: string, member: { id: string; name: string }, patch: LooksPatch) {
    const project = data?.project.id, now = shotsNow.current, shot = now.find(row => row.id === shotId);
    if (!project || !shot) return;
    // Somebody known in it by their picture alone has no line of their own yet.
    const listed = shot.spec?.subjects?.some(subject => subject.castId === member.id) ? now : now.map(row => row.id === shotId ? { ...row, spec: { ...row.spec!, subjects: [...(row.spec?.subjects ?? []), { castId: member.id, label: member.name, action: "" }] } } : row);
    const next = withLooks(listed, shotId, member.id, patch);
    if (!next) return;
    shotsNow.current = next.shots;
    setData(current => current ? { ...current, shots: next.shots } : current);
    edits.enqueue(`${project}/${shotId}`, { spec: next.shots.find(row => row.id === shotId)!.spec });
    void edits.flush();
  }
  /** Saves the film's models; with `everyShot` the shots' own go too, so the whole film is on them. */
  async function saveFilmModels(models: FilmModels | null, everyShot = false) {
    if (!data?.project) return false;
    setData(current => current ? { ...current, project: { ...current.project, world: { ...current.project.world, models: models ?? undefined } }, ...(everyShot ? { shots: current.shots.map(shot => ({ ...shot, spec: onModel(shot.spec, null) }) as typeof shot) } : {}) } : current);
    // Words and lengths still being saved go first, or their shots would come back with the model they had.
    await edits.flush(true);
    const got = await sendJson("/api/planner", "POST", { action: "set-film-models", projectId: data.project.id, models, ...(everyShot ? { everyShot } : {}) });
    if (!got.ok) setError({ message: got.message, hint: got.hint });
    // Read again once saved: every shot then says which model it really goes to, and the price follows.
    await load();
    return got.ok;
  }
  function chooseModels(picks: ModelPicks, tier: FilmModels["tier"] | null) {
    const clips = "videoPreview" in picks ? picks.videoPreview : filmClips, pictures = "image" in picks ? picks.image : filmPictures;
    const next: FilmModels = { ...(tier ? { tier } : {}), ...(clips ? { clips } : {}), ...(pictures ? { pictures } : {}) };
    void saveFilmModels(clips || pictures ? next : null, Boolean(oneOnAll));
  }
  /** Puts the whole film on the model this shot is made on. Undo gives the film and each shot their own again. */
  function useModelForAll() {
    if (!selected || !data?.project) return;
    const pick = selected.spec?.model ?? null, projectId = data.project.id, was = filmModels;
    const before = shots.map(shot => ({ id: shot.id, model: shot.spec?.model ?? null }));
    const { clips: _was, ...rest } = filmModels ?? {};
    const next: FilmModels = pick ? { ...rest, clips: pick as FilmModels["clips"] } : { ...(filmModels ?? {}) };
    void saveFilmModels(Object.keys(next).length ? next : null, true);
    offerUndo(pick ? `Every shot is on ${shortModelName(pick.id)}.` : "Every shot is on the film's model.", () => void saveFilmModels(was).then(() => {
      for (const row of before) if (row.model) { const shot = shots.find(item => item.id === row.id); if (shot) edits.enqueue(`${projectId}/${row.id}`, { spec: onModel(shot.spec, row.model) }); }
      return edits.flush(true).then(() => load());
    }));
  }
  function askPictures() {
    const first = picturedFirst(allMissingPictures);
    setPictureAsk({ title: "Make missing pictures", detail: `${first.names.length ? `${andList(first.names)} first, then ` : "Makes "}one picture for each hard cut that has none. Continue shots keep the last-frame chain.`, body: { action: "missing-pictures" }, count: allMissingPictures.length + first.count, hasReferences: defaultRefs.length > 0 });
  }
  // The film's length and what it costs to finish, said at the top of the plan before anything is made. A plan
  // longer than its format's short length says so, with what to do.
  const held = shots.length && pasted.kind === "brief" ? filmLength(format, short) : null;
  const tooLong = held ? lengthProblem(shots, held) : null;
  const filmTotal = played.reduce((sum, shot) => sum + shot.durationSec, 0);
  const filmClock = (sec: number) => { const whole = Math.round(sec); return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`; };
  // How many shots a film takes is its own pace. Only a number the brief itself asks for can be passed.
  const filmOver = held ? { many: held.counted === true && shots.length > held.shots[1], long: filmTotal > held.seconds[1] } : null;
  const filmRange = held ? { shots: held.shots[0] === held.shots[1] ? `${held.shots[0]}` : `${held.shots[0]}–${held.shots[1]}`, seconds: `${filmClock(held.seconds[0])}–${filmClock(held.seconds[1])}` } : null;
  const filmLine = shots.length && !isPlanning ? <section className="film-brief" data-film-line="" role="status" aria-label="Film summary">
    <dl className="film-brief-stats">
      <div className="film-stat" data-over={filmOver?.many ? "" : undefined}><dt>Shots</dt><dd>{shots.length}</dd>{filmRange ? <small>{filmOver?.many ? "over " : held?.counted ? "of " : "usually "}{filmRange.shots}</small> : null}</div>
      <div className="film-stat" data-over={filmOver?.long ? "" : undefined}><dt>Length</dt><dd>{filmClock(filmTotal)}</dd>{filmRange ? <small>{filmOver?.long ? "over " : "of "}{filmRange.seconds}</small> : null}</div>
      {clipsReady ? null : <div className="film-stat"><dt>Drafts</dt><dd><PlannerPrice query={videoEstimate(shots)} compact /></dd></div>}
      {filmNow.finished || (stitchDone && renderOutput === "hd") ? null : <div className="film-stat"><dt>Then HD</dt><dd><PlannerPrice query={videoEstimate(hdShots, "hd")} compact /></dd></div>}
      {data?.spent && data.spent.microUsd > 0 ? <div className="film-stat" data-film-spent=""><dt>Spent so far</dt><dd>{formatPrice(data.spent.microUsd)}</dd><small>{data.spent.estimated ? "estimated" : ""}</small></div> : null}
      {allMissingPictures.length ? <div className="film-stat"><dt>Pictures</dt><dd>{allMissingPictures.length} to make</dd><small><PlannerPrice query={picturesQuote({ count: allMissingPictures.length, hasReferences: defaultRefs.length > 0 }, filmPictures)} compact /> first</small></div> : null}
    </dl>
    {tooLong ? <div className="film-brief-note" data-film-long="" role="alert" title={tooLong}>
      <strong>{held?.from === "brief" ? "Longer than the brief asks" : "Longer than this format runs"}</strong>
      <span>{filmOver?.long && !filmOver.many ? "Shorten the spoken lines, since each line sets its shot's length. Or say a length in the brief, or plan again." : "Say a length in the brief, or plan again with fewer shots."}</span>
    </div> : null}
  </section> : null;
  const briefState = changedNow.length ? "Changed since this plan" : short.trim() ? "Edit or start again" : "Write a brief";
  const briefBar = shots.length && !incomingBrief ? <button type="button" className="plan-brief-bar" aria-haspopup="dialog" onClick={() => setEditScriptOpen(true)}><b>Brief</b><span>{short.replace(/\s+/g, " ").trim() || "No brief yet"}</span><em>{briefState}</em></button> : null;
  const paidExtra = generation?.body.action === "effects" ? { id: "effects", action: "set-effects" as const, label: "ambience and effects", detail: "For clips with no sound of their own." }
    : generation?.body.action === "missing-pictures" && !missingPictures.length && endsDue.length ? { id: "end-pictures", action: "set-end-pictures" as const, label: "end pictures", detail: "A shot that ends on a pose gets a picture to land on." } : null;
  // The button names the step it runs, which is the one shown with its price.
  const primaryTask = isPlanning ? "Plan the shots" : generation?.body.action === "missing-pictures" ? `Make ${picturesLeft}` : STEP_WORD[String(generation?.body.action)] ?? (effectiveRenderOutput === "hd" && renderOutput === "draft" ? "Make it HD" : outputWord[renderOutput] ?? "Draft clips");
  const docPieces = pieces.length ? pieces : shots.map((shot, index) => ({ index, text: shot.prompt, label: `Scene ${index + 1}` }));
  const scriptRows = rowsOfScript(docPieces, shots.map(shot => shot.id), pieces.length ? savedScript?.madeFrom : undefined);
  const scriptLines = scriptRows.reduce((sum, row) => sum + Math.max(1, row.shots.length), 0);
  const reviewJob = reviewCut && view === "watch" ? stitchJob : linked ?? shotJob;
  const behind = selected && !reviewCut ? failedBehind(jobs, selected) : undefined;
  const failedTake = reviewJob?.kind === "video" && reviewJob.status === "failed" ? reviewJob : behind;
  const refusedTake = selected && isRefused(failedTake) ? failedTake : undefined;
  const takeModel = (job: JobRow) => (job.payload.model ? shortModelName(job.payload.model) : "This model");
  const changeWords = (id: string) => { setSelectedId(id); setOpenSection("prompt"); frame.update({ inspector: true, tab: "settings" }); };
  // Shots with no clip whose newest take was turned down, where one model did it.
  const turnedDown = running ? [] : shots.filter(shot => !shot.latestGenerationId && isRefused(videoJobFor(jobs, shot.id)));
  const turnedDownBy = [...new Set(turnedDown.map(shot => takeModel(videoJobFor(jobs, shot.id)!)))];
  const reviewAsset = reviewJob?.result?.assetId ?? reviewJob?.result?.assetIds?.[0] ?? (reviewCut ? stitchAsset : stageAsset);
  useEffect(() => {
    // A cut waits to be looked at and approved; the finished film has nothing left to decide.
    if (stitchJob?.status === "succeeded" && (joining.current || (view === "watch" && !stitchJob.approved && !filmNow.finished))) { joining.current = false; goStep("render"); setReviewCut(true); frame.update({ inspector: true, tab: "review" }); }
  }, [stitchJob?.id, stitchJob?.status]);
  /** Opens the run's dialog. Cancel leaves the dock as it was, so what it shows now is kept to be put back. */
  function askRun() { if (visitor) { askSignIn(); return; } scopeRevert.current = { renderOutput, skipPictures, scope: scopeChoice }; setScopeAsk(true); }
  /** Cancel puts back what the run made and which shots it was for: a switch to HD made to show the confirm, or a choice tried. */
  function cancelScope() {
    const revert = scopeRevert.current;
    scopeRevert.current = null;
    if (revert) { setRenderOutput(revert.renderOutput); setSkipPictures(revert.skipPictures); setScopeKind(revert.scope); }
    setScopeAsk(false);
  }
  /** Format and genre are kept on the project as soon as they change, so leaving the page keeps them. */
  function savePlanOptions(next: { format: string | null; genre: string | null }) {
    if (!data?.project) return;
    void sendJson("/api/planner", "POST", { action: "set-plan-options", projectId: data.project.id, ...next }).then(got => { if (!got.ok) setError({ message: got.message, hint: got.hint }); });
  }
  /** A change that needs a new plan is flagged on the dock, where it can be undone. */
  function markReplan() {
    if (!shots.length || replan) return;
    setReplanFrom({ output, genre });
    setReplan(true);
  }
  function undoReplan() {
    if (replanFrom) { setPlanOutput(replanFrom.output); setGenre(replanFrom.genre); savePlanOptions({ format, genre: replanFrom.genre }); }
    setReplan(false);
    setReplanFrom(null);
  }
  /** Plan tools: grouped by what they act on, with Open in Editor, Download, Stop and Delete plan last. */
  function planToolGroups(): MenuGroup[] {
    if (!data?.project) return [];
    const project = data.project;
    // An empty plan shows only what works now, and says once that the rest comes with shots.
    const planned = shots.length > 0;
    return [
      { label: "Plan", items: [
        { label: "Plan options", onSelect: () => setPlanOptionsOpen(true) },
        planned ? { label: "Variants", onSelect: () => { markReplan(); setPlanOutput("alternatives"); setPlanOptionsOpen(true); } } : null,
        planned ? { label: "Duplicate plan", hint: "Opens the copy as a new project.", onSelect: () => void copyProject(project.id) } : null,
      ] },
      planned ? { label: "Shots", items: [
        { label: "Apply project cast and look to all", disabled: busy ? "Wait for the current change." : null, onSelect: applyCastAndLook },
        { label: "Make the missing pictures", disabled: !allMissingPictures.length ? "Every shot has a picture." : busy || running ? "Wait for the current work." : null, onSelect: askPictures },
        clipShots.length > 1 ? { label: "Join clips", onSelect: () => { setJoinPicked(clipShots.map(shot => shot.id)); setJoinMode(true); } } : null,
      ] } : { items: [], note: "Shot tools, Show cast and Open in Editor appear once the plan has shots." },
      { label: "View", items: [
        planned ? { label: "Show cast", checked: showCast, onSelect: () => setShowCast(value => !value) } : null,
        hasSets ? { label: "Alternatives", onSelect: () => goPanel("sets") } : null,
        story ? { label: "Generated story", onSelect: () => goPanel("story") } : null,
      ] },
      { label: "Recipes", items: [{ label: "Save or load a recipe", onSelect: () => setRecipesOpen(true) }] },
      { items: [
        planned ? { label: "Open in Editor", href: `/editor?project=${encodeURIComponent(project.id)}${selected ? `&shot=${encodeURIComponent(selected.id)}` : ""}` } : null,
        stitchAsset ? { label: "Download the cut", href: `/api/media/${stitchAsset}?download=1` } : null,
        running ? { label: "Stop", disabled: stopping ? "Stopping…" : null, onSelect: () => setStopAsk(true) } : null,
        planned || project.world.logline ? { label: "Delete plan", tone: "danger", disabled: busy || running ? "Wait for the current work." : null, onSelect: () => setDeleteAsk(true) } : null,
      ] },
    ];
  }
  /** A shot card's ⋯: arrange it, improve it, or remove it with a second press. */
  function shotMenuGroups(shotId: string): MenuGroup[] {
    const shot = shots.find(row => row.id === shotId);
    if (!shot || !data?.project) return [];
    const project = data.project;
    const clip = videoJobFor(jobs, shot.id, shot.latestGenerationId);
    const wait = busy || running ? "Wait for the current work." : null;
    return [
      { label: "Shot", items: [
        { label: "Add a shot after", disabled: busy ? "Wait for the current change." : null, onSelect: () => { pendingSelect.current = new Set(shots.map(row => row.id)); void post({ action: "add-shot", atIndex: shot.index + 1 }); } },
        { label: "Duplicate", disabled: busy ? "Wait for the current change." : null, onSelect: () => { pendingSelect.current = new Set(shots.map(row => row.id)); void post({ action: "duplicate-shot", shotId: shot.id }); } },
        { label: "Move earlier", disabled: shot.index === 0 ? "This is the first shot." : null, onSelect: () => void post({ action: "move-shot", shotId: shot.id, toIndex: shot.index - 1 }) },
        { label: "Move later", disabled: shot.index >= shots.length - 1 ? "This is the last shot." : null, onSelect: () => void post({ action: "move-shot", shotId: shot.id, toIndex: shot.index + 1 }) },
      ] },
      { label: "Improve", items: [
        { label: "Another angle", onSelect: () => { setOpenSection("picture"); frame.update({ inspector: true, tab: "settings" }); } },
        { label: "Improve prompt", disabled: wait, onSelect: () => { setOpenSection("prompt"); frame.update({ inspector: true, tab: "settings" }); } },
        { label: "Improve picture", disabled: !shot.startImageAssetId ? "Make a picture first." : wait ?? (!data.canImage ? keyLine("Add a picture key in Settings.") : null), onSelect: () => { if (shot.startImageAssetId) setImproveTarget({ media: "image", assetId: shot.startImageAssetId, shotId: shot.id, aspectRatio: project.aspectRatio, name: `Shot ${shot.index + 1} picture`, ...(shot.latestGenerationId ? { clipMade: true } : {}) }); } },
        { label: "Improve clip", disabled: clip?.status !== "succeeded" || !clip.result?.assetId ? "Make a clip first." : wait, onSelect: () => { if (clip?.result?.assetId) setImproveTarget({ media: "video", assetId: clip.result.assetId, jobId: clip.id, aspectRatio: project.aspectRatio, durationSec: shot.durationSec, name: `Shot ${shot.index + 1}` }); } },
        { label: "Try 2 models", disabled: wait ?? (!data.canImage ? keyLine("Add a picture key in Settings.") : null), onSelect: () => setPictureAsk({ title: "Try 2 models", detail: "Makes two picture takes, one with each model. Choose the picture you want to use.", body: { action: "make-picture-models", shotId: shot.id }, count: 2, hasReferences: shot.references.length > 0 }) },
      ] },
      { items: [
        { label: `Remove shot ${shot.index + 1}`, tone: "danger", confirm: `Press again to remove shot ${shot.index + 1}`, disabled: busy ? "Wait for the current change." : null, onSelect: () => void post({ action: "remove-shot", shotId: shot.id }).then(() => setSelectedId(null)) },
      ] },
    ];
  }
  /** The product the short sells, as Plan options' Product sets it: a cast item with its own photo, kept as pictured. */
  function setProduct(use: ReferenceUse | null) {
    const rest = projectContext.cast.filter(item => item.kind !== "product");
    void projectContext.save({ cast: use ? [...rest, { id: `cast_product_${use.source.id}`, name: "The product", kind: "product", sourceId: use.source.id, references: [{ ...use, role: "object", strength: 1, character: "The product" }], sheetAssetId: use.source.type === "asset" ? use.source.id : null, viewAssetIds: [], description: "", pin: "named", identityAssets: [] }] : rest }).then(() => load());
  }
  /** Runs at once; Undo writes each shot's own cast and look back. */
  function applyCastAndLook() {
    const before = shots.map(shot => ({ id: shot.id, references: shot.references, stylePresetId: shot.stylePresetId ?? null }));
    void post({ action: "set-defaults", defaults: { references: defaultRefs, stylePresetId: projectContext.look?.stylePackId ?? null, apply: true } }).then(ok => {
      if (!ok) return;
      offerUndo(`Cast and look applied to ${before.length} ${before.length === 1 ? "shot" : "shots"}.`, () => { for (const row of before) void post({ action: "patch-shot", shotId: row.id, patch: { references: row.references, stylePresetId: row.stylePresetId } }); });
    });
  }
  const finishedShots = shots.filter(shot => shot.latestGenerationId).length;
  // Only what was chosen: a format, the shape, a genre. Defaults stay out so the header keeps room for the views.
  const madeOn = modelsLine(modelRows, filmModels?.tier ?? null);
  /** Back from an idea to the film as it is. */
  function returnToScript() {
    if (!data) return;
    const { logline, format: kind, genre: own } = data.project.world;
    if (idea) { leaveIdea(data.project.id, idea.id); setFormat(kind); setGenre(own ?? null); setError(null); }
    setIncomingBrief(false); setTemplateAspect(null); setShort(logline);
  }
  const planSummary = [format ? adFormat(format)?.label ?? planTemplate(format)?.label : null, ideaAspect, genre ? GENRES.find(row => row.id === genre)?.label : null].filter(Boolean).join(" · ");
  return <Workspace className="planner-kit">
    <CanvasHeader title="Planner" actions={<>
      {visitor ? null : <SaveStatus queue={edits} onReload={load} />}
      {view !== "watch" ? <div ref={planChip} data-plan-options=""><SummaryChip summary={planSummary} label="Plan options" onOpen={() => setPlanOptionsOpen(true)} /></div> : null}
    </>} more={data?.project ? <Menu label="Plan tools" groups={planToolGroups()} trigger={props => <button {...props} type="button" className="kit-icon" aria-label="Plan tools" title="Plan tools">⋯</button>} /> : null}>
      <StepRail step={step} onStep={goStep} />
    </CanvasHeader>
    <Canvas className={view === "watch" ? "plan-watch-canvas" : view === "script" ? "plan-script-canvas" : "plan-board-canvas"}>
      {!data ? <EmptyState>Loading your project…</EmptyState> : view === "script" ? showBrief ? <div className="plan-brief">
        <label className="label" htmlFor="short">Brief or script</label><textarea id="short" value={short} data-starter={untouchedStarter ? "" : undefined} onFocus={event => { if (untouchedStarter) event.currentTarget.select(); }} onChange={event => { setShort(event.target.value); if (starter !== null && event.target.value !== starter) setStarter(null); }} placeholder="Describe the short you want to make." className="field-area" />
        {broughtLine ? <div className="flex flex-wrap items-center gap-2" data-plan-media="">
          {planPictures.length ? <ul className="home-refs" aria-label="Pictures for this plan">{planPictures.map(row => <li key={`${row.use.source.type}:${row.use.source.id}`} className="home-ref">
            {row.thumb ? <img src={row.thumb} alt="" width={32} height={32} /> : <span className="home-ref-blank" aria-hidden="true" />}<span className="truncate text-xs">{row.name}</span>
          </li>)}</ul> : null}
          <p className="text-sm text-muted">{broughtLine}</p>
          {planPictures.length ? <button type="button" className="btn-quiet min-h-11" disabled={busy} onClick={() => setPlanPictures([])}>{planPictures.length === 1 ? "Leave it out" : "Leave them out"}</button> : null}
        </div> : null}
        <JobWait job={planJob} />
        {replanning ? null : !shots.length ? <button type="button" className="btn-quiet" onClick={() => { setIncomingBrief(false); setTemplateAspect(null); goStep("shots"); }}>Skip, add shots myself</button> : <button type="button" className="btn-quiet" onClick={returnToScript}>Return to project script</button>}
      </div> : <div className="plan-script-stack">
        {briefBar}
        {filmLine}
        {scriptLine ? <p className="font-mono text-muted">{scriptLine}</p> : null}
        {changedNow.length ? <p className="plan-scene-change" data-script-changed="">Scene {changedNow[0]! + 1} changed · <button className="text-link" type="button" onClick={() => setReviewScriptOpen(true)}>Review →</button></p> : null}
        <div className="plan-script-columns" data-split={scriptRows.some(row => row.shots.length > 1) || undefined} style={{ gridTemplateRows: `repeat(${Math.max(scriptLines, 1)}, auto)` }}>
        <article className="plan-script-document" aria-label="Script document" data-script-outline="">
          <ol>{scriptRows.map((row, n) => row.piece ? <li key={row.piece.index} data-many={row.shots.length > 1 || undefined} style={row.shots.length > 1 ? { gridRow: `span ${row.shots.length}` } : undefined} data-selected={row.shots.length > 1 ? row.shots.every(at => isPicked(shots[at])) : row.shots.some(at => (multi.length < 2 && highlightPiece === at) || isPicked(shots[at]))} data-part={row.shots.length > 1 && row.shots.some(at => isPicked(shots[at])) || undefined}>
          <button type="button" aria-label={`${row.piece.label}: ${row.piece.text.replace(/\s+/g, " ").trim()}`} onClick={() => { const own = row.shots.flatMap(at => shots[at] ? [shots[at]!.id] : []); if (own[0]) openShot(own[0], own); }}>
            <span className="plan-scene-body"><span className="plan-scene-line"><span className="label">{row.piece.label}<span className="sr-only">:</span></span><span className="font-mono">{boardLength(played.slice(0, row.shots[0] ?? n))}–{boardLength(played.slice(0, (row.shots.at(-1) ?? n) + 1))}</span></span>
            <span className="plan-script-words">{row.piece.text.split("\n").map((line, i) => <span key={i}>{/^[^:]{1,30}:.*[“"']/.test(line) ? <em>{line}</em> : line}</span>)}</span></span>
          </button>
        </li> : <li key={`scene-empty-${n}`} style={row.shots.length > 1 ? { gridRow: `span ${row.shots.length}` } : undefined} />)}</ol></article>
        <div className="plan-linked-shots">
          <ol aria-label="Linked shots">{scriptRows.flatMap((row, n) => row.shots.length ? row.shots : [-1 - n]).map(at => { const shot = shots[at]; return shot ? <li key={shot.id} data-selected={isPicked(shot)}><button type="button" aria-label={`Shot ${at + 1}: ${shot.prompt.trim() || "no words yet"}, ${boardLength([shot])}${pictureFor(shot) ? "" : ", no picture"}`} onClick={event => { if (event.shiftKey || event.metaKey || event.ctrlKey) { togglePick(shot.id); frame.update({ inspector: true, tab: "settings" }); } else openShot(shot.id); }}>
            <span className="plan-linked-picture">{pictureFor(shot) ? <img src={`/api/media/${pictureFor(shot)}?poster=1`} alt={`Picture for shot ${at + 1}`} /> : null}</span><span className="plan-linked-text"><b className="font-mono">{String(at + 1).padStart(2, "0")}</b><span>{shotWords(shot)}</span></span><span className="font-mono">{boardLength([shot])}</span>
          </button></li> : <li key={`shot-empty-${at}`} />; })}</ol>
        </div>
      </div>
      </div> : view === "board" ? shots.length ? <><div className="plan-board-head">{briefBar}{turnedDownBy.length === 1 ? <ShotsRefused shots={turnedDown.map(shot => shot.index + 1)} model={turnedDownBy[0]!} disabled={busy} onWords={() => changeWords(turnedDown[0]!.id)} onRetry={() => { pickShots(turnedDown.map(shot => shot.id)); setRenderOutput("draft"); setSkipPictures(true); setScopeAsk(true); }} onModel={() => setModelsOpen(true)} /> : null}<div>{filmLine}<FramesSwitch value={boardFrames} onChange={setBoardFrames} /></div></div><ShotBoard shots={shots} scenes={pasted.kind === "script" ? boardScenes(scriptRows) : null} frames={boardFrames} selectedId={selected?.id ?? null} multi={multi} thumbFor={opensOn} endFor={shot => ({ assetId: data.lastAssetId?.[shot.id] ?? shot.endImageAssetId, due: data.sound?.endPicturesDue?.includes(shot.id) })} onJoin={changeJoin} onMakeEnd={id => { setSelectedId(id); askEndPicture(id); }} aspect={data.project.aspectRatio} showCast={showCast} castFor={shot => (shot.spec?.subjects ?? []).map(subject => projectContext.cast.find(item => item.id === subject.castId)?.name ?? subject.label).join(", ")}
        statusFor={shot => { const take = videoJobFor(jobs, shot.id, shot.latestGenerationId); return { word: (take?.qa && ["fail", "held", "capped"].includes(take.qa.status)) || (take?.status === "succeeded" && failedBehind(jobs, shot)) ? "Needs you" : take?.status === "queued" ? "Queued" : take?.status === "running" ? "Working" : take?.status === "failed" ? "Failed" : take?.status === "succeeded" || pictureFor(shot) ? "Ready" : "", kind: "ready" }; }} disabled={busy}
        onToggle={id => { togglePick(id); frame.update({ inspector: true, tab: "settings" }); }}
        onSelect={id => openShot(id)} onMenu={(id, anchor) => { setSelectedId(id); setShotMenuAt({ id, anchor }); }} onMake={id => { setSelectedId(id); setPictureAsk({ title: "Make picture", detail: "Makes one picture from this shot's prompt and cast.", body: { action: "make-picture", shotId: id }, count: 1, hasReferences: defaultRefs.length > 0 }); }}
        onMove={(shot, toIndex) => void post({ action: "move-shot", shotId: shot.id, toIndex })} onAdd={() => { pendingSelect.current = new Set(shots.map(shot => shot.id)); void post({ action: "add-shot" }); }} /></> : <JobWait job={planJob} otherwise={<EmptyState action={<><button type="button" className="btn-quiet min-h-11" onClick={() => goStep("idea")}>Write a brief instead</button><button type="button" className="btn-quiet min-h-11" onClick={() => { pendingSelect.current = new Set(); void post({ action: "add-shot" }); }}>Add shot</button></>}>No shots yet.</EmptyState>} /> : <WatchPlayer captions={captionsOn} shots={shots} film={data.film?.gate ? { gate: true, approved: data.film.approved, onApprove: () => { void post({ action: "approve-film" }); } } : undefined} trackAssetId={data.sound?.music?.assetId ?? null} cutToTrack={cutToTrack} voices={Object.fromEntries(jobs.filter(job => job.kind === "edit" && job.status === "succeeded" && job.payload.planner?.use === "voice").reverse().map(job => [job.payload.planner!.shotId, job.result?.assetId ?? ""]).filter(([, id]) => id))} draftFor={shot => { const take = videoJobFor(jobs, shot.id, shot.latestGenerationId); return take?.status === "succeeded" ? take.result?.assetId : undefined; }} cutAsset={stitchDone ? stitchAsset : undefined} jumps={new Set(jumps.map(row => row.shotId))} busy={busy} onMode={mode => setReviewCut(mode === "cut")} picked={new Set(multi.length > 1 ? multi : selected ? [selected.id] : [])} onPick={(id, more) => { if (more) togglePick(id); else { setSelectedId(id); pickShots([]); } }} onOpenShot={id => { setSelectedId(id); pickShots([]); setReviewCut(false); frame.update({ inspector: true, tab: "review" }); }} onSnap={durations => { const lengths = (next: Array<number | undefined>) => { shots.forEach((shot, i) => { const seconds = next[i]; if (seconds && data.project) edits.enqueue(`${data.project.id}/${shot.id}`, { durationSec: seconds }); }); return edits.flush().then(() => load()); }; const before = shots.map(shot => shot.durationSec); void lengths(durations).then(() => offerUndo("Shots snapped to the beats.", () => lengths(before))); }} />}
      {error ? <p role="alert" className="text-blood-text">{error.message} {error.hint}</p> : null}
      {error?.jobId ? <FailureReport key={error.jobId} jobId={error.jobId} /> : null}
      {blockingLine ? <p role="status" className="text-muted" data-blocking-progress>{blockingLine}</p> : null}
      {stitchLine ? <p role="status" className="font-mono">{stitchLine}</p> : null}
      {cutSound.length ? <div role="status" data-cut-sound><p className="font-mono">Check the sound of this cut:</p>{cutSound.map(row => <p key={row.id} className="text-sm text-muted">{row.problem}</p>)}</div> : null}
    </Canvas>
    <Dock variant="render" wrap>{replan && shots.length ? <p className="plan-replan-note" role="status">Re-plan needed<button type="button" className="btn-quiet" onClick={undoReplan}>Undo</button></p> : null}<p className="plan-dock-summary font-mono">{multi.length > 1 ? `${multi.length} of ` : ""}{shots.length} shots · {boardLength(multi.length > 1 ? played.filter(shot => multi.includes(shot.id)) : played)}{missingPictures.length ? ` · ${missingPictures.length} without a picture` : ""}{waitsFor ? <span className="plan-dock-waits" role="status" data-waits-for="">{wordless && waitsFor === wordless.line ? <button type="button" onClick={() => changeWords(wordless.shotId)}>{waitsFor}</button> : waitsFor}{splitting && waitsFor === splitting.issue ? <> <button type="button" disabled={busy} onClick={() => void post({ action: "split-shots", shotIds: splitting!.shotIds })}>{splitting.label}</button></> : null}</span> : null}</p><div className="kit-dock-actions" style={{ flexWrap: "wrap", justifyContent: "flex-end", maxWidth: "100%" }}>{!visitor && !handOver && modelRows[0].standing ? <button type="button" className="kit-plan-chip plan-models-chip" aria-label={`Quality and models, ${[madeOn.level, madeOn.model].filter(Boolean).join(" · ")}`} aria-haspopup="dialog" onClick={() => setModelsOpen(true)}>{madeOn.level ? <span className="plan-models-level">{madeOn.level} · </span> : null}{madeOn.model}<ChevronIcon /></button> : null}{handOver ? <a className="btn-primary cut label plan-dock-primary inline-flex items-center justify-center" href={`/api/media/${filmAsset}?download=1`} data-film-made="">Download the film</a> : <>{generation ? <PlannerPrice query={generation.estimate} compact extra={paidExtra?.label} /> : null}<button type="button" style={{ whiteSpace: "normal", maxWidth: "100%" }} className="btn-primary cut label plan-dock-primary" disabled={!primaryEnabled} title={generation?.issue ?? `${readyDrafts} drafts ready`} onClick={() => { askRun(); if (primaryTask === "Make it HD") { setSkipPictures(true); setRenderOutput("hd"); } }}>{busy || running ? "Working…" : <>Let it rip<span className="plan-dock-task"> · {primaryTask}</span></>}</button></>}{running ? <button type="button" className="btn-outline cut label min-h-11 px-4 text-xs" disabled={stopping} onClick={() => setStopAsk(true)}>{stopping ? "Stopping…" : "Stop"}</button> : null}</div></Dock>
    <Inspector name={reviewCut && view === "watch" ? "Cut" : multi.length >= 2 ? `${multi.length} shots` : selected ? `Shot ${String(selected.index + 1).padStart(2, "0")}` : "Planner"}
      settings={multi.length >= 2 ? <BatchPanel count={multi.length} durationChoices={durationChoices} busy={busy} onClear={() => pickShots([])} onApply={patch => { for (const id of multi) if (data?.project) edits.enqueue(`${data.project.id}/${id}`, patch); setData(current => current ? { ...current, shots: current.shots.map(shot => multi.includes(shot.id) ? { ...shot, ...patch } : shot) } : current); return edits.flush(true); }} /> : selected ? <>
        <InspectorSection label="Prompt" summary={selected.prompt.slice(0, 48)} open={openSection === "prompt"}><div className="mt-4">
                <label className="sr-only" htmlFor="shot-prompt">Shot prompt</label>
                <textarea
                  id="shot-prompt"
                  value={selected.prompt}
                  onChange={(e) => {
                    const prompt = e.target.value;
                    if (data?.project) edits.enqueue(`${data.project.id}/${selected.id}`, { prompt });
                    setData((cur) =>
                      cur
                        ? { ...cur, shots: cur.shots.map((row) => (row.id === selected.id ? { ...row, prompt } : row)) }
                        : cur,
                    );
                  }}
                  onBlur={() => { void edits.flush(); }}
                  aria-describedby={shotRoom !== null && selected.prompt.length > shotRoom ? "shot-prompt-room" : undefined}
                  className="field-area min-h-24 w-full font-mono text-sm"
                />
                {shotRoom !== null && selected.prompt.length > shotRoom ? <p id="shot-prompt-room" className="field-note">Riff shortens this to {shotRoom.toLocaleString()} characters for the clip, leaving room for camera, look and style. Your full text stays on the shot.</p> : null}
                <div className="harness-actions">
                  <ImproveButton prompt={selected.prompt} model={data?.modelRoles ? parseRolePick(data.modelRoles.videoPreview)?.id ?? null : null} media="video" shotId={selected.id} groupId={groupRef.current ?? "group_improve"} disabled={busy || running}
                    onAccept={prompt => { if (data?.project) edits.enqueue(`${data.project.id}/${selected.id}`, { prompt }); setData(cur => cur ? { ...cur, shots: cur.shots.map(row => (row.id === selected.id ? { ...row, prompt } : row)) } : cur); void edits.flush(); }} />
                </div>
              </div></InspectorSection>
        <InspectorSection label="Frames" open={openSection === "picture"} summary={selected.startImageAssetId ? "Start picture set" : "No start picture"}><ShotPicture
              shot={selected}
              prev={selected.index > 0 ? shots[selected.index - 1] ?? null : null}
              prevLastAssetId={selected.index > 0 ? data?.lastAssetId?.[shots[selected.index - 1]?.id ?? ""] ?? null : null}
              versions={pictureVersions(data?.jobs ?? [], selected)}
              working={(data?.jobs ?? []).some(job => job.kind === "image" && job.payload.shotId === selected.id && job.payload.shotPicture && (job.status === "queued" || job.status === "running"))}
              canImage={data?.canImage === true}
              disabled={busy || running}
              busyKey={posting?.action === "use-picture" && typeof posting.assetId === "string" ? posting.assetId : null}
              onMake={() => setPictureAsk({ title: `Make a picture for shot ${selected.index + 1}`, detail: "Generates one still for this shot from its prompt, cast and style. The first picture becomes the frame its clip starts from.", body: { action: "make-picture", shotId: selected.id }, count: 1, hasReferences: selected.references.length > 0 })}
              onPreview={() => setPictureAsk({ title: `Make a preview for shot ${selected.index + 1}`, detail: `Generates one preview still from shot ${selected.index}'s picture. It is never used as a start frame.`, body: { action: "make-preview", shotId: selected.id }, count: 1, hasReferences: true })}
              onUse={(assetId) => {
                if (assetId && !takesPicture(selected)) { setHardCutAsk({ shotId: selected.id, assetId }); return; }
                const before = selected.startImageAssetId;
                const shotId = selected.id;
                void post({ action: "use-picture", shotId, assetId }).then(ok => { if (ok && !assetId && before) offerUndo("Picture removed.", () => post({ action: "use-picture", shotId, assetId: before, confirmHardCut: true })); });
              }}
            /></InspectorSection>
        <InspectorSection label="Cast" open={openSection === "cast"} summary={looksSaid(looksShown(shots, selected.index)) || selected.references.map(use => use.character).filter(Boolean).join(", ") || "Project cast"}>
          {projectContext.cast.length ? <div className="shot-cast">{projectContext.cast.map(item => {
            const chosen = projectContext.cast.filter(member => selected.spec?.subjects?.some(subject => subject.castId === member.id) || member.references.some(ref => selected.references.some(use => use.source.id === ref.source.id)));
            return <ShotCastRow key={`${selected.id}-${item.id}`} name={item.name} person={item.kind !== "product"} always={item.pin === "always"} inShot={chosen.some(member => member.id === item.id)}
              looks={looksShown(shots, selected.index).find(subject => subject.castId === item.id)} carriesFrom={carriesOn(selected) ? selected.index : null}
              open={openLook === `${selected.id}-${item.id}`} onOpen={on => setOpenLook(on ? `${selected.id}-${item.id}` : null)}
              onTick={on => {
                const ids = new Set(chosen.map(member => member.id)); if (on) ids.add(item.id); else ids.delete(item.id);
                patchShot({ spec: { ...selected.spec, subjects: castTicked(selected.spec?.subjects, projectContext.cast.filter(member => ids.has(member.id))) }, references: selected.references.filter(use => !projectContext.cast.some(member => member.references.some(ref => ref.source.type === use.source.type && ref.source.id === use.source.id))) });
              }}
              onLooks={patch => saveLooks(selected.id, item, patch)}
              onUsual={() => { const was = selected.spec?.subjects?.find(subject => subject.castId === item.id), shotId = selected.id; saveLooks(shotId, item, { changed: null, turns: null }); offerUndo(`${item.name} looks as usual in shot ${selected.index + 1}.`, () => saveLooks(shotId, item, { changed: was?.changed ?? null, turns: was?.turns || null })); }} />;
          })}</div> : <p className="text-muted">Add people or products in the project pane.</p>}
          <button type="button" className="btn-quiet" onClick={() => setPickCast(true)}>Just this shot</button>
          <ShotScene shotId={selected.id} prompt={selected.prompt} references={selected.references} scenes={defaultRefs.filter(isSceneUse)} notes={projectContext.memory?.sceneNotes ?? {}} onChange={next => patchShot(next)} />
        </InspectorSection>
        <InspectorSection label="Look" open={openSection === "look"} summary={selected.stylePresetId ? STYLE_PACKS.find(pack => pack.id === selected.stylePresetId)?.label ?? selected.stylePresetId : "Same as project"}>
          <label><span className="label">Style override</span><Select id="shot-style" value={selected.stylePresetId ?? ""} options={[{ value: "", label: "Same as project" }, ...STYLE_PACKS.map(pack => ({ value: pack.id, label: pack.label }))]} onChange={stylePresetId => patchShot({ stylePresetId: stylePresetId || null })} /></label><div className="mt-4">
                <FieldLabel htmlFor="shot-mood">Mood</FieldLabel>
                <Select
                  id="shot-mood"
                  value={selected.mood}
                  emptyLabel="None"
                  options={shotLookOptions(MOOD_OPTIONS, selected.mood)}
                  onChange={(mood) => {
                    setData((cur) =>
                      cur ? { ...cur, shots: cur.shots.map((row) => (row.id === selected.id ? { ...row, mood } : row)) } : cur,
                    );
                    void post({ action: "patch-shot", shotId: selected.id, patch: { mood } });
                  }}
                />
              </div><div className="mt-4">
                <FieldLabel htmlFor="shot-light">Lighting</FieldLabel>
                <Select
                  id="shot-light"
                  value={selected.lighting}
                  emptyLabel="None"
                  options={shotLookOptions(LIGHTING_OPTIONS, selected.lighting)}
                  onChange={(lighting) => {
                    setData((cur) =>
                      cur
                        ? { ...cur, shots: cur.shots.map((row) => (row.id === selected.id ? { ...row, lighting } : row)) }
                        : cur,
                    );
                    void post({ action: "patch-shot", shotId: selected.id, patch: { lighting } });
                  }}
                />
              </div>
        </InspectorSection>
        {/* Tools for a shot that came out wrong sit behind one closed line; the words, the picture, the cast and the look stay on top. */}
        <InspectorGroup label="Fix this shot" summary={CAN_BLOCK ? "Camera, blocking, more pictures, length" : "Camera, more pictures, length"} open={openSection === "movement" || openSection === "blocking" || openSection === "length"}>
        <InspectorSection label="Camera" open={openSection === "movement"} summary={[selected.framing, selected.cameraPresetId].filter(Boolean).join(" · ") || "Static"}><div className="mt-4">
                <FieldLabel htmlFor="shot-type">Shot type</FieldLabel>
                <Select
                  id="shot-type"
                  ariaLabel="Shot type"
                  value={selected.framing ?? ""}
                  options={[{ value: "", label: "Any shot" }, ...FRAMING_OPTIONS.map(row => ({ value: row.id, label: row.label }))]}
                  disabled={busy}
                  onChange={framing => {
                    setData(cur => cur ? { ...cur, shots: cur.shots.map(row => (row.id === selected.id ? { ...row, framing } : row)) } : cur);
                    void post({ action: "patch-shot", shotId: selected.id, patch: { framing } });
                  }}
                />
              </div><div className="mt-4">
                <CameraRow
                  value={selected.cameraPresetId}
                  onChange={(id) => {
                    setData((cur) =>
                      cur
                        ? { ...cur, shots: cur.shots.map((row) => (row.id === selected.id ? { ...row, cameraPresetId: id } : row)) }
                        : cur,
                    );
                    void post({ action: "patch-shot", shotId: selected.id, patch: { cameraPresetId: id } });
                  }}
                />
              </div><label><span className="label">Viewpoint</span><input className="field w-full" value={selected.spec?.camera?.viewpoint ?? ""} onChange={event => patchShot({ spec: { ...selected.spec, camera: { motion: selected.spec?.camera?.motion ?? "static", ...selected.spec?.camera, viewpoint: event.target.value } } })} /></label><label><span className="label">Lens</span><input className="field w-full" value={selected.spec?.camera?.lens ?? ""} placeholder="35mm" onChange={event => patchShot({ spec: { ...selected.spec, camera: { motion: selected.spec?.camera?.motion ?? "static", ...selected.spec?.camera, lens: event.target.value } } })} /></label></InspectorSection>
        {CAN_BLOCK ? <InspectorSection label="Blocking" open={openSection === "blocking"} summary={(selected as { spec?: { blocking?: string } }).spec?.blocking ? ((selected as { spec?: { blocking?: string } }).spec?.blocking === "model" ? "Model drafts it" : "I'll place it") : "Off"}><div className="mt-4">
                <ShotBlocking shot={selected} aspect={data?.project.aspectRatio ?? "16:9"} busy={busy} groupId="group_planner_blocking" onPatch={patch => {
                  setData(cur => cur ? { ...cur, shots: cur.shots.map(row => (row.id === selected.id ? { ...row, spec: patch.spec, ...(patch.durationSec ? { durationSec: patch.durationSec } : {}) } as typeof row : row)) } : cur);
                  void post({ action: "patch-shot", shotId: selected.id, patch });
                }} />
              </div></InspectorSection> : null}
        <InspectorSection label="More pictures" summary={selected.endImageAssetId ? "End picture set" : "End picture, another angle, two models"}><FramesExtras
              shot={selected}
              shots={shots}
              lastFrames={data?.lastAssetId ?? {}}
              canImage={data?.canImage === true}
              running={running}
              disabled={busy || running}
              onEnd={assetId => {
                const shotId = selected.id;
                const before = selected.endImageAssetId ?? null;
                const write = (value: string | null) => { setData(cur => cur ? { ...cur, shots: cur.shots.map(row => (row.id === shotId ? { ...row, endImageAssetId: value } : row)) } : cur); void post({ action: "patch-shot", shotId, patch: { endImageAssetId: value } }); };
                write(assetId);
                if (!assetId && before) offerUndo("End picture cleared.", () => write(before));
              }}
              onAsk={ask => setPictureAsk({ ...ask, hasReferences: selected.references.length > 0 })}
              onMakeEnd={() => askEndPicture(selected.id)}
            /></InspectorSection>
        <InspectorSection label="Length & join" open={openSection === "length"} summary={`${selected.durationSec} s · ${selected.cut === "hard" ? "Hard cut" : "Continue"}`}><div className="mt-4">
                {/* The model this shot's drafts are made on: the Settings model (or the layout route for a blocked shot) unless one is picked here. */}
                <div data-shot-model><ModelControls role="videoPreview" standingLabel="Same as the film" settingsPick={filmClips && !oneOnAll ? modelKey(filmClips) : data?.modelRoles?.videoPreview ?? ""} value={selected.spec?.model ?? null} disabled={busy} onChange={pick => patchShot({ spec: onModel(selected.spec, pick) })} />
                  {shots.some(shot => modelKey(shot.spec?.model) !== modelKey(selected.spec?.model)) ? <button type="button" className="btn-quiet" data-model-everywhere="" disabled={busy} onClick={useModelForAll}>Use it for every shot</button> : null}</div>
                <FieldLabel htmlFor="shot-seconds">Seconds</FieldLabel>
                {durationChoices ? <Select
                  id="shot-seconds"
                  value={String(selected.durationSec)}
                  options={[...(durationChoices.includes(selected.durationSec) ? [] : [{ value: String(selected.durationSec), label: `${selected.durationSec} seconds · not offered by this model` }]), ...durationChoices.map(value => ({ value: String(value), label: `${value} seconds` }))]}
                  onChange={(value) => {
                    const durationSec = Number(value);
                    if (data?.project) edits.enqueue(`${data.project.id}/${selected.id}`, { durationSec });
                    setData((cur) => cur ? { ...cur, shots: cur.shots.map((row) => (row.id === selected.id ? { ...row, durationSec } : row)) } : cur);
                    void edits.flush();
                  }}
                /> : <input
                  id="shot-seconds"
                  type="number"
                  min={durationRange.min}
                  max={durationRange.max}
                  value={selected.durationSec}
                  onChange={(e) => {
                    const durationSec = Number(e.target.value);
                    if (data?.project && Number.isInteger(durationSec) && durationSec >= durationRange.min && durationSec <= durationRange.max) edits.enqueue(`${data.project.id}/${selected.id}`, { durationSec });
                    setData((cur) =>
                      cur
                        ? { ...cur, shots: cur.shots.map((row) => (row.id === selected.id ? { ...row, durationSec } : row)) }
                        : cur,
                    );
                  }}
                  onBlur={() => { void edits.flush(); }}
                  className="field cut-sm w-full"
                />}
              </div><div className="mt-4">
                <p className="label mb-2 text-xs text-muted" id="cut-row">
                  Cut
                </p>
                <div role="tablist" aria-labelledby="cut-row" className="flex flex-wrap">
                  {(["hard", "continue"] as const).map((cut) => (
                    <button
                      key={cut}
                      type="button"
                      role="tab"
                      aria-selected={selected.cut === cut}
                      className={selected.cut === cut ? "tab-chevron tab-chevron-on label text-xs" : "tab-chevron label text-xs"}
                      disabled={busy}
                      onClick={() => changeJoin(selected, cut)}
                    >
                      {cut === "hard" ? "Hard cut" : "Continue"}
                    </button>
                  ))}
                </div>
              </div></InspectorSection>
        </InspectorGroup>
      </> : <EmptyState>Select a shot to edit it.</EmptyState>}
      sent={<TakeSent words={reviewJob?.payload.userText ?? reviewJob?.payload.short ?? selected?.prompt} prompt={reviewJob?.payload.prompt ?? reviewJob?.payload.short ?? selected?.prompt} model={reviewJob?.payload.model} compile={reviewJob?.payload.compile} references={picturesSent(reviewJob)} />}
      review={<>{refusedTake ? <ShotRefused model={takeModel(refusedTake)} times={refusedInARow(jobs, selected!.id)} earlier={refusedTake === behind} disabled={busy || running} onWords={() => changeWords(selected!.id)} onRetry={() => reviewGeneration("reshoot", selected!.id)} onModel={() => { setOpenSection("length"); frame.update({ inspector: true, tab: "settings" }); }} />
        : failedTake ? <div data-take-failed=""><p role="alert" className="text-blood-text">{failedTake === behind ? "The last new take was not made. " : ""}{failedTake.error?.message ?? "That did not finish."} {failedTake.error?.hint ?? "Reshoot this shot."}</p><FailureReport key={failedTake.id} jobId={failedTake.id} /></div> : null}
      {selected && !reviewCut ? <Versions title="Clip versions" versions={clipVersions(jobs, selected)} disabled={busy || running} busyKey={posting?.action === "use-clip" && typeof posting.jobId === "string" ? posting.jobId : null} onUse={key => { void post({ action: "use-clip", shotId: selected.id, jobId: key }); }} /> : null}{selected && !reviewCut ? <><p className="font-mono text-muted" data-shot-length={selected.id}>{lengthLine(selected, data?.sequenceMs)}</p>{selected.spec?.route?.note ? <p className="text-sm" role={selected.spec.route.problem ? "alert" : "status"} data-shot-route={selected.id}>{selected.spec.route.note}</p> : null}{savedScript?.notes?.[selected.id] ? <p className="text-sm" role="status" data-script-note={selected.id}>{savedScript.notes[selected.id]}</p> : null}<p className="font-mono text-muted" data-sequence-length="">{sequenceLine(played, data?.sequenceMs)}</p>{selectedQa?.trim && selected.trimInMs === selectedQa.trim.inMs && selected.trimOutMs === selectedQa.trim.outMs && data?.project ? <p className="text-sm" data-dead-trim="">{selectedQa.trim.line} <button type="button" className="btn-quiet min-h-11" disabled={busy} onClick={() => { edits.enqueue(`${data.project!.id}/${selected.id}`, { trimInMs: 0, trimOutMs: null }); void edits.flush().then(() => load()); }}>Undo</button></p> : null}</> : null}{reviewAsset ? <div className="mb-4"><MediaActions assetId={reviewAsset} kind={reviewJob?.kind === "image" ? "image" : "video"} initialName={reviewCut ? data?.project.title || "Film" : selected ? shotName(selected.title, selected) : "Take"} /></div> : null}{reviewJob ? <TakeReview jobId={reviewJob.id} status={reviewJob.status} qa={reviewCut ? null : reviewJob.qa ?? selectedQa} canApprove={reviewJob.kind === "video" || (reviewJob.kind === "stitch" && !filmNow.finished)} approved={reviewJob.approved} onChange={load} onHd={reviewCut && !filmNow.finished ? () => reviewGeneration("hd") : undefined} onReshoot={reviewCut || reviewJob.kind !== "video" ? undefined : () => selected && reviewGeneration("reshoot", selected.id)} onImprove={reviewCut || !reviewAsset || (reviewJob.kind !== "video" && reviewJob.kind !== "image") ? undefined : () => setImproveTarget({ media: reviewJob.kind === "image" ? "image" : "video", assetId: reviewAsset, jobId: reviewJob.id, aspectRatio: data?.project.aspectRatio ?? null, durationSec: selected?.durationSec ?? null, name: selected ? `Shot ${selected.index + 1}` : "Take" })} onScore={reviewCut || reviewJob.kind !== "video" ? undefined : () => selected && reviewGeneration("score", selected.id)} disabled={busy || running} /> : <p className="text-muted">{failedShotNumber(shots, jobs) ? `Stopped because shot ${failedShotNumber(shots, jobs)} failed. Open it to continue.` : "Make a take to review it here."}</p>}
      {canResumeTarget ? <button type="button" className="btn-quiet min-h-11" onClick={() => reviewGeneration("resume", selected?.id)}>Resume</button> : null}
        {jumps.filter(join => join.shotId === selected?.id).map(join => <div key={join.shotId} className="mt-4"><p>This join jumps.</p><button className="btn-quiet" type="button" onClick={() => void post({ action: "keep-join", shotId: join.shotId })}>Keep it</button></div>)}
      </>} />
      {modelsOpen ? <Sheet title="Quality and models" size="sm" dismiss="light" onClose={() => setModelsOpen(false)} footer={<button type="button" className="btn-outline cut label min-h-11 px-4 text-xs" data-dialog-initial="" onClick={() => setModelsOpen(false)}>Done</button>}>
        <QualityModels alone id="film" rows={modelRows} tier={filmModels?.tier ?? null} disabled={busy || running} onChange={chooseModels}
          note={running ? "Wait until what is being made now is done." : ownModels ? `${ownModels} ${ownModels === 1 ? "shot keeps its" : "shots keep their"} own model.` : null} />
      </Sheet> : null}
      {planOptionsOpen ? (
        <Sheet title="Plan options" size="sm" dismiss="light" className="plan-options-sheet" onClose={() => setPlanOptionsOpen(false)} footer={<button type="button" className="btn-outline cut label min-h-11 px-4 text-xs" data-dialog-initial="" onClick={() => setPlanOptionsOpen(false)}>Done</button>}>
          <FormatPanel format={format} disabled={!data} sound={data?.sound ?? null} cast={projectContext.cast} nativeAudio={nativeAudio}
            onFormat={next => { setFormat(next); savePlanOptions({ format: next, genre }); const profile = planTemplate(next); if (profile && (!short.trim() || untouchedStarter)) { setShort(profile.idea); setStarter(profile.idea); } }}
            onSound={next => saveSound(next)}
            onApproveFilm={on => { if (!data?.project) return; void sendJson("/api/planner", "POST", { action: "set-approve-film", projectId: data.project.id, on }).then(got => { if (!got.ok) setError({ message: got.message, hint: got.hint }); else void load(); }); }}
            approveFilm={data?.film?.gate === true}
            kinds={formatKinds} onProduct={setProduct} />
          <div className="plan-options-fields">
            <div>
              <FieldLabel htmlFor="idea-aspect">Aspect ratio</FieldLabel>
              <Select id="idea-aspect" value={ideaAspect} disabled={busy || running || !data} options={ASPECT_RATIOS.map(ratio => ({ value: ratio, label: ratio }))} onChange={ratio => { const before = data?.project.aspectRatio; void post({ action: "set-aspect", aspectRatio: ratio }).then(ok => { if (!ok) return; setTemplateAspect(null); if (before && before !== ratio) offerUndo(`Aspect set to ${ratio}.`, () => post({ action: "set-aspect", aspectRatio: before })); }); }} />
              {aspectHint ? <p className="field-note">{aspectHint}</p> : null}
            </div>
            <div>
              <FieldLabel htmlFor="plan-genre">Genre</FieldLabel>
              <Select id="plan-genre" value={genre ?? ""} disabled={!data} options={[{ value: "", label: "Planner picks" }, ...GENRES.map(row => ({ value: row.id, label: row.label }))]} onChange={value => { markReplan(); setGenre(value || null); savePlanOptions({ format, genre: value || null }); }} />
              <p className="field-note">Sets the pacing, shot sizes, camera and light.</p>
            </div>
            <div>
              <FieldLabel htmlFor="planning-output">Planning output</FieldLabel>
              <Select id="planning-output" value={output} options={[{ value: "shots", label: "Shot plan" }, ...(pasted.kind !== "brief" ? [] : [{ value: "story", label: "Story and shot plan" }]), { value: "alternatives", label: "Three alternative plans" }]} onChange={value => { markReplan(); setPlanOutput(value as PlanOutput); }} />
            </div>
          </div>
          {shots.length ? <div className="plan-options-fields" role="group" aria-labelledby="make-next-label" data-make-next="">
            <p className="label text-xs text-muted" id="make-next-label">What to make next</p>
            <div className="sheet-menu">{moreOptions.map(option => (
              <button key={option.value} type="button" className={option.value === renderOutput ? "btn-quiet activity-row-on" : "btn-quiet"} aria-pressed={option.value === renderOutput} onClick={() => { setPlanOptionsOpen(false); setSkipPictures(true); setRenderOutput(option.value); if (option.value === "pick") setPickedShots(multi.length ? multi : selected ? [selected.id] : []); if (option.value !== "pick") setReviewShotId(selected?.id ?? null); }}>{option.label}</button>
            ))}</div>
          </div> : null}
        </Sheet>
      ) : null}
      {shotMenuAt && data?.project ? <MenuList label={`Shot ${(shots.find(row => row.id === shotMenuAt.id)?.index ?? 0) + 1} actions`} anchor={shotMenuAt.anchor} groups={shotMenuGroups(shotMenuAt.id)} onClose={() => setShotMenuAt(null)} /> : null}
      {recipesOpen && data?.project ? (
        <Sheet title="Recipes" size="sm" dismiss="light" onClose={() => { setRecipesOpen(false); setRecipeSaved(null); }}>
          <p>A recipe keeps this plan's world, cast, look and sound to start another short from.</p>
          <div>
            <FieldLabel htmlFor="recipe-name">Save as</FieldLabel>
            <div className="flex gap-2">
              <input id="recipe-name" className="field min-w-0 flex-1" value={recipeName} onChange={(e) => setRecipeName(e.target.value)} />
              <button type="button" className="btn-outline cut label min-h-11 px-4 text-xs" disabled={busy || shots.length === 0 || !recipeName.trim()} aria-busy={posting?.action === "save-recipe" || undefined} onClick={() => { const name = recipeName.trim(); setRecipeSaved(null); void post({ action: "save-recipe", name: recipeName }).then(ok => setRecipeSaved({ name, ok })); }}>{posting?.action === "save-recipe" ? "Saving…" : "Save recipe"}</button>
            </div>
            {recipeSaved?.ok && recipeSaved.name === recipeName.trim() ? <p role="status" className="text-xs">Recipe saved.</p> : recipeSaved && !recipeSaved.ok && error ? <p role="alert" className="text-xs text-blood-text">{error.message} {error.hint}</p> : null}
          </div>
          {(data?.recipes.length ?? 0) > 0 ? (
            <div>
              <FieldLabel htmlFor="recipe-pick">Load a saved recipe</FieldLabel>
              <Select
                id="recipe-pick"
                value={recipePick}
                emptyLabel="Pick a recipe"
                options={[
                  { value: "", label: "Pick a recipe" },
                  ...(data?.recipes ?? []).map((row) => ({ value: row.id, label: row.name })),
                ]}
                onChange={(id) => {
                  setRecipePick(id);
                  if (id) { setRecipesOpen(false); void post({ action: "load-recipe", recipeId: id }); }
                }}
              />
            </div>
          ) : null}
        </Sheet>
      ) : null}
      {stopAsk && data?.project ? (
        <ConfirmDialog title="Stop all work?" action={stopping ? "Stopping…" : "Stop"} tone="danger" busy={stopping} onCancel={() => setStopAsk(false)} onConfirm={() => { setStopAsk(false); void stopAll(); }}>
          <p>Pictures, clips and the join that have not started yet are cancelled. Anything already running finishes and is charged, and finished work stays.</p>
        </ConfirmDialog>
      ) : null}
      {scopeAsk && generation ? (
        <Sheet title={generation.title} label="Confirm generation" size="md" onClose={cancelScope} footer={<>
          <button type="button" className="btn-quiet" data-dialog-initial="" onClick={cancelScope}>Cancel</button>
          <PricedRun query={generation.estimate} disabled={!primaryEnabled || ((generation.body.action === "voices" || generation.body.action === "lip-sync") && !voiceConsent)} onRun={() => { scopeRevert.current = null; setScopeAsk(false); void onPrimary(); }} />
        </>}>
          <div className="grid gap-3" data-scope-confirm="">
            <p className="label text-xs" data-render-scope={renderOutput}>{scopeText}</p>
            {scriptLine ? <p className="text-muted">{scriptLine}</p> : null}
            {weakTakes.length ? <p className="text-muted">{weakTakes.length} takes need review before export.</p> : null}
            <p className="text-muted">{generation.detail}</p>
            {renderOutput === "pick" ? <div className="plan-pick-shots">{shots.map(shot => <label key={shot.id}><input type="checkbox" aria-label={`Include shot ${shot.index + 1}`} checked={pickedShots.includes(shot.id)} onChange={event => setPickedShots(current => event.target.checked ? [...current, shot.id] : current.filter(id => id !== shot.id))} />Shot {shot.index + 1}</label>)}</div> : null}
            {!isPlanning && effectiveRenderOutput === "draft" && (generation.body.action === "render" || generation.body.action === "missing-pictures") ? <div className="batch-grid">
            {missingPictures.length || endsDue.length ? <div><FieldLabel htmlFor="run-makes">Make</FieldLabel><Select id="run-makes" ariaLabel="What to make" value={shouldPicture ? "pictures" : "clips"} options={[{ value: "pictures", label: `${picturesLeft[0]!.toUpperCase()}${picturesLeft.slice(1)} first` }, { value: "clips", label: "Draft clips" }]} onChange={value => setSkipPictures(value === "clips")} /></div> : null}
            <div><FieldLabel htmlFor="render-scope">Scope</FieldLabel><Select id="render-scope" ariaLabel="Render scope" value={scopeKind} options={[{ value: "all", label: "All" }, ...(shots.some(shot => !shot.latestGenerationId) && shots.some(shot => shot.latestGenerationId) ? [{ value: "missing", label: "Shots without a clip" }] : []), { value: "selected", label: "Selected" }, { value: "from", label: "From selected" }]} onChange={value => setScopeKind(value === "selected" || value === "from" || value === "missing" ? value : "all")} /></div></div> : null}
            {unpictured.length ? <p className="text-muted">{unpictured.length === 1 ? `Shot ${unpictured[0]!.index + 1} has no picture yet. Its clip starts from its words and your cast.` : `${unpictured.length} of these shots have no picture yet. Their clips start from the words and your cast.`}</p> : null}
            {draftsStarted && generation.body.action === "render" ? <p>Finished shots in this scope will get new takes.</p> : null}
            {CAN_BLOCK && generation.body.action === "render" && shots.filter(shot => shot.spec?.blocking && shot.spec.scene).length >= 2 && data?.project ? <label className="flex min-h-11 gap-2 items-center"><input type="checkbox" data-multi-shot="" checked={data.project.world.multiShotClips === true} onChange={event => { void sendJson("/api/planner", "POST", { action: "set-multi-shot", projectId: data.project.id, on: event.target.checked }).then(got => { if (!got.ok) setError({ message: got.message, hint: got.hint }); else void load(); }); }} />Make blocked shots in one place as one clip with cuts, where the model can</label> : null}
            {(() => {
              // Shots that start on this one's last frame and are not made again with it: their takes then no longer match it.
              const made = ["reshoot", "render"].includes(String(generation.body.action)) ? new Set(runShots(generation.body).map(shot => shot.id)) : null;
              const left = made ? dependentShots.filter(shot => shot.latestGenerationId && !made.has(shot.id)) : [];
              if (!left.length) return null;
              const one = left.length === 1;
              return <p data-continues="">{one ? `Shot ${left[0]!.index + 1} continues` : `Shots ${left[0]!.index + 1} to ${left.at(-1)!.index + 1} continue`} from shot {targetIndex + 1} and {one ? "keeps its take until you redo it" : "keep their takes until you redo them"}.</p>;
            })()}
            {generation.body.action === "voices" || generation.body.action === "lip-sync" ? <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={voiceConsent} onChange={event => setVoiceConsent(event.target.checked)} />{generation.body.action === "voices" ? "I may use these voices" : "I may use these faces and voices"}</label> : null}
            {nativeAudio && !isPlanning && "generateAudio" in generation.body ? <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={generateAudio} onChange={event => setGenerateAudio(event.target.checked)} />Native sound</label> : null}
            {(() => {
              // The limit is named only when this would come near it; the price below is what the person needs.
              const caps = data?.budget;
              if (!caps) return null;
              const left = caps.perProjectCalls - (caps.projectCallsUsed ?? 0);
              return left <= Math.max(2, Math.ceil(caps.perProjectCalls * 0.1)) ? <p className="text-sm" role="status" data-budget-near="">This project has {Math.max(0, left)} of its {caps.perProjectCalls} calls left. {deployment.budget === "settings" ? "Raise the limit in Settings, Budget." : "Duplicate the plan to go on in a new project."}</p> : null;
            })()}
            {step !== "idea" && data?.modelRoles ? (() => {
              const role = renderOutput === "hd" ? "videoFinal" : "videoPreview";
              const pick = parseRolePick(data.modelRoles[role]);
              if (!pick || !shots.some(shot => hasPhotorealFace(shot.references))) return null;
              const route = planFaceRoute({ provider: pick.provider, id: pick.id, role, hasPhotorealFace: true });
              return route.note ? <p className="font-mono text-xs text-muted">{route.note}</p> : null;
            })() : null}
            <PlannerPrice key={JSON.stringify(generation.estimate)} query={generation.estimate} extra={paidExtra?.label} />
            {paidExtra ? <p className="text-sm text-muted" data-extra-off={paidExtra.id}>{paidExtra.detail} <button type="button" className="btn-quiet" onClick={() => { cancelScope(); setExtra(paidExtra.action, false); }}>Turn off</button></p> : null}
            {extrasOff.map(row => <p key={row.id} className="text-sm text-muted" data-extra-on={row.id}>{row.label} off for this short. <button type="button" className="btn-quiet" onClick={() => { cancelScope(); setExtra(row.action, true); }}>Turn on</button></p>)}
            {generation.issue ? <p className="text-muted" role="status">{generation.issue}</p> : null}
          </div>
        </Sheet>
      ) : null}
      {pictureAsk ? (
        <Sheet title={pictureAsk.title} size="sm" onClose={() => setPictureAsk(null)} footer={<>
          <button type="button" className="btn-quiet" data-dialog-initial="" onClick={() => setPictureAsk(null)}>Cancel</button>
          <PricedRun query={picturesQuote(pictureAsk, filmPictures)} disabled={busy || running} busy={posting === pictureAsk.body} onRun={() => { const body = pictureAsk.body; answer(body, false, () => setPictureAsk(current => current?.body === body ? null : current)); }} />
        </>}>
          <p>{pictureAsk.detail}</p>
          <PlannerPrice query={picturesQuote(pictureAsk, filmPictures)} />
        </Sheet>
      ) : null}
      {deleteAsk && data?.project ? (
        <ConfirmDialog title="Delete this plan?" action="Delete plan" tone="danger" busy={busy || running} onCancel={() => setDeleteAsk(false)} onConfirm={() => { const projectId = data.project.id; setDeleteAsk(false); void deleteProject(projectId).then(next => { if (next) { setSelectedId(null); goStep("idea"); } }); }}>
          <p>{data.project.title} and its {shots.length} {shots.length === 1 ? "shot" : "shots"} are removed. Pictures and clips it made stay in Assets.</p>
        </ConfirmDialog>
      ) : null}
      {hardCutAsk ? (
        <Sheet title="Use as a hard cut" size="sm" onClose={() => setHardCutAsk(null)} footer={<>
          <button type="button" className="btn-quiet" data-dialog-initial="" disabled={posting?.confirmHardCut === true} onClick={() => setHardCutAsk(null)}>Keep it continuing</button>
          <button type="button" className="btn-primary cut label min-h-11 px-4 text-xs" disabled={busy} aria-busy={posting?.confirmHardCut === true || undefined} onClick={() => { const ask = hardCutAsk; answer({ action: "use-picture", shotId: ask.shotId, assetId: ask.assetId, confirmHardCut: true }, false, () => setHardCutAsk(current => current === ask ? null : current)); }}>{posting?.confirmHardCut === true ? "Saving…" : "Use as a hard cut"}</button>
        </>}>
          <p>This shot will start from this picture instead of continuing from the shot before.</p>
        </Sheet>
      ) : null}
      {joinAsk ? (() => {
        const { shot, cut } = joinAsk, again = joinReaches(shot).map(row => String(row.index + 1));
        return <Sheet title={cut === "hard" ? `Start shot ${shot.index + 1} on a cut?` : `Carry on from shot ${shot.index}?`} size="sm" onClose={() => setJoinAsk(null)} footer={<>
          <button type="button" className="btn-quiet" data-dialog-initial="" onClick={() => setJoinAsk(null)}>Cancel</button>
          <button type="button" className="btn-primary cut label min-h-11 px-4 text-xs" disabled={busy} onClick={() => { void saveJoin(shot, cut).then(() => setJoinAsk(null)); }}>{cut === "hard" ? "Use a cut" : "Carry on"}</button>
        </>}>
          {again.length ? <p>{again.length === 1 ? `Shot ${again[0]} has a clip that will no longer match. Make it again to see the change.` : `Shots ${andList(again)} have clips that will no longer match. Make them again to see the change.`}</p> : null}
          {cut === "continue" && shot.startImageAssetId ? <p>Shot {shot.index + 1} will open where shot {shot.index} ends, so its own start picture comes off. The picture stays in Assets.</p> : null}
        </Sheet>;
      })() : null}
      {confirm === "brief" ? (
        <Sheet title="This project has a plan" size="md" onClose={() => { setConfirm(null); setReplaceRequest(null); }} footer={<>
          <button type="button" className="btn-quiet" data-dialog-initial="" disabled={Boolean(posting?.briefChoice)} onClick={() => { setConfirm(null); setReplaceRequest(null); }}>Cancel</button>
          <span className="flex flex-wrap justify-end gap-2">
            <button type="button" className="btn-outline cut label min-h-11 px-4 text-xs" disabled={busy} aria-busy={posting?.briefChoice === "new" || undefined} onClick={() => { const request = replaceRequest; if (!request) { setConfirm(null); return; } answer({ ...request, briefChoice: "new" }, false, closeReplace); }}>{posting?.briefChoice === "new" ? "Starting…" : "Start a new project"}</button>
            <button type="button" className="btn-danger cut-sm" disabled={busy} aria-busy={posting?.briefChoice === "replace" || undefined} onClick={() => { const request = replaceRequest; if (!request) { setConfirm(null); return; } answer({ ...request, briefChoice: "replace" }, true, closeReplace); }}>{posting?.briefChoice === "replace" ? "Replacing…" : "Replace this plan"}</button>
          </span>
        </>}>
          <p>{finishedShots ? `Replacing removes all ${shots.length} shots once the new plan is ready. ${finishedShots} ${finishedShots === 1 ? "has a finished take; it stays" : "have finished takes; they stay"} in Assets and History.` : `Replacing removes all ${shots.length} shots once the new plan is ready.`} A new project keeps this one as it is and brings the same cast, product, look, sound and scenes.</p>
        </Sheet>
      ) : confirm ? (
        <Sheet title="Replace the shot list?" label="Replace the shot list" size="sm" onClose={() => setConfirm(null)} footer={<>
          <button type="button" className="btn-quiet" data-dialog-initial="" disabled={replacing} onClick={() => setConfirm(null)}>Cancel</button>
          <button type="button" className="btn-primary cut label min-h-11 px-4 text-xs" disabled={busy} aria-busy={replacing || undefined} onClick={() => { const request = replaceRequest; if (!request) { setConfirm(null); return; } answer({ ...request, ...(request.action === "load-recipe" ? {} : { retry: true }) }, true, closeReplace); }}>{replacing ? "Replacing…" : confirm === "recipe" ? "Replace" : primaryLabel}</button>
        </>}>
          <p>Shots that have not been generated are removed.{error?.hint === "Finished shots stay." ? " Finished shots stay." : ""}</p>
          {confirm !== "recipe" ? <p>{replaceRequest?.action === "story-help" ? "AI will generate a story and shot plan." : "AI will generate a new shot plan."}</p> : null}
          {typeof replaceRequest?.short === "string" ? <p className="font-mono text-xs">{replaceRequest.short.slice(0, 160)}</p> : null}
        </Sheet>
      ) : null}

    {editScriptOpen && data?.project ? <BriefPanel text={short} onText={setShort} parts={pieces[0]?.label.split(" ")[0]!.toLowerCase() ?? null} changed={changedNow} replannable={replannable} shotCount={shots.length}
      replacedShots={replannable ? scriptRows.filter(row => row.piece && replannable.includes(row.piece.index)).reduce((sum, row) => sum + row.shots.length, 0) : 0}
      wait={planWait ?? (running ? "Wait for the current work." : null)} againWait={formatBlocked} price={<PlannerPrice query={briefQuote} />} onClose={() => setEditScriptOpen(false)}
      run={(way, label, disabled) => <PricedRun query={briefQuote} label={label} disabled={disabled || busy} busy={posting?.action === "plan" || posting?.action === "story-help"} onRun={() => answer(way === "update" && replannable ? { action: "plan", ...planBody, replanIndices: replannable } : { action: output === "story" ? "story-help" : "plan", ...planBody, ...planStarts, briefChoice: "new" }, false, () => setEditScriptOpen(false))} />} /> : null}
    {reviewScriptOpen ? <Sheet title="Script changes" label="Review script changes" size="lg" onClose={() => setReviewScriptOpen(false)} footer={<><button className="btn-quiet" type="button" data-dialog-initial="" onClick={() => setReviewScriptOpen(false)}>Keep editing</button><button className="btn-primary cut label min-h-11 px-4 text-xs" type="button" onClick={() => { setReviewScriptOpen(false); setReplan(true); setScopeAsk(true); }}>Review replan</button></>}><del>{savedScript?.text}</del><ins>{short}</ins><PlannerPrice query={briefQuote} /></Sheet> : null}
    {panel === "story" || panel === "sets" ? <Sheet title={panel === "story" ? "Story" : "Alternatives"} size="lg" dismiss="light" onClose={() => goPanel("list")}>{panel === "story" ? <p className="whitespace-pre-wrap">{story}</p> : null}{panel === "sets" && hasSets ? (
        <section className="grid gap-4">
          <p>Choose the plan to edit. Selecting a plan does not generate media.</p>
          <ul className="grid gap-4">
            {(data?.projects ?? []).filter(project => project.id === (data?.project.world.variantOf ?? data?.project.id) || project.world.variantOf === (data?.project.world.variantOf ?? data?.project.id)).map(project => (
              <li key={project.id} className="grid gap-3 border-b border-hairline pb-4">
                <p className="label text-xs">{project.world.variant ? `${project.world.variant.setting}: ${project.world.variant.value}` : "Original"}</p>
                <ol className="grid gap-2">{project.world.shots.map((shot, index) => <li key={index} className="text-sm">{index + 1}. {shot.prompt}</li>)}</ol>
                <button type="button" className="btn-outline cut label min-h-11 justify-self-start px-4 text-xs" disabled={busy || project.id === data?.project.id || project.world.shots.length === 0} onClick={() => void post({ action: "select-project", projectId: project.id })}>{project.id === data?.project.id ? "Selected set" : "Use this set"}</button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}</Sheet> : null}
    {improveTarget ? <ImproveTake target={improveTarget} groupId={groupRef.current ?? sessionId()} onClose={() => setImproveTarget(null)} onStarted={() => { void load(); }} /> : null}
    {pickCast && selected ? <Picker open initial={selected.references} modelCap={14} onUse={references => { patchShot({ references }); setPickCast(false); }} onClose={() => setPickCast(false)} /> : null}
    {joinMode ? <Sheet title="Join selected clips" size="sm" onClose={() => setJoinMode(false)} footer={<><button className="btn-quiet" type="button" data-dialog-initial="" onClick={() => setJoinMode(false)}>Cancel</button><button type="button" className="btn-primary cut label min-h-11 px-4 text-xs" disabled={joinList.length < 2} onClick={() => { void post({ action: "stitch", shotIds: joinList.map(shot => shot.id) }); setJoinMode(false); }}>Join {joinList.length} selected clips</button></>}><div className="grid gap-1">{clipShots.map(shot => <label key={shot.id} className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={joinPicked.includes(shot.id)} onChange={event => setJoinPicked(current => event.target.checked ? [...current, shot.id] : current.filter(id => id !== shot.id))} />Include shot {shot.index + 1}</label>)}</div><button className="btn-quiet self-start" type="button" onClick={() => setJoinPicked(joinList.length === clipShots.length ? [] : clipShots.map(shot => shot.id))}>{joinList.length === clipShots.length ? "Clear selection" : "Select all clips"}</button></Sheet> : null}
  </Workspace>;
}
