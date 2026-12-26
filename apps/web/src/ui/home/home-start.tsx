"use client";

import { PromptCount } from "@/ui/prompt-count";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { Sheet } from "@/ui/dialog";
import { OUTCOME_LABELS, PROVIDER_LABELS, mediaAspect, mediaMix, mediaUseLine, missingKeyLine, modelName, overrideRoleValue, planTemplate, readScript, templatesForMedia, type HomeBackdropId, type ModelOverride, type ModelRole, type OutcomeStatus, type PlanTemplate, type ReferenceUse, defaultNativeOutput, outputForModel, outputIssue, type NativeOutput, type OutputCapabilities, type StudioOutputCapabilities } from "@riff/core";
import { Canvas, Card, StatusDot, SummaryChip, Workspace } from "@/ui/kit";
import { HomeBackdrop } from "./home-backdrop";
import { FieldLabel } from "@/ui/fields";
import { Select } from "@/ui/select";
import { SizeSelect, fittedSize } from "@/ui/size-select";
import { PriceLine } from "@/ui/price-line";
import { useEstimate } from "@/ui/use-estimate";
import { queueGenerateStart, queueIdea, type HandoffRef } from "@/ui/generate/handoff";
import { Picker } from "@/ui/references/picker";
import { ModelControls, type OverrideRole } from "@/ui/generate/model-controls";
import { getJson, sendJson } from "@/settings/api";
import { fetchAllPages } from "@/settings/fetch-pages";
import { useSettled } from "@/ui/use-settled";
import type { LibraryRow } from "@/ui/library/library-studio";
import type { AvatarRow } from "@/ui/library/avatars-studio";
import { openProjectMenu, runProjectChange, selectProject } from "@/ui/project-context";
import { queuePlanMedia } from "@/ui/planner/plan-media";
import { queueEditStart } from "@/ui/editor/edit-start";
import { postUpload } from "@/ui/upload-file";
import { UploadStatus } from "@/ui/upload-status";
import { VideoThumbnail } from "@/ui/video-thumbnail";
import { CloseIcon } from "@/ui/nav-icons";
import { toolShown } from "@riff/core";
import { deployment } from "@/brand";
import { StartList, TipLine } from "@/ui/engagement/engagement-ui";
import { useGuest } from "@/ui/guest";
import { useFreeAtSize } from "@/ui/model-access";

// Planner and blocking are parts of a deployment: where one is left out, Home offers none of its starts (`deployment.ts`).
const CAN_PLAN = toolShown(deployment, "planner");
const CAN_BLOCK = toolShown(deployment, "blocking");
const OUTPUT_KINDS = CAN_PLAN ? (["video", "still", "sequence"] as const) : (["video", "still"] as const);
// A project opens where its work is planned; without the Planner, in Create.
const projectHref = (id: string) => CAN_PLAN ? `/planner?project=${encodeURIComponent(id)}&view=script` : "/generate";

type Output = "video" | "still";
type RecentProject = { id: string; title: string; cover: { id: string; hasPoster: boolean } | null; outcome: OutcomeStatus };
/** A picture brought here: how it is attached, and the picture behind it once known (a Library item's or a cast's first). */
type Picture = HandoffRef & { assetId: string | null };
/** A clip brought here, uploaded to Assets: it starts a film, cut in with any pictures in the order they were added. */
type Clip = { assetId: string; name: string };
type Shape = { width: number; height: number };

const CLIP_TYPES = "video/mp4,video/webm,video/quicktime";
const pictureKey = (use: ReferenceUse) => `${use.source.type}:${use.source.id}`;
const clipKey = (assetId: string) => `clip:${assetId}`;

/** A clip's own frame size, read on this device before it is sent. Null when the browser cannot read it. */
function clipShape(file: File): Promise<Shape | null> {
  return new Promise(resolve => {
    const url = URL.createObjectURL(file);
    const probe = document.createElement("video");
    const done = (shape: Shape | null) => { URL.revokeObjectURL(url); probe.removeAttribute("src"); resolve(shape); };
    probe.preload = "metadata"; probe.muted = true;
    probe.onloadedmetadata = () => done(probe.videoWidth && probe.videoHeight ? { width: probe.videoWidth, height: probe.videoHeight } : null);
    probe.onerror = () => done(null);
    probe.src = url;
  });
}

function ProjectPoster({ project }: { project: RecentProject }) {
  const [failed, setFailed] = useState(false);
  const initials = project.title.trim().split(/\s+/).slice(0, 2).map(word => Array.from(word)[0]).join("").toUpperCase();
  if (!project.cover || failed) return <span className="home-project-initials" aria-hidden="true">{initials}</span>;
  const src = `/api/media/${project.cover.id}`;
  return project.cover.hasPoster
    ? <img src={`${src}?poster=1`} alt="" onError={() => setFailed(true)} />
    : <video src={`${src}#t=0.1`} preload="metadata" muted playsInline aria-hidden="true" onError={() => setFailed(true)} />;
}

function durationChoices(caps: Extract<OutputCapabilities, { status: "ready" }>): number[] {
  const duration = caps.duration;
  if (!duration || duration.kind === "model") return [];
  if (duration.kind === "choices") return duration.values;
  const out: number[] = [];
  // Every length the model makes, whole seconds at the finest, however long its longest clip is.
  for (let seconds = duration.min; seconds <= duration.max; seconds += Math.max(1, duration.step)) out.push(seconds);
  return out;
}

const aspectLabel = (value: string) => ({ "16:9": "16:9 · Landscape", "9:16": "9:16 · Portrait", "1:1": "1:1 · Square", "4:5": "4:5 · Portrait", "4:3": "4:3 · Landscape", "3:4": "3:4 · Portrait", "21:9": "21:9 · Wide" })[value] ?? value;

export function HomeStart({ video: baseVideo, image: baseImage, settingsPicks = {}, canVideo, canImage, needsBucket, videoReferenceMax, stillReferenceMax, projects, focusPrompt = false, backdrop }: {
  video: OutputCapabilities;
  /** The Settings model for each role this job may change, as `provider:id`. */
  settingsPicks?: Partial<Record<ModelRole, string>>;
  image: OutputCapabilities;
  canVideo: boolean;
  canImage: boolean;
  needsBucket: boolean;
  videoReferenceMax: number;
  stillReferenceMax: number;
  projects: RecentProject[] | null;
  focusPrompt?: boolean;
  /** The moving background shown behind the page. */
  backdrop: HomeBackdropId;
}) {
  const router = useRouter();
  const promptField = useRef<HTMLTextAreaElement>(null);
  const [prompt, setPrompt] = useState("");
  const [output, setOutput] = useState<Output | "sequence">("video");
  const [formats, setFormats] = useState<Record<Output, NativeOutput>>(() => ({ video: defaultNativeOutput(baseVideo), still: defaultNativeOutput(baseImage) }));
  const [starting, setStarting] = useState(false);
  const [refs, setRefs] = useState<Picture[]>([]);
  const [clips, setClips] = useState<Clip[]>([]);
  // The order things were brought in, so a film cut from them keeps it, and each one's shape once it has been read.
  const addedCount = useRef(0);
  const [added, setAdded] = useState<Record<string, number>>({});
  const [shapes, setShapes] = useState<Record<string, Shape>>({});
  // Words for the clips being uploaded, while they are; a refusal, said once.
  const [bringing, setBringing] = useState<string | null>(null);
  const [mediaError, setMediaError] = useState<string | null>(null);
  // The start whose use of the media is said under the list: the one pointed at, else the best.
  const [pointed, setPointed] = useState<string | null>(null);
  const clipInput = useRef<HTMLInputElement>(null);
  const aspectPicked = useRef(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [blockShot, setBlockShot] = useState(false);
  const [projectError, setProjectError] = useState(false);
  const [openingProject, setOpeningProject] = useState(false);
  const selectingProject = useRef(false);
  const takeOutput = output === "still" ? "still" : "video";
  const sequence = output === "sequence";
  // This job's own model, by role, as in Create: Quality chooses the tier and Model a model of it. Settings are not changed.
  const pickRole: OverrideRole = takeOutput === "video" ? "videoPreview" : refs.length ? "imageEdit" : "image";
  const [picks, setPicks] = useState<Partial<Record<OverrideRole, ModelOverride>>>({});
  const ownPick = picks[pickRole] ?? null;
  const [pickedOutputs, setPickedOutputs] = useState<StudioOutputCapabilities | null>(null);
  const pickKey = ownPick ? `${pickRole}=${overrideRoleValue(ownPick)}` : "";
  const pickedFor = useRef<OverrideRole | null>(null);
  useEffect(() => {
    // Another model starts from its own size and length, in the shape already chosen where it makes that shape.
    const fit = (role: OverrideRole, caps: OutputCapabilities) => setFormats(current => role === "videoPreview" ? { ...current, video: outputForModel(caps, current.video) } : { ...current, still: outputForModel(caps, current.still) });
    if (!pickKey) {
      setPickedOutputs(null);
      if (pickedFor.current === pickRole) fit(pickRole, pickRole === "videoPreview" ? baseVideo : baseImage);
      pickedFor.current = null;
      return;
    }
    const [role, value] = pickKey.split("=") as [OverrideRole, string];
    pickedFor.current = role;
    const controller = new AbortController();
    const param = role === "videoPreview" ? "video" : role;
    void getJson<{ outputs?: StudioOutputCapabilities }>(`/api/generate/caps?${new URLSearchParams({ [param]: value })}`, { signal: controller.signal }).then((got) => {
      if (controller.signal.aborted || !got.ok || !got.data.outputs) return;
      const outputs = got.data.outputs;
      setPickedOutputs(outputs);
      fit(role, role === "videoPreview" ? outputs.video : role === "imageEdit" ? outputs.imageEdit : outputs.image);
    }).catch(() => undefined);
    return () => controller.abort();
  }, [pickKey]);
  const video = ownPick && pickRole === "videoPreview" && pickedOutputs ? pickedOutputs.video : baseVideo;
  const image = ownPick && pickRole !== "videoPreview" && pickedOutputs ? (pickRole === "imageEdit" ? pickedOutputs.imageEdit : pickedOutputs.image) : baseImage;
  const caps = takeOutput === "video" ? video : image;
  // A take stops at its model's own prompt limit; a plan is a brief for the planner and has none.
  const promptCap = sequence ? null : caps.status === "ready" ? caps.promptMax : null;
  const overBy = promptCap === null ? 0 : prompt.length - promptCap;
  // The size sent and priced: the one chosen when this model lists it, else this model's own default.
  const sizes = caps.status === "ready" ? caps.resolutions : [];
  const format = { ...formats[takeOutput], resolution: fittedSize(sizes, formats[takeOutput].resolution, caps.status === "ready" ? caps.defaultResolution : "model default") };
  // Free pictures are made at the model's default size or smaller; a larger one is paid from credit.
  const freeSize = useFreeAtSize(takeOutput === "still" ? (ownPick ? overrideRoleValue(ownPick) : settingsPicks[pickRole]) : null, sizes, format.resolution);
  const setFormat = (patch: Partial<NativeOutput>) => setFormats(current => ({ ...current, [takeOutput]: { ...current[takeOutput], ...patch } }));
  const referenceQuote = { references: refs.map(row => row.use), hasReferences: refs.length > 0 };
  const estimate = useEstimate(sequence ? null : output === "video" ? { kind: "video", ...format, ...referenceQuote, modelOverride: ownPick } : { kind: "image", ...format, ...referenceQuote, imageTask: refs.length ? "edit" : "keyframe", count: 1, modelOverride: ownPick });

  useEffect(() => { router.prefetch("/generate"); }, [router]);
  useEffect(() => {
    if (!focusPrompt) return;
    promptField.current?.focus();
    window.history.replaceState(window.history.state, "", "/");
  }, [focusPrompt]);

  const { visitor, ask } = useGuest();
  const keyed = output === "video" ? canVideo : canImage;
  const issue = outputIssue(caps, format);
  let blocked: { text: string; href?: string; link?: string } | null = null;
  if (needsBucket) blocked = { text: "Connect a bucket before you make anything.", href: "/settings/storage", link: "Set up storage" };
  // Where the service holds the keys, a missing one is not the person's to add, and its provider is not named.
  else if (!keyed) blocked = deployment.providerNames === "hidden" && caps.status === "ready" ? { text: missingKeyLine(deployment, caps.model.provider).message } : { text: `Add a ${caps.status === "ready" ? PROVIDER_LABELS[caps.model.provider] : "provider"} key to start.`, href: "/settings/keys", link: "Add a key" };
  else if (issue) blocked = { text: issue.message };
  else if (overBy > 0) blocked = { text: `The prompt is ${overBy} characters over this model's limit. Shorten it to start.` };
  else if (freeSize.needsCredit) blocked = { text: "Larger sizes need credit.", href: "/settings/plan", link: "Add credit" };
  // Clips start a film from one of the starts below, never a single take.
  const ready = prompt.trim().length > 0 && !starting && !bringing && clips.length === 0 && (sequence || (!blocked && Boolean(estimate && !estimate.reviewError)));
  const handoffRefs: HandoffRef[] = refs.map(({ use, name, thumb }) => ({ use, name, thumb }));

  const blocking = CAN_BLOCK && blockShot && output === "video";
  function start() {
    setStarting(true);
    if (sequence) { planIt(); return; }
    queueGenerateStart({ prompt: prompt.trim(), output: takeOutput, format, run: !blocking, refs: handoffRefs, blocking, picks });
    router.push(`/generate?output=${takeOutput}${blocking ? "&section=look" : ""}`);
  }

  // A guest signs in first. Their prompt then waits in Create, filled in, for them to press Let it rip there: signing in
  // never starts paid work by itself.
  const createHref = `/generate?output=${takeOutput}${blocking ? "&section=look" : ""}`;
  function keepDraft() { queueGenerateStart({ prompt: prompt.trim(), output: takeOutput, format, run: false, refs: handoffRefs, blocking, picks }); }
  function startAsGuest() {
    if (sequence) { ask(); return; }
    ask({ before: keepDraft, next: createHref, then: () => router.push(createHref) });
  }

  function useRefs(next: ReferenceUse[]) {
    const chip = (use: ReferenceUse, items: LibraryRow[], avatars: AvatarRow[]): Picture => {
      if (use.source.type === "asset") return { use, name: "Upload", thumb: `/api/media/${use.source.id}?poster=1`, assetId: use.source.id };
      if (use.source.type === "avatar") {
        const row = avatars.find(r => r.id === use.source.id);
        const cover = row ? [...row.views].sort((a, b) => a.position - b.position)[0]?.assetId : null;
        return { use, name: row?.name ?? "Missing reference", thumb: cover ? `/api/media/${cover}?poster=1` : null, assetId: cover ?? null };
      }
      const row = items.find(r => r.id === use.source.id);
      return { use, name: row?.name ?? "Missing reference", thumb: row?.assetIds[0] ? `/api/media/${row.assetIds[0]}?poster=1` : null, assetId: row?.assetIds[0] ?? null };
    };
    setRefs(next.map(use => chip(use, [], [])));
    // Pictures kept from before keep their place in the order; new ones come after everything brought so far.
    const fresh = next.filter(use => added[pictureKey(use)] === undefined).map(use => [pictureKey(use), ++addedCount.current] as const);
    setAdded(current => {
      const out: Record<string, number> = {};
      for (const [key, at] of Object.entries(current)) if (key.startsWith("clip:") || next.some(use => pictureKey(use) === key)) out[key] = at;
      for (const [key, at] of fresh) out[key] ??= at;
      return out;
    });
    void Promise.all([fetchAllPages<LibraryRow>("/api/library/references"), fetchAllPages<AvatarRow>("/api/library/avatars")]).then(([got, avs]) => {
      const items = got.ok ? got.items : [];
      const avatars = avs.ok ? avs.items : [];
      setRefs(current => current.map(row => chip(row.use, items, avatars)));
    });
  }

  // Whether the words read as a script with scenes is worked out once typing pauses, not per keystroke.
  const settledPrompt = useSettled(prompt);
  const read = useMemo(() => (settledPrompt.trim().length > 20 ? readScript(settledPrompt) : null), [settledPrompt]);
  const planLine = CAN_PLAN && read && read.kind === "script" && read.scenes.length >= 2 ? read.scenes.length : null;
  const summary = sequence ? "Sequence · Auto" : [
    output === "video" ? "Video" : "Still",
    format.aspectRatio,
    output === "video" && format.durationSec ? `${format.durationSec} s` : null,
    blocking ? "Blocked" : ownPick ? modelName(deployment, ownPick) : "Auto",
  ].filter(Boolean).join(" · ");
  // What was brought, in the person's words and in order: the kinds of film it suits, and how the one in view uses it.
  const brought = { pictures: refs.length, clips: clips.length };
  const kinds = templatesForMedia(mediaMix(brought));
  const order = (key: string) => added[key] ?? Number.MAX_SAFE_INTEGER;
  const broughtKeys = [...refs.map(row => pictureKey(row.use)), ...clips.map(row => clipKey(row.assetId))];
  const broughtAspect = broughtKeys.length ? mediaAspect(broughtKeys.map(key => shapes[key] ?? { width: null, height: null })) : null;
  const lineKind: PlanTemplate | null = kinds.find(t => t.id === pointed) ?? kinds[0] ?? null;
  const mediaLine = lineKind ? mediaUseLine(lineKind.media, brought) : null;
  const holdShape = (key: string, image: HTMLImageElement) => { if (image.naturalWidth && image.naturalHeight) setShapes(current => current[key] ? current : { ...current, [key]: { width: image.naturalWidth, height: image.naturalHeight } }); };
  const forget = (key: string) => setAdded(current => { const rest = { ...current }; delete rest[key]; return rest; });
  function removePicture(key: string) { setRefs(current => current.filter(row => pictureKey(row.use) !== key)); forget(key); }
  function removeClip(assetId: string) { setClips(current => current.filter(row => row.assetId !== assetId)); forget(clipKey(assetId)); }
  /** Clips the person adds go to Assets at once, so a start can use them; each one's frame size is read first, on this device. */
  async function addClips(list: FileList | null) {
    const files = Array.from(list ?? []).filter(file => file.type.startsWith("video/"));
    if (clipInput.current) clipInput.current.value = "";
    if (!files.length || bringing) return;
    setMediaError(null);
    setBringing(files.length === 1 ? "Uploading your clip…" : "Uploading your clips…");
    try {
      for (const file of files) {
        const shape = await clipShape(file);
        const res = await postUpload(file);
        const body = (await res.json().catch(() => ({}))) as { assetId?: string; message?: string; hint?: string };
        if (!res.ok || !body.assetId) { setMediaError([body.message ?? "The clip could not be uploaded.", body.hint].filter(Boolean).join(" ")); return; }
        const assetId = body.assetId, at = ++addedCount.current;
        setClips(current => current.some(row => row.assetId === assetId) ? current : [...current, { assetId, name: (file.name.replace(/\.[a-z0-9]+$/i, "").trim() || "Clip").slice(0, 80) }]);
        setAdded(current => ({ ...current, [clipKey(assetId)]: current[clipKey(assetId)] ?? at }));
        if (shape) setShapes(current => ({ ...current, [clipKey(assetId)]: shape }));
      }
    } catch { setMediaError("The clip could not be uploaded. Check your connection and try again."); }
    finally { setBringing(null); }
  }
  /** The pictures a plan takes with it, and the film's shape when they make it clear. */
  const planMedia = () => ({ pictures: refs.map(({ use, name, thumb, assetId }) => ({ use, name, thumb, assetId })), aspect: broughtAspect });
  function planIt() { queueIdea(prompt.trim()); queuePlanMedia(prompt.trim(), planMedia()); router.push("/planner?view=script"); }
  function startTemplate(id: string) {
    const t = planTemplate(id);
    if (!t || bringing || starting) return;
    // A kind that cuts clips in starts at the edit: the clips are its shots, so there is nothing to plan, picture or draft first.
    if (t.media.clips === "cut-in" && clips.length) { void startEdit(); return; }
    queueIdea(t.idea, t.id);
    queuePlanMedia(t.idea, planMedia());
    router.push("/planner?view=script");
  }
  /** A new project, with what was brought laid on its timeline in the order it came: clips cut in, photos held between them. */
  async function startEdit() {
    const items = [
      ...refs.flatMap(row => row.assetId ? [{ key: pictureKey(row.use), item: { assetId: row.assetId, name: row.name, kind: "image" as const } }] : []),
      ...clips.map(row => ({ key: clipKey(row.assetId), item: { assetId: row.assetId, name: row.name, kind: "video" as const } })),
    ].sort((a, b) => order(a.key) - order(b.key)).map(row => row.item);
    setStarting(true); setMediaError(null);
    // Always a new project: an untouched one may still hold photos on its timeline, and this film starts from these alone.
    const projectId = await runProjectChange("new", async () => { const got = await sendJson<{ id?: string }>("/api/planner", "POST", { action: "create-project" }); return got.ok ? got.data.id ?? null : null; });
    if (!projectId) { setStarting(false); setMediaError("A new project could not be started. Try again."); return; }
    queueEditStart(projectId, items);
    router.push(`/editor?project=${encodeURIComponent(projectId)}`);
  }

  async function resumeProject(id: string) {
    if (selectingProject.current) return;
    selectingProject.current = true;
    setProjectError(false);
    setOpeningProject(true);
    try {
      if (await selectProject(id)) router.push(projectHref(id));
      else setProjectError(true);
    } finally {
      selectingProject.current = false;
      setOpeningProject(false);
    }
  }

  const aspects = caps.status === "ready" && caps.aspect.kind === "choices" ? caps.aspect.values : [];
  const durations = output === "video" && caps.status === "ready" ? durationChoices(caps) : [];
  // The shape follows what was brought while it is clear and the person has not picked one; with it all removed, the model's own.
  const appliedShape = useRef<Partial<Record<Output, string | null>>>({});
  const shapeChoices = aspects.join(",");
  const modelAspect = caps.status === "ready" ? defaultNativeOutput(caps).aspectRatio : null;
  useEffect(() => {
    if (aspectPicked.current) return;
    const before = appliedShape.current[takeOutput] ?? null;
    if (before === broughtAspect) return;
    appliedShape.current[takeOutput] = broughtAspect;
    const next = broughtAspect && shapeChoices.split(",").includes(broughtAspect) ? broughtAspect : before && modelAspect ? modelAspect : null;
    if (next) setFormats(current => ({ ...current, [takeOutput]: { ...current[takeOutput], aspectRatio: next } }));
  }, [broughtAspect, takeOutput, shapeChoices, modelAspect]);
  // What was brought, in the order it came, each with how it is shown and taken away.
  const chips = [
    ...refs.map(row => ({ key: pictureKey(row.use), name: row.name, thumb: row.thumb, clip: null as string | null })),
    ...clips.map(row => ({ key: clipKey(row.assetId), name: row.name, thumb: null, clip: row.assetId })),
  ].sort((a, b) => order(a.key) - order(b.key));
  const startKinds = <>Start from{" "}<ul className="home-templates">{kinds.map((t, i) => (
    <li key={t.id}>{i ? <span aria-hidden="true">·</span> : null}<button type="button" className="home-text-link" disabled={Boolean(bringing) || starting} onClick={() => startTemplate(t.id)}
      onPointerEnter={() => setPointed(t.id)} onPointerLeave={() => setPointed(null)} onFocus={() => setPointed(t.id)} onBlur={() => setPointed(null)}>{t.label}</button></li>
  ))}</ul></>;

  return (
    <Workspace className="home-workspace">
      <Canvas className="home-canvas" label="Home">
        <HomeBackdrop scene={backdrop} />
        <div className="home-start">
          <section aria-label="Compose" data-page-section="">
            <h1 className="heading">What are we making?</h1>
            <form
              className="home-composer"
              onSubmit={event => { event.preventDefault(); if (ready) { if (visitor) startAsGuest(); else start(); } }}
              onKeyDown={event => { if ((event.metaKey || event.ctrlKey) && event.key === "Enter") { event.preventDefault(); if (ready) start(); } }}
            >
              <label htmlFor="home-prompt" className="sr-only">Describe what you want to make</label>
              <textarea
                id="home-prompt"
                ref={promptField}
                className="home-prompt"
                placeholder="Describe what you want to make…"
                value={prompt}
                rows={3}
                maxLength={promptCap ?? undefined}
                aria-describedby="home-prompt-count"
                onChange={event => setPrompt(event.target.value)}
              />
              {promptCap !== null ? <PromptCount id="home-prompt-count" length={prompt.length} cap={promptCap} from={caps.status === "ready" ? caps.promptFrom : "riff"} /> : null}
              {chips.length ? (
                <ul className="home-refs" aria-label="Attached media">
                  {chips.map(row => (
                    <li key={row.key} className="home-ref" data-home-media={row.clip ? "clip" : "picture"}>
                      {row.clip ? <VideoThumbnail assetId={row.clip} hasPoster className="h-8 w-8 flex-none rounded-full" />
                        : row.thumb ? <img src={row.thumb} alt="" width={32} height={32} onLoad={event => holdShape(row.key, event.currentTarget)} /> : <span className="home-ref-blank" aria-hidden="true" />}
                      <span className="truncate text-xs">{row.name}</span>
                      <button type="button" className="kit-icon -my-2 -mr-3" aria-label={`Remove ${row.name}`} title="Remove" disabled={starting} onClick={() => (row.clip ? removeClip(row.clip) : removePicture(row.key))}><CloseIcon /></button>
                    </li>
                  ))}
                </ul>
              ) : null}
              <div className="home-controls">
                <div className="home-control-group">
                  <button type="button" className="home-icon-button" aria-label="Attach references" title="Attach references" onClick={() => (visitor ? ask() : setPickerOpen(true))}><AttachIcon /></button>
                  {CAN_PLAN ? <>
                    <button type="button" className="home-icon-button" aria-label="Add clips" title="Add clips" disabled={Boolean(bringing) || starting} onClick={() => (visitor ? ask() : clipInput.current?.click())}><ClipIcon /></button>
                    <input ref={clipInput} type="file" hidden multiple accept={CLIP_TYPES} aria-label="Clips to add" onChange={event => void addClips(event.target.files)} />
                  </> : null}
                  <SummaryChip label="Output options" summary={summary} onOpen={() => setOptionsOpen(true)} />
                </div>
                <div className="home-go">
                  {!sequence && !blocked && !estimate?.reviewError && !blocking && !clips.length ? <PriceLine estimate={estimate} compact quietUnpriced={!prompt.trim()} freeLeft={freeSize.freeLeft} /> : null}
                  <button type="submit" className="btn-primary cut label inline-flex min-h-11 items-center justify-center gap-2 px-4" disabled={!ready} aria-describedby="home-context">
                    <PlayIcon />
                    {starting ? "Starting…" : blocking ? "Block the shot" : "Let it rip"}
                  </button>
                </div>
              </div>
            </form>
            <div className="home-context" id="home-context" data-home-context>
              {clips.length ? (
                // Clips start a film, never a single take: the starts that take them, how they are used, and why Let it rip waits.
                <>{startKinds}{mediaLine ? <p className="basis-full text-center" data-home-media-line="">{mediaLine}</p> : null}{prompt.trim() ? <p className="basis-full text-center" role="status">Clips start a film: pick how above.</p> : null}</>
              ) : planLine ? (
                <>Reads like {planLine} shots. <button type="button" className="home-text-link" onClick={planIt}>Plan it instead →</button></>
              ) : !prompt.trim() && CAN_PLAN ? (
                <>{startKinds}{mediaLine ? <p className="basis-full text-center" data-home-media-line="">{mediaLine}</p> : null}</>
              ) : !sequence && blocked ? (
                <p role="status">{blocked.text} {blocked.href ? <Link href={blocked.href} className="home-text-link">{blocked.link}</Link> : null}</p>
              ) : !sequence && estimate?.reviewError ? (
                <p role="status">{estimate.reviewError}</p>
              ) : !sequence && !blocking && output === "video" && estimate?.review?.faceNote ? (
                <p role="status">{estimate.review.faceNote}.</p>
              ) : sequence ? (
                <p>Opens Planner with your brief.</p>
              ) : blocking ? (
                <p>Set the layout in Create before making the take.</p>
              ) : null}
              {bringing ? <div className="basis-full"><UploadStatus message={bringing} /></div> : null}
              {mediaError ? <p role="alert" className="basis-full text-center">{mediaError}</p> : null}
            </div>
          </section>
          <TipLine keys={["plan-free-used", "monthly-credit"]} className="eng-home-note" />
          <StartList />
          {projects === null || projects.length ? (
            <section aria-label="Recent projects" data-page-section="" className="home-recent">
              <header><h2 className="label">Recent</h2><button type="button" className="home-text-link" onClick={openProjectMenu}>All projects <span aria-hidden="true">→</span></button></header>
              {projects ? <ul className="home-projects">
                {projects.map(project => <li key={project.id} className="min-w-0"><Card name={project.title} picture={<ProjectPoster key={project.cover?.id} project={project} />} meta={<StatusDot status={OUTCOME_LABELS[project.outcome]} word={false} />} onClick={() => void resumeProject(project.id)} /></li>)}
              </ul> : <p role="status" className="text-muted">Recent projects could not be loaded. <button type="button" className="home-text-link" onClick={() => router.refresh()}>Try again</button></p>}
              {projectError ? <p role="alert" className="text-muted">That project could not be opened. Try again or choose another.</p> : null}
              {openingProject ? <p role="status" className="text-muted">Opening project…</p> : null}
            </section>
          ) : null}
        </div>
      </Canvas>
      {optionsOpen ? (
        <Sheet title="Output" label="Output options" size="sm" dismiss="light" onClose={() => setOptionsOpen(false)} footer={<button type="button" className="btn-outline cut label min-h-11 px-4 text-xs" data-dialog-initial="" onClick={() => setOptionsOpen(false)}>Done</button>}>
            <div className="home-options">
              <div role="tablist" aria-label="Output" className="home-output">
                {OUTPUT_KINDS.map(kind => (
                  <button key={kind} type="button" role="tab" aria-selected={output === kind} className={output === kind ? "tab-chevron tab-chevron-on label text-xs" : "tab-chevron label text-xs"} onClick={() => setOutput(kind)}>
                    {kind === "video" ? "Video" : kind === "still" ? "Still" : "Sequence"}
                  </button>
                ))}
              </div>
              {!sequence && aspects.length ? (
                <div className="home-field">
                  <FieldLabel htmlFor="home-aspect">Aspect</FieldLabel>
                  <Select id="home-aspect" value={format.aspectRatio} options={aspects.map(value => ({ value, label: aspectLabel(value) }))} onChange={aspectRatio => { aspectPicked.current = true; setFormat({ aspectRatio }); }} />
                </div>
              ) : null}
              {durations.length ? (
                <div className="home-field">
                  <FieldLabel htmlFor="home-duration">Length</FieldLabel>
                  <Select id="home-duration" value={String(format.durationSec)} options={durations.map(value => ({ value: String(value), label: `${value}s` }))} onChange={value => setFormat({ durationSec: Number(value) })} />
                </div>
              ) : null}
              {!sequence && caps.status === "ready" ? (
                <div className="home-field">
                  <SizeSelect id="home-size" label="Size" sizes={sizes} value={format.resolution} onChange={resolution => setFormat({ resolution })} free={freeSize.upTo ? { upTo: freeSize.upTo, locked: freeSize.locked } : null} labels={caps.sizeLabels} />
                </div>
              ) : null}
              {output === "video" && CAN_BLOCK ? <label className="harness-check"><input type="checkbox" checked={blockShot} onChange={event => setBlockShot(event.target.checked)} />Block the shot with a 3D layout</label> : null}
              {output === "video" && blockShot ? <p className="text-sm text-muted">Create opens with stand-ins and a camera to place. The layout sets the camera, positions and length.</p> : null}
              {sequence ? <p className="text-sm text-muted">Set the plan options in Planner.</p> : <div className="home-field" data-home-model="">
                <ModelControls role={pickRole} settingsPick={settingsPicks[pickRole] ?? ""} value={ownPick} onChange={next => setPicks(current => { const out = { ...current }; if (next) out[pickRole] = next; else delete out[pickRole]; return out; })} />
              </div>}
              {!sequence && caps.status === "ready" && !aspects.length && !durations.length ? <p className="text-sm text-muted">Shape and length are set by this model.</p> : null}
            </div>
        </Sheet>
      ) : null}
      {/* A plan sends each shot only the pictures it shows, so pictures for a plan are held to the larger of the two models' limits. */}
      <Picker open={pickerOpen} modelCap={sequence ? Math.max(stillReferenceMax, videoReferenceMax) : output === "still" ? stillReferenceMax : videoReferenceMax} initial={refs.map(row => row.use)} onUse={useRefs} onClose={() => setPickerOpen(false)} />
    </Workspace>
  );
}

function PlayIcon() { return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinejoin="round" aria-hidden="true"><path d="M7 4.5v15l12-7.5-12-7.5Z" /></svg>; }

function ClipIcon() { return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinejoin="round" aria-hidden="true"><rect x="3.5" y="5" width="17" height="14" rx="2" /><path d="M7.5 5v14M16.5 5v14M3.5 9.5h4M3.5 14.5h4M16.5 9.5h4M16.5 14.5h4" /></svg>; }

function AttachIcon() { return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" aria-hidden="true"><path d="m8 13 7-7a3 3 0 0 1 4 4l-8 8a4 4 0 1 1-6-6l8-8m-4 8 6-6" /></svg>; }
