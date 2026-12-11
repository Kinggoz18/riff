"use client";

import Link from "next/link";
import { PromptCount } from "@/ui/prompt-count";
import { ConfirmDialog } from "@/ui/dialog";
import { MediaRange } from "../media-range";
import { AddToEdit } from "../add-to-edit";

import { isPlainKey } from "@/ui/hotkeys";
import { watchJobs } from "../job-polling";
import { recastPreviewWindow } from "./preview-window";
import { heldPieceChoice, recastProblem } from "./held-piece";

import {
  MOTION_GUIDE_HINTS,
  hasPhotorealFace,
  parseRolePick,
  planFaceRoute,
  outcomeLabel,
  progressCopy,
  RECAST_VIDEO_MODEL,
  RECAST_PROMPT_MAX,
  RECAST_SOURCE_MAX_BYTES,
  isRecastSourceType,
  type RecastMode,
  type RecastMotionGuide,
  type RecastReplaceRole,
  type RecastAudioExport,
  type RecastResult,
  type RecastSent,
  RECAST_PAIRING_RULE,
  recastDirectionRoom,
  recastRoomIssue,
  type ReferenceUse,
  formatPrice,
  recastUsesLine,
  recastModelOf,
  recastModesOf,
  missingKeyLine,
  recastLengthIssue,
  recastLengthLimits,
  recastLengthRange,
  RECAST_TRIM_IN_EDITOR_HINT,
  withoutEditorTrim,
  type RecastLengthLimits,
} from "@riff/core";
import { deployment } from "@/brand";
import { postUpload } from "@/ui/upload-file";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLedgerChange } from "@/ui/usage/usage-events";
import { Canvas, CanvasHeader, Dock, Inspector, InspectorSection, Workspace, useAppFrame } from "@/ui/kit";
import { Menu } from "@/ui/kit/menu";
import { ChevronIcon, CloseIcon } from "@/ui/nav-icons";
import { PriceLine } from "@/ui/price-line";
import { reviewEstimateNow, sameQuote, useEstimate, type EstimateQuery } from "@/ui/use-estimate";
import type { Estimate } from "@riff/core";
import { MediaActions } from "@/ui/media-actions";
import { MediaPreviewButton } from "@/ui/media-preview";
import { UploadStatus } from "@/ui/upload-status";
import { Picker } from "@/ui/references/picker";
import { QaBlock, type QaView } from "@/ui/qa/qa-block";
import { SourceTrim, cutSourceRange } from "./source-trim";
import { TrimInEditor } from "./trim-in-editor";
import { MediaSoundContext, PlayerControls, useHeldSound, useScreenSound } from "@/ui/player-controls";
import { RecastSentPanel } from "./sent-panel";
import { PairingDialog, type PairingRow } from "./pairing-dialog";
import { TailorButton } from "./tailor-button";
import { fetchAllPages } from "@/settings/fetch-pages";
import type { LibraryRow } from "@/ui/library/library-studio";
import type { AvatarRow } from "@/ui/library/avatars-studio";
import { useGuest } from "@/ui/guest";
import { FailureReport } from "@/ui/failure-report";
import { useBusy } from "@/ui/use-busy";
import { LOADING } from "@/ui/loading";

const SESSION_KEY = "riff.recast.session";
const FORM_KEY = "riff.recast.form";
const MODES: Array<{ id: RecastMode; label: string }> = [
  { id: "transfer", label: "Motion transfer" },
  { id: "swap", label: "Object swap" },
  { id: "restyle", label: "Restyle" },
];
const GUIDES: RecastMotionGuide[] = ["fast", "advanced", "advanced-face"];
const GUIDE_LABEL: Record<RecastMotionGuide, string> = {
  fast: "Fast",
  advanced: "Advanced",
  "advanced-face": "Advanced + face",
};
const REPLACE: Array<{ id: Exclude<RecastReplaceRole, null>; label: string }> = [
  { id: "character", label: "The character" },
  { id: "outfit", label: "The outfit" },
  { id: "product", label: "The product" },
];
type RecastJob = {
  id: string;
  displayName?: string;
  faceNote?: string | null;
  /** Who became whom, and the words and checks for each piece. */
  sent?: RecastSent | null;
  recovery?: { label: string; rejectedIds: string[] } | null;
  kind: "recast";
  status: "queued" | "running" | "succeeded" | "failed" | "cancelled";
  payload: {
    piecePlan?: import("@riff/core").VideoPieces;
    mode?: RecastMode;
    motionGuide?: RecastMotionGuide;
    sourceAssetId?: string;
    prompt?: string;
    quality?: string;
    durationSec?: number;
    references?: ReferenceUse[];
    draftSha256?: string | null;
  };
  progress: { fraction: number; label: string; etaSec: number | null } | null;
  result: RecastResult | null;
  error: { code?: string; message: string; hint: string } | null;
  createdAt: string;
  qa?: QaView | null;
};

type RefChip = { use: ReferenceUse; name: string; thumb: string | null };

type FormSnap = {
  mode: RecastMode;
  motionGuide: RecastMotionGuide;
  source: { assetId: string; name: string; durationSec: number; hasAudio?: boolean } | null;
  refs: RefChip[];
  replaceRole: Exclude<RecastReplaceRole, null>;
  audioExport: RecastAudioExport;
  prompt: string;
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

function savedAgo(iso: string): string {
  const sec = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  if (sec < 60) return `Saved ${sec} s ago`;
  return `Saved ${Math.max(1, Math.round(sec / 60))} min ago`;
}

function scoreDigits(n: number | null | undefined): string {
  if (n === null || n === undefined) return "—";
  return String(Math.max(0, Math.min(100, n))).padStart(2, "0");
}


export function RecastStudio({ canGenerate, referenceMax = 4, modelPromptMax = null, previewPick, lengths: givenLengths }: { canGenerate: boolean; referenceMax?: number; previewPick?: string; modelPromptMax?: number | null; /** The source lengths the Recast model takes (`recastSourceLimits`). */ lengths?: RecastLengthLimits }) {
  const frame = useAppFrame();
  // Every player on Recast starts muted and stays so until the person unmutes; that choice is remembered for Recast.
  const sound = useScreenSound("riff.recast.sound");
  const stageRef = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<RecastMode>("transfer");
  const [motionGuide, setMotionGuide] = useState<RecastMotionGuide>("fast");
  const [suggested, setSuggested] = useState<RecastMotionGuide | null>(null);
  const [uploading, setUploading] = useState<string | null>(null);
  const sourceUpload = useRef<AbortController | null>(null);
  useEffect(() => () => sourceUpload.current?.abort(), []);
  const [source, setSource] = useState<{ assetId: string; name: string; durationSec: number; hasAudio?: boolean } | null>(null);
  // A clip sent from the Editor (Recast this clip): its media is the source, and Add to edit puts the result right after it.
  const [fromClip, setFromClip] = useState<{ assetId: string; clipId: string } | null>(null);
  const [refs, setRefs] = useState<RefChip[]>([]);
  const [replaceRole, setReplaceRole] = useState<Exclude<RecastReplaceRole, null>>("character");
  const [audioExport, setAudioExport] = useState<RecastAudioExport>("voice");
  const [prompt, setPrompt] = useState("");
  const [pickerOpen, setPickerOpen] = useState(false);
  // The R key never spends at once: it asks first, with the price.
  const [keyAsk, setKeyAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [dropError, setDropError] = useState<string | null>(null);
  const [keepAsk, setKeepAsk] = useState(false);
  const [jobs, setJobs] = useState<RecastJob[]>([]);
  /** What this session of Recast has cost so far (reported where the provider said, else the listed-rate estimate). */
  const [spent, setSpent] = useState<{ microUsd: number; estimated: boolean } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [now, setNow] = useState(0);
  const [duration, setDuration] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);
  const sourceVideo = useRef<HTMLVideoElement>(null);
  const draftVideo = useRef<HTMLVideoElement>(null);
  const groupRef = useRef<string | null>(null);
  const lock = useRef(false);
  const [pairing, setPairing] = useState<{ key: string; rows: PairingRow[]; room: number | null } | null>(null);
  const [pairingAsk, setPairingAsk] = useState(false);
  const [pairingBusy, setPairingBusy] = useState(false);
  // Finding the people in the clip: `finding` when Let it rip waits on it (the row says so in place of the composer line);
  // `looking` when it runs by itself after an edit (a short note at the end of the composer line, which stays, Tailor and all).
  const [finding, setFinding] = useState(false);
  const [looking, setLooking] = useState(false);
  const findingRuns = useRef(0);
  /** A choice on the shown take (keep, use, score again, HD, export) while it is being sent, and why it was not saved. */
  const takeBusy = useBusy<"keep" | "use" | "score" | "hd" | "export">();
  const [takeError, setTakeError] = useState<string | null>(null);
  const pairingConfirmed = useRef<string | null>(null);
  const pairingTried = useRef<string | null>(null);
  const dispatching = useRef(false);
  const activeWork = useRef(false);
  const skipFormSave = useRef(true);

  const hasAvatars = refs.some(row => row.use.source.type === "avatar");
  useEffect(() => {
    if (!hasAvatars) return;
    setRefs(current => current.filter(row => row.use.source.type === "avatar").map(row => ({ ...row, use: { ...row.use, role: "identity" } })));
  }, [hasAvatars]);
  useEffect(() => {
    if (hasAvatars && mode === "restyle") setMode("transfer");
    if (hasAvatars) setReplaceRole("character");
  }, [hasAvatars, mode]);
  const promptHint = mode === "restyle"
    ? "Describe the colours, materials, and visual style to apply."
    : mode === "swap"
      ? `Describe the replacement ${replaceRole}.`
      : "Describe the new cast, setting, or look. The source supplies the motion.";
  const promptExample = mode === "restyle"
    ? "Soft watercolour washes, warm evening light, muted greens."
    : mode === "swap"
      ? replaceRole === "outfit" ? "A yellow raincoat with dark boots." : replaceRole === "product" ? "A red ceramic mug with a white handle." : "A paper boat skipper in a yellow raincoat."
      : "A paper boat skipper walking through a rainy street at dusk.";

  // The model this Recast runs on, as the page read it from Settings.
  const facePick = parseRolePick(previewPick ?? `replicate:${RECAST_VIDEO_MODEL}`);
  // The model's own record says what it carries out: the one-step model reads no mode and builds no motion guide, so neither
  // is offered on it.
  const oneStep = recastModelOf(facePick)?.direct === true;
  const lengths = givenLengths ?? recastLengthLimits(null, facePick);
  const lengthRange = recastLengthRange(lengths);
  const modes = MODES.filter(row => recastModesOf(facePick).includes(row.id) && (!hasAvatars || row.id !== "restyle"));
  const firstMode = modes[0]?.id;
  const modeOffered = modes.some(row => row.id === mode);
  useEffect(() => {
    if (firstMode && !modeOffered) setMode(firstMode);
  }, [firstMode, modeOffered]);
  const faceRoute = facePick && hasPhotorealFace(refs.map(row => row.use)) ? planFaceRoute({ provider: facePick.provider, id: facePick.id, role: "videoPreview", hasPhotorealFace: true }) : null;
  const job = jobs[0] ?? null;
  const working = jobs.some(row => row.status === "queued" || row.status === "running" || row.qa?.status === "running");
  activeWork.current = working;
  const result = job?.result ?? null;
  const draftAssetId = result?.assetId ?? null;
  const needsYou = result?.needsYou === true;
  const preview = recastPreviewWindow(result?.qualityHold, job?.payload.piecePlan, source?.durationSec ?? 0);
  const qaStatus = job?.qa?.status;
  const qaBlocksHd = Boolean(qaStatus && qaStatus !== "pass" && qaStatus !== "approved") || Boolean(result?.qualityWarnings?.length && qaStatus !== "approved");
  const draftComplete = job?.payload.sourceAssetId === source?.assetId && Boolean(source) && job?.status === "succeeded" && Boolean(result?.draftSha256) && !needsYou;
  const draftReady = draftComplete && !qaBlocksHd;
  // The price follows the settings, never the words being typed: a failed take with these settings is quoted as its redo. When
  // the words differ from that take's, Let it rip asks for the fresh price once before anything starts.
  const matchesFailed = job?.status === "failed" && job.payload.quality !== "export" && job.payload.sourceAssetId === source?.assetId && job.payload.mode === mode && job.payload.motionGuide === motionGuide && JSON.stringify(job.payload.references ?? []) === JSON.stringify(refs.map(row => row.use));
  // A refusal belongs to the inputs it was given for: changing the clip, the mode, the words or the cast clears it.
  const formKey = JSON.stringify([source?.assetId ?? null, mode, motionGuide, replaceRole, prompt.trim(), refs.map(row => row.use)]);
  useEffect(() => { setDropError(null); }, [formKey]);
  const jobMatchesForm = Boolean(job) && job!.payload.sourceAssetId === source?.assetId && job!.payload.prompt === prompt.trim() && job!.payload.mode === mode;
  const { visitor } = useGuest();
  const draftQuery: EstimateQuery = { kind: "recast", durationSec: source?.durationSec ?? 4, references: refs.map(row => row.use), sourceAssetId: source?.assetId, hasReferences: refs.length > 0, motionGuide, hasAudio: source?.hasAudio !== false };
  const fetchedDraftEstimate = useEstimate({ ...draftQuery, jobId: matchesFailed ? job.id : null });
  // A fresh price Let it rip found for new words holds for these inputs (the key is only compared here).
  const [freshQuote, setFreshQuote] = useState<{ key: string; estimate: Estimate } | null>(null);
  const draftEstimate = freshQuote?.key === formKey ? freshQuote.estimate : fetchedDraftEstimate;
  const hdEstimate = useEstimate({ jobId: job?.status === "succeeded" ? job.id : null, references: job?.payload.references ?? refs.map(row => row.use), sourceAssetId: job?.payload.sourceAssetId ?? source?.assetId, kind: "recast-hd", durationSec: job?.payload.durationSec ?? source?.durationSec ?? 4, motionGuide: job?.payload.motionGuide ?? motionGuide, hasReferences: (job?.payload.references ?? refs).length > 0, hasAudio: source?.hasAudio !== false, upscale: true });

  const refresh = useCallback(async () => {
    // A guest has no takes: the list is empty, never an error.
    if (visitor) { setLoading(false); setJobs([]); return [] as RecastJob[]; }
    const groupId = groupRef.current;
    if (!groupId) return;
    const res = await fetch(`/api/recast?groupId=${encodeURIComponent(groupId)}&limit=20`, { cache: "no-store" });
    if (!res.ok) {
      setError(true);
      setLoading(false);
      return;
    }
    const data = (await res.json()) as { items?: RecastJob[]; spent?: { microUsd: number; estimated: boolean } };
    setError(false);
    setLoading(false);
    setJobs(data.items ?? []);
    setSpent(data.spent ?? null);
    return data.items ?? [];
  }, [visitor]);
  // A cost recorded or settled after the takes finished still reaches Spent so far in Recast, as it reaches the header.
  useLedgerChange(refresh);

  useEffect(() => {
    groupRef.current = sessionId();
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const snap = readForm();
    if (snap.mode === "transfer" || snap.mode === "swap" || snap.mode === "restyle") setMode(snap.mode);
    if (snap.motionGuide === "fast" || snap.motionGuide === "advanced" || snap.motionGuide === "advanced-face") {
      setMotionGuide(snap.motionGuide);
    }
    if (snap.source && typeof snap.source.assetId === "string" && snap.source.assetId) setSource(snap.source);
    if (Array.isArray(snap.refs)) setRefs(snap.refs);
    if (snap.replaceRole === "character" || snap.replaceRole === "outfit" || snap.replaceRole === "product") {
      setReplaceRole(snap.replaceRole);
    }
    if (snap.audioExport === "voice" || snap.audioExport === "full") setAudioExport(snap.audioExport);
    if (typeof snap.prompt === "string") setPrompt(snap.prompt);
    const url = new URL(window.location.href);
    const clip = url.searchParams.get("clip");
    if (clip) {
      const durationSec = Number(url.searchParams.get("dur"));
      const name = url.searchParams.get("name") || "Clip";
      setSource({ assetId: clip, name, durationSec: Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 4 });
      const after = url.searchParams.get("after");
      if (after) setFromClip({ assetId: clip, clipId: after });
      // A clip trimmed in the Editor comes with its In and Out: that part is cut into a new clip (saved to Assets, nothing
      // spent) and becomes the source, so Recast gets what the Editor shows, not the whole file.
      const inMs = Number(url.searchParams.get("in")), outMs = Number(url.searchParams.get("out"));
      if (Number.isFinite(inMs) && Number.isFinite(outMs) && outMs > inMs && url.searchParams.has("out")) {
        const request = new AbortController(); sourceUpload.current = request;
        setUploading(`Cutting the trimmed part · ${name}`);
        const label = `${name} ${(inMs / 1000).toFixed(1)}–${(outMs / 1000).toFixed(1)} s`;
        void cutSourceRange({ assetId: clip, name: label, inSec: inMs / 1000, outSec: outMs / 1000, signal: request.signal })
          .then(cut => {
            if ("error" in cut) { setDropError(cut.error); return; }
            setSource({ assetId: cut.assetId, name: label, durationSec: (outMs - inMs) / 1000 });
            if (after) setFromClip({ assetId: cut.assetId, clipId: after });
          })
          .catch(() => { if (!request.signal.aborted) setDropError("The trimmed part could not be cut. Try again."); })
          .finally(() => { if (sourceUpload.current === request) sourceUpload.current = null; setUploading(null); });
      }
      for (const key of ["clip", "name", "dur", "after", "in", "out"]) url.searchParams.delete(key);
      window.history.replaceState(null, "", `${url.pathname}${url.search}`);
    }
  }, []);

  // A clip chosen from Editor or Assets does not say whether it has sound. Read it once, so a silent clip is not priced
  // with a voice split it will never get. Until the answer comes, the price keeps the split, as an upper bound.
  const sourceId = source?.assetId ?? null;
  const sourceSoundKnown = source?.hasAudio !== undefined;
  useEffect(() => {
    if (!sourceId || sourceSoundKnown) return;
    let live = true;
    void fetch(`/api/recast/source?assetId=${encodeURIComponent(sourceId)}`)
      .then(async res => (res.ok ? (await res.json()) as { assetId?: string; hasAudio?: boolean; guide?: RecastMotionGuide } : null))
      .then(facts => {
        if (!live || typeof facts?.hasAudio !== "boolean") return;
        setSource(current => (current && current.assetId === sourceId && current.hasAudio === undefined ? { ...current, hasAudio: facts.hasAudio } : current));
        // A clip chosen from Editor or Assets gets the motion guide an uploaded one would, so it is not left on Fast.
        if (facts.guide) { setMotionGuide(facts.guide); setSuggested(facts.guide); }
      })
      .catch(() => { /* The price keeps the voice split. */ });
    return () => { live = false; };
  }, [sourceId, sourceSoundKnown]);

  useEffect(() => {
    if (skipFormSave.current) {
      skipFormSave.current = false;
      return;
    }
    try {
      const snap: FormSnap = { mode, motionGuide, source, refs, replaceRole, audioExport, prompt };
      sessionStorage.setItem(FORM_KEY, JSON.stringify(snap));
    } catch {
      /* quota */
    }
  }, [mode, motionGuide, source, refs, replaceRole, audioExport, prompt]);

  useEffect(() => watchJobs({ initial: jobs, read: refresh, visible: () => document.visibilityState !== "hidden" }), [jobs, refresh]);

  const enqueue = useCallback(
    async (body: Record<string, unknown>) => {
      if (dispatching.current || activeWork.current || loading) return null;
      if (!source) {
        setDropError("Add a source clip.");
        return null;
      }
      dispatching.current = true; setBusy(true);
      try {
      const groupId = groupRef.current ?? sessionId();
      groupRef.current = groupId;
      const res = await fetch("/api/recast", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode,
          motionGuide,
          sourceAssetId: source.assetId,
          references: refs.map((row) => row.use),
          prompt: prompt.trim(),
          replaceRole: mode === "swap" ? replaceRole : null,
          audioExport,
          durationSec: source.durationSec,
          groupId,
          ...body,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as RecastJob & { message?: string; hint?: string };
      if (!res.ok) {
        // A refusal that sends the clip to the Editor keeps that sentence, so the line can offer the Editor.
        setDropError(data.hint?.includes(RECAST_TRIM_IN_EDITOR_HINT) ? `${data.message ?? "The job could not be started."} ${RECAST_TRIM_IN_EDITOR_HINT}` : data.message ?? "The job could not be started.");
        return null;
      }
      setDropError(null);
      activeWork.current = true;
      setJobs((prev) => [data, ...prev.filter((row) => row.id !== data.id)]);
      return data;
      } catch { setDropError("The request could not be started. Check the job list before trying again."); return null; }
      finally { dispatching.current = false; setBusy(false); }
    },
    [audioExport, mode, motionGuide, prompt, refs, replaceRole, source, loading],
  );

  // The Recast model's own limit, less the room Recast adds around the direction: the mode line, the lines it always sends, and a
  // reserve for each reference's look line and legend entry. Recast's own 4000 applies when the model lists no limit.
  // Who becomes whom and the room for the direction come from one look at the clip, before the take starts and
  // before anything is paid for: the people and cuts are found, each person is paired with a character, and Riff's own
  // words for every piece are counted. Riff's words come first and in full, so the direction gets what is left.
  const identityRefs = refs.filter(row => row.use.role === "identity");
  const needsPairing = identityRefs.length > 1 && mode !== "restyle";
  const flightKeyOf = (assetId: string | null, cast: RefChip[]) => JSON.stringify([assetId, cast.map(row => `${row.use.role}:${row.use.source.type}:${row.use.source.id}`), mode, mode === "swap" ? replaceRole : null, motionGuide]);
  const flightKey = flightKeyOf(source?.assetId ?? null, refs);
  // The pairing depends only on the clip and the order of the characters, so one answer covers a change of mode or guide.
  const pairingKey = JSON.stringify([source?.assetId ?? null, identityRefs.map(row => `${row.use.source.type}:${row.use.source.id}`)]);
  const flight = pairing?.key === flightKey ? pairing : null;
  // Until the clip has been looked at, the most a direction can get: the model's limit less the lines Riff always adds.
  const roomGuess = recastDirectionRoom(modelPromptMax ?? RECAST_PROMPT_MAX, { cast: identityRefs.map(row => row.name), others: refs.length - identityRefs.length, mode, replaceRole: mode === "swap" ? replaceRole : null, motionGuide });
  const room = flight?.room ?? null;
  const promptCap = Math.max(0, Math.min(RECAST_PROMPT_MAX, room ?? roomGuess));
  const roomIssue = room === null ? null : recastRoomIssue(room, prompt.trim().length);
  // The source's length against the model's own (`recastSourceLimits`); a clip it does not take offers the Editor to trim it.
  const lengthIssue = source ? recastLengthIssue(source.durationSec, lengths) : null;
  const lengthText = lengthIssue ? lengthIssue.kind === "long" ? lengthIssue.message : `${lengthIssue.message} ${lengthIssue.hint}` : null;
  const inputIssue = roomIssue ? `${roomIssue.message} ${roomIssue.hint}` : prompt.length > promptCap ? `The direction is ${prompt.length - promptCap} characters over the limit. Shorten it.` : !source ? "Add a source clip." : lengthText ? lengthText : (mode === "transfer" || mode === "restyle") && refs.length === 0 ? "Add a reference or an avatar." : null;
  // A direction longer than its room can be tailored to fit: only then, and only when the clip itself leaves room.
  // Shown as soon as the direction is over the first figure, without waiting for the clip to be looked at: Tailor works out
  // the exact room itself when it runs. Not shown when the clip is known to leave no room at all, nor on a one-step model,
  // which writes its own request and has no room to tailor (the server refuses it).
  const tailorable = !oneStep && Boolean(source) && canGenerate && (room === null || room > 0) && prompt.trim().length > promptCap;
  const enabled = canGenerate && Boolean(draftEstimate) && !draftEstimate?.reviewError && !working && !loading && !busy && !uploading && !pickerOpen && !inputIssue;

  const loadPairing = useCallback(async (assetId: string, cast: RefChip[]) => {
    const failed = { ok: false as const, message: "Riff could not look at your clip. Try again." };
    try {
      const res = await fetch("/api/recast/pairing", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sourceAssetId: assetId, references: cast.map(row => row.use), mode, replaceRole: mode === "swap" ? replaceRole : null, motionGuide }) });
      const data = (await res.json().catch(() => ({}))) as { rows?: PairingRow[]; room?: number | null; message?: string };
      if (!res.ok || !Array.isArray(data.rows)) return data.message ? { ok: false as const, message: data.message } : failed;
      const room = typeof data.room === "number" ? data.room : null;
      setPairing({ key: flightKeyOf(assetId, cast), rows: data.rows, room });
      return { ok: true as const, room };
    } catch { return failed; }
  }, [mode, replaceRole, motionGuide]);
  // Said while it runs: in place of the composer line when Let it rip waits on it, beside it when it runs by itself.
  const findPeople = useCallback(async (assetId: string, cast: RefChip[], by: "rip" | "self") => {
    findingRuns.current += 1;
    if (by === "rip") setFinding(true); else setLooking(true);
    try { return await loadPairing(assetId, cast); }
    finally {
      findingRuns.current -= 1;
      if (by === "rip") setFinding(false);
      if (findingRuns.current === 0) { setFinding(false); setLooking(false); }
    }
  }, [loadPairing]);
  // The clip is looked at while the person is still writing, so the counter is exact and the question opens at once.
  useEffect(() => {
    if (!source || !canGenerate || refs.length === 0 || working || busy || pairingAsk || pairingBusy || flight || pairingTried.current === flightKey) return;
    const timer = setTimeout(() => { pairingTried.current = flightKey; void findPeople(source.assetId, refs, "self"); }, 800);
    return () => clearTimeout(timer);
  }, [source, canGenerate, refs, working, busy, pairingAsk, pairingBusy, flight, flightKey, findPeople]);

  const start = useCallback(async (confirmed: boolean) => {
    if (lock.current || !enabled) return;
    lock.current = true;
    setBusy(true);
    try {
      if (source && refs.length > 0 && !flight) {
        const got = await findPeople(source.assetId, refs, "rip");
        if (!got.ok) { setDropError(got.message); return; }
        // The exact room is known only now: a direction it has no room for stops here, before the take is queued.
        const issue = got.room === null ? null : recastRoomIssue(got.room, prompt.trim().length);
        if (issue) return;
      }
      // New words on a failed take's settings: the take starts fresh, so its price is asked for now, once, and shown if it differs.
      if (matchesFailed && job.payload.prompt !== prompt.trim()) {
        const fresh = await reviewEstimateNow(draftQuery);
        if (fresh.reviewError) { setDropError(fresh.reviewError); return; }
        if (!sameQuote(draftEstimate, fresh)) { setFreshQuote({ key: formKey, estimate: fresh }); setDropError("The cost changed. Review the updated estimate, then Let it rip."); return; }
      }
      if (needsPairing && !confirmed && pairingConfirmed.current !== pairingKey) { setPairingAsk(true); return; }
      await enqueue({ quality: "draft" });
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }, [enabled, enqueue, needsPairing, source, flight, pairingKey, findPeople, refs, prompt, matchesFailed, job, draftQuery, draftEstimate, formKey]);
  const submit = useCallback(() => start(false), [start]);
  const swapCast = useCallback(async (a: number, b: number) => {
    if (!source) return;
    const at = refs.map((row, index) => (row.use.role === "identity" ? index : -1)).filter(index => index >= 0);
    const next = [...refs];
    [next[at[a]!], next[at[b]!]] = [next[at[b]!]!, next[at[a]!]!];
    setRefs(next); setPairingBusy(true);
    const got = await loadPairing(source.assetId, next);
    setPairingBusy(false);
    if (!got.ok) { setPairingAsk(false); setDropError(got.message); }
  }, [refs, source, loadPairing]);

  const runHd = useCallback(async () => {
    if (!draftReady || !result?.draftSha256 || !canGenerate || busy || sourceUpload.current) return;
    await enqueue({ quality: "final", draftSha256: result.draftSha256 });
  }, [draftReady, enqueue, result?.draftSha256, canGenerate, busy]);

  const runExport = useCallback(async () => {
    if (!draftComplete || !result?.draftSha256) return;
    await enqueue({ quality: "export", draftSha256: result.draftSha256 });
  }, [draftComplete, enqueue, result?.draftSha256]);

  const heldChoice = needsYou ? heldPieceChoice(result?.qualityHold, job?.payload.piecePlan, draftEstimate) : null;
  // Said on the take for as long as it is the take shown, HD included: a kept piece is never passed off as checked.
  const keptPieces = [...new Set((result?.qualityWarnings ?? []).filter(warning => warning.accepted && warning.pieceIndex !== null).map(warning => (job?.payload.piecePlan?.pieces.findIndex(piece => piece.index === warning.pieceIndex) ?? warning.pieceIndex!) + 1))].sort((a, b) => a - b);
  // A length the composer line already says (with its Editor link) is not said twice.
  const problem = recastProblem({ dropError, reviewError: lengthIssue ? null : draftEstimate?.reviewError ?? null, jobError: job?.error ?? null, jobMatchesForm, loadFailed: Boolean(error) });

  const reshoot = useCallback(() => {
    if (job?.error?.code === "likeness_rejected") {
      return;
    }
    if ((job?.status === "failed" || (job?.status === "succeeded" && (job.result?.qualityHold || job.result?.qualityWarnings?.length))) && job.payload.quality !== "export" && job.payload.piecePlan) { void enqueue({ reshoot: job.id }); return; }
    void submit();
  }, [submit, enqueue, job]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector?.("dialog[open]") || (e.target as HTMLElement | null)?.closest?.("[data-media-actions]")) return;
      if (pickerOpen) return;
      const target = e.target as HTMLElement | null;
      const typing = Boolean(target && (target.tagName === "TEXTAREA" || target.tagName === "INPUT" || target.isContentEditable));
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        void submit();
        return;
      }
      if (isPlainKey(e, " ") && !typing) {
        e.preventDefault();
        setPlaying((on) => !on);
        return;
      }
      if (isPlainKey(e, "r") && !typing) {
        e.preventDefault();
        if (enabled || job) setKeyAsk(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pickerOpen, submit, enabled, job]);

  useEffect(() => {
    setPlaying(false);
    setNow(0);
    setDuration(preview.durationSec);
    if (sourceVideo.current && preview.startSec !== null) sourceVideo.current.currentTime = preview.startSec;
    if (draftVideo.current) draftVideo.current.currentTime = 0;
  }, [draftAssetId, source?.assetId, preview.startSec, preview.durationSec]);

  useEffect(() => {
    const src = sourceVideo.current;
    const draft = draftVideo.current;
    if (src) {
      if (playing && preview.startSec !== null) {
        const end = preview.startSec + preview.durationSec;
        if (src.currentTime < preview.startSec || src.currentTime >= end - 0.02) {
          src.currentTime = preview.startSec;
          if (draft) draft.currentTime = 0;
        }
        void src.play().catch(() => setPlaying(false));
      }
      else src.pause();
    }
    if (draft) {
      if (playing) void draft.play().catch(() => undefined);
      else draft.pause();
    }
  }, [playing, draftAssetId, source, preview.startSec, preview.durationSec]);

  function onTime() {
    const src = sourceVideo.current;
    const draft = draftVideo.current;
    if (preview.partial && preview.startSec === null) {
      setNow(draft?.currentTime ?? 0);
      setDuration(preview.durationSec || (Number.isFinite(draft?.duration) ? draft!.duration : 0));
      return;
    }
    if (!src) return;
    const start = preview.startSec ?? 0;
    if (src.currentTime < start) src.currentTime = start;
    if (preview.partial && src.currentTime > start + preview.durationSec) src.currentTime = start + preview.durationSec;
    const localTime = Math.max(0, src.currentTime - start);
    const clipDuration = preview.partial ? preview.durationSec : src.duration;
    setNow(Number.isFinite(clipDuration) ? Math.min(localTime, clipDuration) : localTime);
    if (Number.isFinite(clipDuration)) setDuration(clipDuration);
    if (preview.partial && localTime >= preview.durationSec - 0.02) setPlaying(false);
    if (draft && Math.abs(draft.currentTime - localTime) > 0.1) {
      draft.currentTime = Math.min(localTime, Number.isFinite(draft.duration) ? draft.duration : localTime);
    }
  }

  async function onFile(file: File | null) {
    if (!file || sourceUpload.current || busy || working) return;
    if (!isRecastSourceType(file.type) || file.size > RECAST_SOURCE_MAX_BYTES) { setDropError("Use an MP4, WebM, or QuickTime clip."); return; }
    const request = new AbortController(); sourceUpload.current = request;
    setUploading(`Uploading and checking one source clip · ${file.name}`); setDropError(null);
    try {
      const res = await postUpload(file, { recastSource: true, signal: request.signal });
      const data = (await res.json().catch(() => ({}))) as { assetId?: string; durationSec?: number; hasAudio?: boolean; guide?: RecastMotionGuide; message?: string };
      if (request.signal.aborted) return;
      if (!res.ok || !data.assetId) { setDropError(data.message ?? "The source clip could not be saved. Try again."); return; }
      setPlaying(false); setNow(0); setDuration(data.durationSec ?? 4);
      setSource({ assetId: data.assetId, name: file.name.replace(/\.[^.]+$/, "") || "Recast", durationSec: data.durationSec ?? 4, hasAudio: data.hasAudio });
      if (data.guide) { setMotionGuide(data.guide); setSuggested(data.guide); }
    } catch { if (!request.signal.aborted) setDropError("The source upload failed. Check your connection and try again."); }
    finally { sourceUpload.current = null; setUploading(null); }
  }

  // A choice on the take is said on its button while it is sent; one that does not save says so under the buttons.
  useEffect(() => { setTakeError(null); }, [job?.id]);
  function decide(key: "keep" | "use" | "score", action: "keep-take" | "use-take" | "score-again") {
    const jobId = job?.id;
    if (!jobId) return;
    void takeBusy.run(key, async () => {
      setTakeError(null);
      try {
        const res = await fetch(`/api/jobs/${jobId}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }) });
        if (!res.ok) {
          const data = (await res.json().catch(() => ({}))) as { message?: string };
          setTakeError(data.message ?? "That could not be saved. Try again.");
        }
      } catch { setTakeError("That could not be saved. Check your connection and try again."); }
      await refresh().catch(() => undefined);
    });
  }


  const progressText = working && job
    ? job.status === "queued"
      ? outcomeLabel("queued")
      : progressCopy({ kind: "recast", quality: job.payload.quality, etaSec: job.progress?.etaSec })
    : finding ? "Finding the people in your clip…" : null;
  const fraction = job?.progress?.fraction ?? (working ? 0.08 : 0);
  const qa = job?.qa ?? null;
  const overall =
    qa?.identity !== null && qa?.identity !== undefined && qa.style !== null && qa.style !== undefined
      ? Math.round((qa.identity + qa.style) / 2)
      : null;

  // A draft is only shown beside the source it was made from; a new source starts with an empty Draft panel.
  const pairedDraft = job && source && job.payload.sourceAssetId === source.assetId ? draftAssetId : null;
  // Beside a draft, the draft's sound plays and the source stays silent, so one soundtrack is heard; alone, the source's.
  useHeldSound(sourceVideo, sound, !pairedDraft, source?.assetId);
  useHeldSound(draftVideo, sound, true, pairedDraft);
  /** Move both players to a point of the shown span, as the scrub bar under them is dragged. */
  const seekStage = (sec: number) => {
    const src = sourceVideo.current, draft = draftVideo.current;
    if (preview.partial && preview.startSec === null) { if (draft) draft.currentTime = sec; setNow(sec); return; }
    if (src) src.currentTime = (preview.startSec ?? 0) + sec;
    if (draft) draft.currentTime = Number.isFinite(draft.duration) ? Math.min(sec, draft.duration) : sec;
    setNow(sec);
  };
  // A draft made in this visit opens Review once it is ready. A draft already there when the page opened leaves Settings in view.
  const reviewedJob = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (loading) return;
    if (reviewedJob.current === undefined) { reviewedJob.current = job?.id ?? null; return; }
    if (!pairedDraft || job?.status !== "succeeded" || reviewedJob.current === job.id) return;
    reviewedJob.current = job.id;
    frame.update({ inspector: true, tab: "review" });
  }, [loading, pairedDraft, job?.id, job?.status, frame]);
  const castGroups = groupCast(refs);
  const groupOf = (row: RefChip) => castGroups.find(group => group.rows.includes(row))?.label ?? "Cast";
  const settings = <>
    {modes.length > 1 ? <InspectorSection label="Mode" summary={MODES.find(row => row.id === mode)?.label} open>
      <div className="kit-text-tabs" role="tablist" aria-label="Mode">
        {modes.map((row) => (
          <button key={row.id} type="button" role="tab" aria-selected={mode === row.id} onClick={() => setMode(row.id)}>{row.label}</button>
        ))}
      </div>
      <p className="field-note">{mode === "transfer" ? "Keep the scene and motion. Use your references for the cast." : mode === "swap" ? "Choose which part of the source to replace." : "Change the visual treatment while keeping the performance."}</p>
      {mode === "swap" ? (
        <div>
          <p className="label field-label">Replace</p>
          <div className="camera-scroller">
            {REPLACE.filter(row => !hasAvatars || row.id === "character").map((row) => (
              <button key={row.id} type="button" className={replaceRole === row.id ? "camera-chip camera-chip-on cut-sm text-xs" : "camera-chip cut-sm text-xs"} aria-pressed={replaceRole === row.id} onClick={() => setReplaceRole(row.id)}>{row.label}</button>
            ))}
          </div>
        </div>
      ) : null}
      {refs.filter(row => row.use.role === "identity").length > 1 && mode !== "restyle" ? <p className="field-note" data-recast-pairing-rule="">{RECAST_PAIRING_RULE}</p> : null}
    </InspectorSection> : refs.filter(row => row.use.role === "identity").length > 1 ? <p className="field-note" data-recast-pairing-rule="">{RECAST_PAIRING_RULE}</p> : null}
    <InspectorSection label="Source" summary={source ? source.name : "None"} open={!source}>
      {source ? (
        <SourceTrim source={source} lengths={lengths} disabled={Boolean(uploading) || busy || working} onTrimmed={next => { setPlaying(false); setNow(0); setDuration(next.durationSec); setSource(next); }} />
      ) : <p className="field-note">Add a source clip of {lengthRange}. Its motion and timing drive the recast.</p>}
      <UploadStatus message={uploading} />
      {uploading ? <button type="button" className="btn-outline cut label min-h-11 self-start px-3 text-xs" onClick={() => sourceUpload.current?.abort()}>Cancel upload</button> : <div className="flex flex-wrap gap-2">
        {source ? <MediaPreviewButton assetId={source.assetId} kind="video" name={source.name} onOpen={() => setPlaying(false)} /> : null}
        <button type="button" className="btn-outline cut label min-h-11 px-3 text-xs" disabled={busy || working} onClick={() => fileRef.current?.click()}>{source ? "Replace source" : "Add source"}</button>
        {source ? <button type="button" className="btn-quiet btn-quiet-danger" disabled={busy || working} onClick={() => { setPlaying(false); setSource(null); setDuration(0); setNow(0); }}>Remove source</button> : null}
      </div>}
    </InspectorSection>
    <InspectorSection label="Audio" summary={audioExport === "full" ? "Full original audio" : "Original voice only"}>
      <fieldset className="flex flex-col gap-2">
        <legend className="sr-only">Audio</legend>
        <label className="flex min-h-11 cursor-pointer items-center gap-3"><input type="radio" name="audio-export" checked={audioExport === "voice"} onChange={() => setAudioExport("voice")} className="h-4 w-4 accent-[var(--hot)]" /><span>Original voice only</span></label>
        <label className="flex min-h-11 cursor-pointer items-center gap-3"><input type="radio" name="audio-export" checked={audioExport === "full"} onChange={() => setAudioExport("full")} className="h-4 w-4 accent-[var(--hot)]" /><span>Full original audio</span></label>
      </fieldset>
    </InspectorSection>
  </>;
  const review = pairedDraft ? <div className="recast-review">
    <div>
      <p className="label field-label">Quality</p>
      {qa && qa.identity !== null && qa.style !== null ? (
        <div className="flex flex-wrap items-center gap-3">
          <span className="badge-volt cut-sm label px-2 py-1 font-mono text-sm">{scoreDigits(overall)}</span>
          <p className="font-mono text-xs text-muted">Identity {scoreDigits(qa.identity)} · Style {scoreDigits(qa.style)}{qa.motion !== null ? ` · Motion ${scoreDigits(qa.motion)}` : ""}</p>
        </div>
      ) : <p className="field-note">Scores land after a draft with identity references.</p>}
    </div>
    {qa ? (
      <QaBlock
        qa={{ ...qa, reason: qa.status !== "approved" ? Array.from(new Set(result?.qualityWarnings?.map(warning => warning.message) ?? [])).join(" ") : undefined }}
        reshootDisabled={!enabled}
        busy={takeBusy.busy}
        onKeep={() => decide("keep", "keep-take")}
        onUse={() => decide("use", "use-take")}
        onReshoot={reshoot}
        onScoreAgain={() => decide("score", "score-again")}
      />
    ) : null}
    {takeError ? <p role="alert" data-recast-take-error=""><span className="text-blood-text">{takeError}</span> <button type="button" className="text-link" onClick={() => setTakeError(null)}>Dismiss</button></p> : null}
    <div className="flex flex-wrap items-center gap-3">
      <button type="button" className="btn-outline cut label inline-flex min-h-11 items-center px-4 text-xs" disabled={!draftReady || working || !canGenerate || busy || Boolean(uploading) || Boolean(takeBusy.busy)} aria-busy={takeBusy.busy === "hd" || undefined} onClick={() => void takeBusy.run("hd", runHd)}>{takeBusy.busy === "hd" ? "Starting…" : "Make it HD"}</button>
      <button type="button" className="btn-outline cut label inline-flex min-h-11 items-center px-4 text-xs" disabled={!draftComplete || busy || working || Boolean(takeBusy.busy)} aria-busy={takeBusy.busy === "export" || undefined} onClick={() => void takeBusy.run("export", runExport)}>{takeBusy.busy === "export" ? "Starting…" : "Export"}</button>
      <PriceLine estimate={hdEstimate} />
    </div>
    <div className="flex flex-wrap items-center gap-2">
      <a className="btn-quiet" href={`/api/media/${pairedDraft}?download=1`}>Download</a>
      {job?.status === "succeeded" ? <AddToEdit key={job.id} jobId={job.id} afterClipId={fromClip && job.payload.sourceAssetId === fromClip.assetId ? fromClip.clipId : undefined} /> : null}
      <MediaActions key={pairedDraft} assetId={pairedDraft} kind="video" initialName={job?.displayName ?? source?.name ?? "Recast"} onRenamed={name => setJobs(current => current.map(row => row.id === job?.id ? { ...row, displayName: name } : row))} />
    </div>
  </div> : <p className="text-muted">{source ? "Make a draft to review it here." : "Add a source clip to start."}</p>;

  return (
    <MediaSoundContext.Provider value={sound}>
    <Workspace className="recast-kit">
      <CanvasHeader title="Recast" actions={source && job ? <span className="kit-status">{source.name} · {savedAgo(job.createdAt)}</span> : null} />
      <input ref={fileRef} type="file" accept="video/mp4,video/webm,video/quicktime" className="sr-only" tabIndex={-1} aria-hidden onChange={(e) => { void onFile(e.target.files?.[0] ?? null); e.target.value = ""; }} />
      <Canvas className="recast-canvas" label="Source and draft">
        <div ref={stageRef} className="recast-stage">
          <figure className="recast-panel">
            <figcaption className="label">Source</figcaption>
            {source ? (
              <video ref={sourceVideo} aria-label="Source clip" src={`/api/media/${source.assetId}`} className="recast-media" playsInline muted preload="auto" onTimeUpdate={onTime} onLoadedMetadata={onTime} onEnded={() => setPlaying(false)} />
            ) : (
              <button type="button" disabled={Boolean(uploading) || busy || working} className="recast-drop cut-sm" onClick={() => fileRef.current?.click()}>
                <span className="label">{uploading ? "Uploading source…" : "Add a source clip"}</span>
                <span className="field-note">MP4, WebM or MOV, {lengthRange}. Its motion and timing drive the recast.</span>
              </button>
            )}
          </figure>
          <figure className="recast-panel">
            <figcaption className="label">{preview.partial && pairedDraft ? "Partial take" : "Draft"}</figcaption>
            {pairedDraft ? (
              <video ref={draftVideo} aria-label={preview.partial ? "Partial take" : "Draft clip"} src={`/api/media/${pairedDraft}`} className="recast-media" playsInline muted preload="auto" onTimeUpdate={preview.startSec === null ? onTime : undefined} onLoadedMetadata={onTime} onEnded={() => setPlaying(false)} />
            ) : (
              <div className="recast-empty"><p className="text-muted">{loading ? "Loading…" : source ? "The recast plays here, beside the source." : "Add a source clip to start."}</p></div>
            )}
          </figure>
        </div>
        {source ? <div className="recast-transport">
          <PlayerControls label={pairedDraft ? "Source and draft" : "Source clip"} playing={playing} onPlaying={setPlaying} now={now} duration={duration || source?.durationSec || 0} onSeek={seekStage} sound={sound}
            fullscreen={{ target: () => stageRef.current, video: () => draftVideo.current ?? sourceVideo.current }} />
        </div> : null}
        {pairedDraft ? <MediaRange partial={preview.partial} startSec={preview.startSec} durationSec={preview.durationSec} /> : null}
        <div className="recast-notes">
          {[...new Set([working ? null : draftEstimate?.review?.faceNote ?? faceRoute?.note, job?.faceNote].filter((note): note is string => Boolean(note)))].map(note => <p key={note} className="font-mono text-xs text-muted" data-recast-model-note="">{note}</p>)}
          {job?.status === "failed" && job.error?.code === "likeness_rejected" ? <p className="text-muted">{recastUsesLine(deployment, facePick)}Change the cast stills or the direction before another take. <button type="button" className="text-link" onClick={() => { document.getElementById("recast-prompt")?.focus(); }}>Edit inputs</button></p> : null}
          {needsYou && result?.qualityHold ? (
            <div className="flex flex-col gap-3" role="status">
              <p><span>{result.qualityHold.message}</span> <span className="text-muted">{result.qualityHold.hint} This preview is the finished piece, not a complete draft.</span></p>
              <div className="flex flex-wrap gap-3">
                <button type="button" className="btn-outline cut label min-h-11 self-start px-4 text-xs" disabled={busy || working} onClick={() => setKeyAsk(true)}>Reshoot</button>
                {heldChoice ? <button type="button" className="btn-outline cut label min-h-11 self-start px-4 text-xs" data-continue-anyway="" disabled={busy || working} onClick={() => setKeepAsk(true)}>Continue anyway</button> : null}
              </div>
            </div>
          ) : null}
          {keptPieces.length ? <p className="text-muted" role="status" data-kept-below-minimum="">{keptPieces.length === 1 ? `Piece ${keptPieces[0]} was` : `Pieces ${keptPieces.join(", ")} were`} kept below the minimum score on your word. Reshoot the take if a kept piece shows the wrong person or look.</p> : null}
          {problem ? <p role="alert" data-recast-problem={problem.from}><span className="text-blood-text">{withoutEditorTrim(problem.message)}</span>{problem.hint && withoutEditorTrim(problem.hint) ? <> <span className="text-muted">{withoutEditorTrim(problem.hint)}</span></> : null}{source && [problem.message, problem.hint ?? ""].some(text => text.includes(RECAST_TRIM_IN_EDITOR_HINT)) ? <> <TrimInEditor assetId={problem.from === "take" && job?.payload.sourceAssetId ? job.payload.sourceAssetId : source.assetId} fromClip={fromClip} /></> : null}{problem.from === "start" ? <> <button type="button" className="text-link" onClick={() => setDropError(null)}>Dismiss</button></> : null}</p> : null}
          {problem?.from === "take" && job?.status === "failed" ? <FailureReport jobId={job.id} /> : null}
          {draftEstimate?.review?.settingsNote ? <p className="font-mono text-xs text-muted">{draftEstimate.review.settingsNote}</p> : null}
          {job ? <RecastSentPanel sent={job.sent} /> : null}
        </div>
      </Canvas>
      <Dock variant="composer" className="recast-dock">
        <div className="recast-composer">
          {oneStep ? null : <Menu label="Motion guide" align="start" groups={[{ items: GUIDES.map(id => ({ label: GUIDE_LABEL[id], hint: suggested === id ? `Suggested · ${MOTION_GUIDE_HINTS[id]}` : MOTION_GUIDE_HINTS[id], checked: motionGuide === id, onSelect: () => setMotionGuide(id) })) }]}
            trigger={props => <button {...props} type="button" className="kit-plan-chip recast-guide" aria-label={`Motion guide, ${GUIDE_LABEL[motionGuide]}${suggested === motionGuide ? ", suggested" : ""}`}>{GUIDE_LABEL[motionGuide]}{suggested === motionGuide ? <span className="recast-suggested">Suggested</span> : null}<ChevronIcon /></button>} />}
          <ul className="recast-cast" aria-label="Cast">
            {refs.map(row => (
              <li key={`${row.use.source.type}:${row.use.source.id}`} className="recast-cast-chip" title={`${groupOf(row)} · ${row.name}`}>
                {row.thumb ? <img src={row.thumb} alt="" width={28} height={28} /> : <span className="recast-cast-blank" aria-hidden="true">{row.name.slice(0, 2)}</span>}
                <span className="recast-cast-name">{row.name}<span className="recast-cast-kind">{groupOf(row)}</span></span>
                <button type="button" className="kit-icon recast-cast-remove" aria-label={`Remove ${row.name}`} title={`Remove ${row.name}`} disabled={busy || working} onClick={() => setRefs(prev => prev.filter(ref => ref !== row))}><CloseIcon size={14} /></button>
              </li>
            ))}
            <li><button type="button" className="kit-icon" aria-label={refs.length >= referenceMax ? `Cast is full at ${referenceMax}` : "Add cast, products or outfits"} title={refs.length >= referenceMax ? `Cast is full at ${referenceMax}` : "Add cast, products or outfits"} disabled={busy || working || refs.length >= referenceMax} onClick={() => setPickerOpen(true)}>+</button></li>
          </ul>
          <div className="recast-direction">
            <label htmlFor="recast-prompt" className="sr-only">Prompt</label>
            <textarea id="recast-prompt" value={prompt} onChange={(e) => setPrompt(e.target.value)} className="recast-prompt-input font-mono" rows={1} placeholder={promptExample} aria-describedby="recast-prompt-help recast-prompt-count" />
            <p id="recast-prompt-help" className="sr-only">{promptHint} Leave blank to use the source description.</p>
          </div>
          <div className="recast-go">
            {spent && spent.microUsd > 0 ? <p className="font-mono text-xs text-muted" data-recast-spent="">Spent so far in Recast: ${(spent.microUsd / 1_000_000).toFixed(2)}{spent.estimated ? " (estimated)" : ""}</p> : null}
            <PriceLine estimate={draftEstimate} />
            <button type="button" className="btn-primary cut label inline-flex min-h-11 items-center gap-2 px-6" disabled={!enabled} onClick={() => void submit()}>{busy || working ? "Working…" : "Let it rip"}</button>
          </div>
        </div>
        <div className="recast-dock-line">
          {progressText ? <><p className="font-mono text-xs text-muted" role={working ? undefined : "status"}>{progressText}</p><div className="progress-track">{working ? <div className="progress-fill" style={{ width: `${Math.round(fraction * 100)}%` }} /> : <div className={LOADING.animated ? "loading-bar-fill" : "progress-fill"} />}</div></>
            : <p className="text-xs text-muted" role="status"><PromptCount id="recast-prompt-count" length={prompt.length} cap={promptCap} from={modelPromptMax ? "model" : "riff"} />{!canGenerate ? deployment.providerNames === "hidden" ? <>{missingKeyLine(deployment, facePick?.provider ?? "replicate").message}</> : <>Add a {facePick?.provider === "fal" ? "fal" : "Replicate"} key to make recasts. <Link className="text-link" href="/settings/keys">Add a key</Link></> : inputIssue ? <>{inputIssue}{tailorable ? <> <TailorButton prompt={prompt} room={room} disabled={busy || working} onAccept={next => setPrompt(next)} body={{ sourceAssetId: source!.assetId, references: refs.map(row => row.use), mode, replaceRole: mode === "swap" ? replaceRole : null, motionGuide, groupId: groupRef.current ?? undefined }} /></> : null}{lengthIssue && source && inputIssue === lengthText ? <> <TrimInEditor assetId={source.assetId} fromClip={fromClip} short={lengthIssue.kind === "short"} /></> : null}</> : (canGenerate && source && !draftEstimate ? null : job ? outcomeLabel(job.status, needsYou) : hasAvatars ? "Avatars keep their saved look. Remove them to add products or outfits." : "")}{looking ? <span data-recast-looking=""> · Finding the people in your clip…</span> : null}</p>}
        </div>
      </Dock>
      <Inspector name="Recast" availableTabs={["settings", "review"]} settings={settings} review={review} />
      {pickerOpen ? (
        <Picker
          open={pickerOpen}
          modelCap={referenceMax}
          initial={refs.map((row) => row.use)}
          onUse={(next) => {
            setRefs(next.map(use => {
              const previous = refs.find(row => row.use.source.type === use.source.type && row.use.source.id === use.source.id);
              const clamped = use.role === "identity" ? { ...use, strength: 1 } : use;
              return { use: clamped, name: previous?.name ?? (use.source.type === "asset" ? "Upload" : "Reference"), thumb: previous?.thumb ?? (use.source.type === "asset" ? `/api/media/${use.source.id}?poster=1` : null) };
            }));
            void Promise.all([
              fetchAllPages<LibraryRow>("/api/library/references"),
              fetchAllPages<AvatarRow>("/api/library/avatars"),
            ]).then(([lib, avs]) => {
              setRefs(current => current.map(({ use }) => {
                const ref = lib.ok ? lib.items.find((row) => row.id === use.source.id) : undefined;
                const av = avs.ok ? avs.items.find((row) => row.id === use.source.id) : undefined;
                const name = ref?.name ?? av?.name ?? "Cast";
                const thumbId = ref?.assetIds[0] ?? av?.views[0]?.assetId ?? (use.source.type === "asset" ? use.source.id : null);
                return { use: use.role === "identity" ? { ...use, strength: 1 } : use, name, thumb: thumbId ? `/api/media/${thumbId}?poster=1` : null };
              }));
            });
          }}
          onClose={() => setPickerOpen(false)}
        />
      ) : null}
      {keepAsk && heldChoice && job && result?.qualityHold ? (
        <ConfirmDialog title="Are you sure?" action="Continue anyway" onCancel={() => setKeepAsk(false)} onConfirm={() => { setKeepAsk(false); void enqueue({ reshoot: job.id, acceptHeld: true }); }}>
          <p>Piece {heldChoice.piece} of {heldChoice.of}: {result.qualityHold.message}</p>
          <p>{heldChoice.leftPieces > 0 ? `This keeps that piece as it is and makes the remaining ${heldChoice.leftPieces === 1 ? "piece" : `${heldChoice.leftPieces} pieces`} (${heldChoice.leftSec} s).` : "This keeps that piece as it is and joins the take. Nothing more is made."} The kept piece may show the wrong person or look. You can reshoot it later.</p>
          {heldChoice.leftPieces > 0 ? <p className="font-mono text-xs text-muted" data-price-line="">{heldChoice.microUsd === null ? "No price listed for the remaining pieces." : `About ${formatPrice(heldChoice.microUsd)} for the remaining pieces, plus their checks.`}</p> : null}
        </ConfirmDialog>
      ) : null}
      {pairingAsk && flight ? (
        <PairingDialog rows={flight.rows} cast={identityRefs.map(row => ({ name: row.name, thumb: row.thumb }))} busy={pairingBusy} price={<PriceLine estimate={draftEstimate} />}
          onSwap={(a, b) => void swapCast(a, b)}
          onCancel={() => setPairingAsk(false)}
          onConfirm={() => { pairingConfirmed.current = pairingKey; setPairingAsk(false); void start(true); }} />
      ) : null}
      {keyAsk ? (
        <ConfirmDialog title={job ? "Reshoot?" : "Make the draft?"} action={job ? "Reshoot" : "Let it rip"} onCancel={() => setKeyAsk(false)} onConfirm={() => { setKeyAsk(false); reshoot(); }}>
          <p>{job ? "Makes a new draft of this recast." : "Makes a draft of this recast."}</p>
          <PriceLine estimate={draftEstimate} />
        </ConfirmDialog>
      ) : null}
    </Workspace>
    </MediaSoundContext.Provider>
  );
}

const CAST_GROUPS: Array<{ id: string; label: string; roles: string[] }> = [
  { id: "character", label: "Character", roles: ["identity"] },
  { id: "product", label: "Product", roles: ["object"] },
  { id: "outfit", label: "Outfit", roles: ["outfit"] },
];

/** Cast grouped by what it stands for; roles outside the three groups (style, scene) are listed under Other. */
function groupCast(refs: RefChip[]) {
  const known = new Set(CAST_GROUPS.flatMap(group => group.roles));
  const groups = CAST_GROUPS.map(group => ({ ...group, rows: refs.filter(row => group.roles.includes(row.use.role)) }));
  const other = refs.filter(row => !known.has(row.use.role));
  return other.length ? [...groups, { id: "other", label: "Other", roles: [], rows: other }] : groups;
}
