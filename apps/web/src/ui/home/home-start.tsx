"use client";

import { PromptCount } from "@/ui/prompt-count";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { Sheet } from "@/ui/dialog";
import { OUTCOME_LABELS, PLAN_TEMPLATES, PROVIDER_LABELS, missingKeyLine, overrideRoleValue, readScript, type ModelOverride, type ModelRole, type OutcomeStatus, type ReferenceUse, defaultNativeOutput, outputIssue, type NativeOutput, type OutputCapabilities, type StudioOutputCapabilities } from "@riff/core";
import { Canvas, Card, StatusDot, SummaryChip, Workspace } from "@/ui/kit";
import { HomeBackdrop } from "./home-backdrop";
import { FieldLabel } from "@/ui/fields";
import { Select } from "@/ui/select";
import { PriceLine } from "@/ui/price-line";
import { useEstimate } from "@/ui/use-estimate";
import { queueGenerateStart, queueIdea, type HandoffRef } from "@/ui/generate/handoff";
import { Picker } from "@/ui/references/picker";
import { ModelControls, type OverrideRole } from "@/ui/generate/model-controls";
import { getJson } from "@/settings/api";
import { fetchAllPages } from "@/settings/fetch-pages";
import type { LibraryRow } from "@/ui/library/library-studio";
import type { AvatarRow } from "@/ui/library/avatars-studio";
import { openProjectMenu, selectProject } from "@/ui/project-context";
import { toolShown } from "@riff/core";
import { deployment } from "@/brand";
import { StartList, TipLine } from "@/ui/engagement/engagement-ui";
import { useGuest } from "@/ui/guest";

// Planner and blocking are parts of a deployment: where one is left out, Home offers none of its starts (`deployment.ts`).
const CAN_PLAN = toolShown(deployment, "planner");
const CAN_BLOCK = toolShown(deployment, "blocking");
const OUTPUT_KINDS = CAN_PLAN ? (["video", "still", "sequence"] as const) : (["video", "still"] as const);
// A project opens where its work is planned; without the Planner, in Create.
const projectHref = (id: string) => CAN_PLAN ? `/planner?project=${encodeURIComponent(id)}&view=script` : "/generate";

type Output = "video" | "still";
type RecentProject = { id: string; title: string; cover: { id: string; hasPoster: boolean } | null; outcome: OutcomeStatus };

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
  for (let seconds = duration.min; seconds <= duration.max && out.length < 30; seconds += duration.step) out.push(seconds);
  return out;
}

const aspectLabel = (value: string) => ({ "16:9": "16:9 · Landscape", "9:16": "9:16 · Portrait", "1:1": "1:1 · Square", "4:5": "4:5 · Portrait", "4:3": "4:3 · Landscape", "3:4": "3:4 · Portrait", "21:9": "21:9 · Wide" })[value] ?? value;

export function HomeStart({ video: baseVideo, image: baseImage, settingsPicks = {}, canVideo, canImage, needsBucket, videoReferenceMax, stillReferenceMax, projects, focusPrompt = false }: {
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
}) {
  const router = useRouter();
  const promptField = useRef<HTMLTextAreaElement>(null);
  const [prompt, setPrompt] = useState("");
  const [output, setOutput] = useState<Output | "sequence">("video");
  const [formats, setFormats] = useState<Record<Output, NativeOutput>>(() => ({ video: defaultNativeOutput(baseVideo), still: defaultNativeOutput(baseImage) }));
  const [starting, setStarting] = useState(false);
  const [refs, setRefs] = useState<HandoffRef[]>([]);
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
  useEffect(() => {
    if (!pickKey) { setPickedOutputs(null); return; }
    const [role, value] = pickKey.split("=") as [OverrideRole, string];
    const controller = new AbortController();
    const param = role === "videoPreview" ? "video" : role;
    void getJson<{ outputs?: StudioOutputCapabilities }>(`/api/generate/caps?${new URLSearchParams({ [param]: value })}`, { signal: controller.signal }).then((got) => {
      if (controller.signal.aborted || !got.ok || !got.data.outputs) return;
      const outputs = got.data.outputs;
      setPickedOutputs(outputs);
      // A model's own shapes and lengths: the choice starts from its defaults.
      setFormats(current => role === "videoPreview" ? { ...current, video: defaultNativeOutput(outputs.video) } : { ...current, still: defaultNativeOutput(role === "imageEdit" ? outputs.imageEdit : outputs.image) });
    }).catch(() => undefined);
    return () => controller.abort();
  }, [pickKey]);
  const video = ownPick && pickRole === "videoPreview" && pickedOutputs ? pickedOutputs.video : baseVideo;
  const image = ownPick && pickRole !== "videoPreview" && pickedOutputs ? (pickRole === "imageEdit" ? pickedOutputs.imageEdit : pickedOutputs.image) : baseImage;
  const caps = takeOutput === "video" ? video : image;
  // A take stops at its model's own prompt limit; a plan is a brief for the planner and has none.
  const promptCap = sequence ? null : caps.status === "ready" ? caps.promptMax : null;
  const overBy = promptCap === null ? 0 : prompt.length - promptCap;
  const format = formats[takeOutput];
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
  const ready = prompt.trim().length > 0 && !starting && (sequence || (!blocked && Boolean(estimate && !estimate.reviewError)));

  const blocking = CAN_BLOCK && blockShot && output === "video";
  function start() {
    setStarting(true);
    if (sequence) { planIt(); return; }
    queueGenerateStart({ prompt: prompt.trim(), output: takeOutput, format, run: !blocking, refs, blocking, picks });
    router.push(`/generate?output=${takeOutput}${blocking ? "&section=look" : ""}`);
  }

  // A guest signs in first. Their prompt then waits in Create, filled in, for them to press Let it rip there: signing in
  // never starts paid work by itself.
  const createHref = `/generate?output=${takeOutput}${blocking ? "&section=look" : ""}`;
  function keepDraft() { queueGenerateStart({ prompt: prompt.trim(), output: takeOutput, format, run: false, refs, blocking, picks }); }
  function startAsGuest() {
    if (sequence) { ask(); return; }
    ask({ before: keepDraft, next: createHref, then: () => router.push(createHref) });
  }

  function useRefs(next: ReferenceUse[]) {
    const chip = (use: ReferenceUse, items: LibraryRow[], avatars: AvatarRow[]): HandoffRef => {
      if (use.source.type === "asset") return { use, name: "Upload", thumb: `/api/media/${use.source.id}?poster=1` };
      if (use.source.type === "avatar") {
        const row = avatars.find(r => r.id === use.source.id);
        const cover = row ? [...row.views].sort((a, b) => a.position - b.position)[0]?.assetId : null;
        return { use, name: row?.name ?? "Missing reference", thumb: cover ? `/api/media/${cover}?poster=1` : null };
      }
      const row = items.find(r => r.id === use.source.id);
      return { use, name: row?.name ?? "Missing reference", thumb: row?.assetIds[0] ? `/api/media/${row.assetIds[0]}?poster=1` : null };
    };
    setRefs(next.map(use => chip(use, [], [])));
    void Promise.all([fetchAllPages<LibraryRow>("/api/library/references"), fetchAllPages<AvatarRow>("/api/library/avatars")]).then(([got, avs]) => {
      const items = got.ok ? got.items : [];
      const avatars = avs.ok ? avs.items : [];
      setRefs(current => current.map(row => chip(row.use, items, avatars)));
    });
  }

  const read = useMemo(() => (prompt.trim().length > 20 ? readScript(prompt) : null), [prompt]);
  const planLine = CAN_PLAN && read && read.kind === "script" && read.scenes.length >= 2 ? read.scenes.length : null;
  const summary = sequence ? "Sequence · Auto" : [
    output === "video" ? "Video" : "Still",
    format.aspectRatio,
    output === "video" && format.durationSec ? `${format.durationSec} s` : null,
    blocking ? "Blocked" : "Auto",
  ].filter(Boolean).join(" · ");
  function planIt() { queueIdea(prompt.trim()); router.push("/planner?view=script"); }
  function startTemplate(id: string) {
    const t = PLAN_TEMPLATES.find(row => row.id === id);
    if (!t) return;
    queueIdea(t.idea, t.id);
    router.push("/planner?view=script");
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

  return (
    <Workspace className="home-workspace">
      <Canvas className="home-canvas" label="Home">
        <HomeBackdrop />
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
              {!sequence && refs.length ? (
                <ul className="home-refs" aria-label="Attached references">
                  {refs.map((row, index) => (
                    <li key={`${row.use.source.id}-${index}`} className="home-ref">
                      {row.thumb ? <img src={row.thumb} alt="" width={32} height={32} /> : <span className="home-ref-blank" aria-hidden="true" />}
                      <span className="truncate text-xs">{row.name}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
              <div className="home-controls">
                <div className="home-control-group">
                  {!sequence ? <button type="button" className="home-icon-button" aria-label="Attach references" title="Attach references" onClick={() => (visitor ? ask() : setPickerOpen(true))}><AttachIcon /></button> : null}
                  <SummaryChip label="Output options" summary={summary} onOpen={() => setOptionsOpen(true)} />
                </div>
                <div className="home-go">
                  {!sequence && !blocked && !estimate?.reviewError && !blocking ? <PriceLine estimate={estimate} compact quietUnpriced={!prompt.trim()} /> : null}
                  <button type="submit" className="btn-primary cut label inline-flex min-h-11 items-center justify-center gap-2 px-4" disabled={!ready} aria-describedby="home-context">
                    <PlayIcon />
                    {starting ? "Starting…" : blocking ? "Block the shot" : "Let it rip"}
                  </button>
                </div>
              </div>
            </form>
            <div className="home-context" id="home-context" data-home-context>
              {planLine ? (
                <>Reads like {planLine} shots. <button type="button" className="home-text-link" onClick={planIt}>Plan it instead →</button></>
              ) : !prompt.trim() && CAN_PLAN ? (
                <>Start from{" "}<ul className="home-templates">{PLAN_TEMPLATES.map((t, i) => (
                  <li key={t.id}>{i ? <span aria-hidden="true">·</span> : null}<button type="button" className="home-text-link" onClick={() => startTemplate(t.id)}>{t.label}</button></li>
                ))}</ul></>
              ) : !sequence && blocked ? (
                <p role="status">{blocked.text} {blocked.href ? <Link href={blocked.href} className="home-text-link">{blocked.link}</Link> : null}</p>
              ) : !sequence && estimate?.reviewError ? (
                <p role="status">{estimate.reviewError}</p>
              ) : sequence ? (
                <p>Opens Planner with your brief.</p>
              ) : blocking ? (
                <p>Set the layout in Create before making the take.</p>
              ) : null}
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
                  <Select id="home-aspect" value={format.aspectRatio} options={aspects.map(value => ({ value, label: aspectLabel(value) }))} onChange={aspectRatio => setFormat({ aspectRatio })} />
                </div>
              ) : null}
              {durations.length ? (
                <div className="home-field">
                  <FieldLabel htmlFor="home-duration">Length</FieldLabel>
                  <Select id="home-duration" value={String(format.durationSec)} options={durations.map(value => ({ value: String(value), label: `${value}s` }))} onChange={value => setFormat({ durationSec: Number(value) })} />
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
      <Picker open={pickerOpen} modelCap={output === "still" ? stillReferenceMax : videoReferenceMax} initial={refs.map(row => row.use)} onUse={useRefs} onClose={() => setPickerOpen(false)} />
    </Workspace>
  );
}

function PlayIcon() { return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinejoin="round" aria-hidden="true"><path d="M7 4.5v15l12-7.5-12-7.5Z" /></svg>; }

function AttachIcon() { return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" aria-hidden="true"><path d="m8 13 7-7a3 3 0 0 1 4 4l-8 8a4 4 0 1 1-6-6l8-8m-4 8 6-6" /></svg>; }
