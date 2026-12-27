import { refreshShotRoutes, routeRefusal } from "./shot-route.js";
import { continuityFor } from "../blocking/continuity.js";
import { saysElsewhere, shotAsWritten, looksShown, looksEdited, looksFollowing, type ShotPatch, SAFETY_REFUSED, modelIdKey, taskSiblings, anglesAsWritten, runToSend, shotClipModel, arrivingOf, turnsIn, withEmptyOpening,
  briefTitle,
  selfFilmedFormat,
  SELF_FILMED_FRAMING,
  SELF_FILMED_FRAMING_STILL,
  isAspectRatio,
  isBlockedShot,
  sentStartPicture,
  filmKey,
  effectiveTalking,
  DEFAULT_SOUND,
  isRiffError,
  playbookFor,
  SCENE_LIMITS,
  groupRuns,
  joinScenes,
  cutTrims,
  framingPhrase,
  isFramingOption,
  adFormat,
  formatBlocker,
  planTemplate,
  plannedParts,
  isGenreId,
  parseSound,
  AD_FORMATS,
  assertPlanPayload,
  CAMERA_PRESETS,
  continuityLine,
  emptyPlanPayload,
  emptyWorld,
  mergeReferences,
  framedInputs,
  type SequenceContext,
  conflict,
  invalidInput,
  iso,
  keepValidLinks,
  newId,
  picksForTier,
  planIdempotencyKey,
  PLAN_JOB_TIMEOUT_MS,
  SCENE_JOB_TIMEOUT_MS,
  PLAN_MAX_ATTEMPTS,
  systemClock,
  type Clock,
  type HashFactory,
  type Job,
  type JobQueue,
  type NewIdea,
  type PlanPayload,
  type Project,
  type Storage,
  type Repository,
  type Shot,
} from "@riff/core";
import { parseWorld, type Preferences } from "@riff/core";
import { withNewIdea } from "./last-plan.js";
import { decideFilmSpeech, fitShotsToVoices } from "./planner-sound.js";
import { syncVoiceWords } from "./cast-voice.js";
import type { VoiceStore } from "../voice/voice-store.js";
import { clientForRole } from "../provider/for-role.js";
import type { SecretBox } from "../secrets/secrets.js";
import type { ModelRoles, SettingsStore } from "../settings/settings-store.js";
import { RecipeStore, type RecipeRow } from "./recipes.js";
import { framedLines } from "./framed-lines.js";
import { assertOwnMedia, ownUses } from "./own-media.js";
import { linesAfterWords, specWithLines } from "./shot-lines.js";
import { enqueueVideoJob } from "./video-api.js";
import { loadRoutingPolicy } from "../settings/routing-policy.js";
import type { AgentLog } from "../ledger/agent-log.js";
import type { GateStore } from "../ledger/gates.js";
import type { Ledger } from "../ledger/reservations.js";

/** The picks a text call runs with, a role left empty filled from the Medium set. */
function filledRoles(settings: SettingsStore): ModelRoles {
  const roles = settings.getModelRoles();
  if (roles.planner) return roles;
  const extras = Object.fromEntries(Object.entries(roles).filter(([, v]) => v)) as Partial<ModelRoles>;
  return { ...picksForTier("medium"), ...extras };
}

async function allShots(repository: Repository, projectId: string): Promise<Shot[]> {
  const items: Shot[] = [];
  let cursor: string | undefined;
  for (;;) {
    const page = await repository.listShots(projectId, cursor ? { cursor, limit: 200 } : { limit: 200 });
    items.push(...page.items);
    if (!page.nextCursor) break;
    cursor = page.nextCursor;
  }
  return items;
}

export async function findPlannerProject(repository: Repository, ownerId: string, projectId?: string | null) {
  if (projectId) {
    const project = await repository.getProject(projectId);
    if (!project || project.ownerId !== ownerId) throw invalidInput("That project was not found.", "Pick another project.");
    return project;
  }
  return (await repository.listProjects(ownerId, { limit: 1 })).items[0] ?? null;
}

export async function listPlannerProjects(repository: Repository, ownerId: string) {
  const projects = []; let cursor: string | undefined;
  do {
    const page = await repository.listProjects(ownerId, { limit: 200, cursor });
    projects.push(...page.items); cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return projects;
}

/** A name the person never chose: "Untitled 3", or "Short" from before projects were numbered. The first plan replaces it. */
export function isPlaceholderTitle(title: string): boolean {
  return /^(Untitled \d+|Short)$/.test(title.trim());
}

/** Whether any take, picture or clip was ever made in a project. */
async function projectHasTakes(repository: Repository, ownerId: string, projectId: string): Promise<boolean> {
  let cursor: string | null = null;
  do {
    const page = await repository.listGenerations(ownerId, cursor ? { cursor, limit: 200 } : { limit: 200 });
    if (page.items.some((row) => (row.params as { projectId?: unknown } | null)?.projectId === projectId)) return true;
    cursor = page.nextCursor ?? null;
  } while (cursor);
  return false;
}

/** A world nobody has put anything in: no brief, no story, no place, no format, no cast, no look, no track. */
function blankWorld(raw: unknown): boolean {
  const world = parseWorld(raw);
  const memory = world.memory;
  return !world.logline.trim() && !world.story.trim() && !world.scene && !world.format && !(world.shots ?? []).length
    && !(memory?.cast.length) && !(memory?.rules.length) && !(memory?.sceneReferences.length) && !memory?.look.stylePackId && !memory?.look.lookPresetId && !memory?.look.notes && !world.sound?.music && !world.sound?.endCard;
}

async function nextUntitled(repository: Repository, ownerId: string): Promise<string> {
  const used = (await listPlannerProjects(repository, ownerId)).map((p) => Number(/^Untitled (\d+)$/.exec(p.title)?.[1] ?? 0));
  return `Untitled ${Math.max(0, ...used) + 1}`;
}

export async function ensurePlannerProject(opts: {
  ownerId: string;
  projectId?: string;
  repository: Repository;
  clock?: Clock;
}) {
  const existing = await findPlannerProject(opts.repository, opts.ownerId, opts.projectId);
  if (existing) return existing;
  return createEmptyPlannerProject(opts);
}

/**
 * A blank short to start in. Always a new one, unless `reuseEmpty` is set (the New project button sets it): then a project
 * the person never touched (the name Riff gave it, no shots, no brief, no cast) is handed back and not made again, so
 * pressing New project twice, or leaving one unused, never piles up empty "Untitled" projects. Anything the person put in a
 * project makes it theirs, and a new one is made.
 */
export async function createEmptyPlannerProject(opts: {
  ownerId: string;
  repository: Repository;
  clock?: Clock;
  reuseEmpty?: boolean;
  /** Whether a project has work of any kind in the queue (a take being made in Create has no shot and no brief). */
  hasWork?: (projectId: string) => Promise<boolean>;
}) {
  const clock = opts.clock ?? systemClock;
  const now = iso(clock.now());
  for (const project of opts.reuseEmpty ? await listPlannerProjects(opts.repository, opts.ownerId) : []) {
    if (!isPlaceholderTitle(project.title) || !blankWorld(project.world)) continue;
    if ((await opts.repository.listShots(project.id, { limit: 1 })).items.length) continue;
    // A project used only in Create has takes and no plan: it is not empty.
    if (await projectHasTakes(opts.repository, opts.ownerId, project.id) || await opts.hasWork?.(project.id)) continue;
    return opts.repository.saveProject({ ...project, updatedAt: now });
  }
  return opts.repository.saveProject({
    id: newId("project", clock),
    ownerId: opts.ownerId,
    title: await nextUntitled(opts.repository, opts.ownerId),
    aspectRatio: "16:9",
    world: emptyWorld(),
    createdAt: now,
    updatedAt: now,
  });
}

/** What the project already has for a format's required inputs. */
export function formatInputs(world: import("@riff/core").Project["world"]): { product: boolean; track: boolean } {
  return {
    product: (world.memory?.cast ?? []).some((item) => item.kind === "product" && item.references.length > 0 && !item.missing),
    track: Boolean(world.sound?.music?.assetId),
  };
}

/** A new project started from a different brief keeps the cast and product, look, rules, scenes and sound. The brief and shots start fresh. */
export function carriedWorld(world: import("@riff/core").Project["world"]): import("@riff/core").Project["world"] {
  const copy = structuredClone(world);
  const memory = copy.memory ? { ...copy.memory, revision: 0 } : undefined;
  return { ...emptyWorld(), scene: copy.scene, format: copy.format, ...(copy.genre ? { genre: copy.genre } : {}), ...(copy.defaults ? { defaults: copy.defaults } : {}), ...(copy.sceneNotes ? { sceneNotes: copy.sceneNotes } : {}), ...(memory ? { memory } : {}), ...(copy.sound ? { sound: copy.sound } : {}), ...(copy.models ? { models: copy.models } : {}) };
}

/** A film planned again in a new project is told apart from the one it leaves: "Night Train" is followed by "Night Train 2". */
function nextTitle(title: string, before: string): string {
  const count = before === title ? 1 : before.startsWith(`${title} `) ? Number(before.slice(title.length + 1)) : NaN;
  return Number.isInteger(count) && count > 0 ? `${title} ${count + 1}` : title;
}

export async function enqueuePlanJob(opts: {
  ownerId: string;
  projectId?: string;
  body: {
    projectId?: string;
    newProject?: boolean;
    replanIndices?: number[];
    baseShots?: PlanPayload["baseShots"];
    short?: string;
    storyHelp?: boolean;
    format?: string | null;
    genre?: string | null;
    aspectRatio?: unknown;
    replace?: boolean;
    /** Another idea for a film that has a plan: what the film becomes with it. Nothing of the film changes before that plan is ready. */
    newIdea?: NewIdea;
    retry?: boolean;
    variant?: PlanPayload["variant"];
    references?: PlanPayload["references"];
    /** Brought pictures for the shots to start from, where the format starts from a picture. */
    starts?: PlanPayload["starts"];
    /** What the script calls the attached places (`PlanPayload.placeNames`). */
    placeNames?: PlanPayload["placeNames"];
    groupId?: string;
  };
  queue: JobQueue;
  settings: SettingsStore;
  storage?: Storage;
  dataDir?: string;
  secrets: SecretBox;
  repository: Repository;
  hash: HashFactory;
  clock?: Clock;
}): Promise<Job<PlanPayload>> {
  const clock = opts.clock ?? systemClock;
  let project = await ensurePlannerProject({ ownerId: opts.ownerId, repository: opts.repository, clock, projectId: opts.body.projectId ?? opts.projectId });
  const short = typeof opts.body.short === "string" ? opts.body.short.trim() : "";
  if (!short) throw invalidInput("Describe the short and plan the shots.", "");
  const groupId = typeof opts.body.groupId === "string" ? opts.body.groupId.trim() : "";
  if (!groupId || groupId.length > 80) throw invalidInput("The session is not valid.", "Reload the page.");
  const roles = filledRoles(opts.settings);
  clientForRole({ roles, role: "planner", getKey: (kind) => opts.secrets.getText(kind) });
  const asFound = (row: Project) => (opts.body.newIdea ? withNewIdea(row, opts.body.newIdea) : row);
  // A format that sells something or cuts to a track cannot be planned without it. Checked before any new project is made,
  // so a refused plan never leaves a stray project behind; a new project carries the same cast and sound, so the answer holds.
  if (!opts.body.variant && !opts.body.baseShots?.length && !opts.body.replanIndices?.length) {
    const blocked = formatBlocker(planTemplate(typeof opts.body.format === "string" ? opts.body.format : null), formatInputs(asFound(project).world));
    if (blocked) throw invalidInput(blocked, "Open Plan options to add it.");
  }
  if (opts.body.variant || (opts.body.newProject && (project.world.logline || (await allShots(opts.repository, project.id)).length > 0))) {
    const now = iso(clock.now());
    project = await opts.repository.saveProject({ ...project, id: newId("project", clock), title: opts.body.variant ? `${project.title} · ${opts.body.variant.setting}` : nextTitle(briefTitle(short), project.title),
      world: opts.body.variant ? { ...project.world, shots: [], variantOf: project.world.variantOf ?? project.id, variant: opts.body.variant } : carriedWorld(project.world), createdAt: now, updatedAt: now });
  }
  // The film as this plan will find it.
  const film = asFound(project);
  const existing = await allShots(opts.repository, project.id);
  const replace = opts.body.replace === true || Boolean(opts.body.newIdea);
  if (existing.length > 0 && !replace && !opts.body.retry && !opts.body.replanIndices?.length) {
    throw conflict(
      "Replace the shot list? This removes shots that have not been generated.",
      existing.some((row) => row.latestGenerationId) ? "Finished shots stay." : "Confirm replace, then plan again.",
    );
  }
  // An ad format suggests its ratio only while the person has not chosen one.
  const requested = isAspectRatio(opts.body.aspectRatio) ? opts.body.aspectRatio : null;
  const suggested = requested ?? (film.aspectSource === "user" ? null : adFormat(typeof opts.body.format === "string" ? opts.body.format : null)?.aspect ?? null);
  const named = isPlaceholderTitle(film.title) ? briefTitle(short) : null;
  const next = { ...(suggested && suggested !== film.aspectRatio ? { aspectRatio: suggested } : {}), ...(named ? { title: named } : {}) };
  if (!opts.body.newIdea && (project.world.logline !== short || Object.keys(next).length)) {
    project = await opts.repository.saveProject({ ...project, ...next, world: { ...project.world, logline: short } });
  }
  const starts = await ownUses({ repository: opts.repository, ownerId: opts.ownerId, uses: opts.body.starts ?? [] });
  const payload = assertPlanPayload({
    ...emptyPlanPayload(),
    projectId: project.id,
    short,
    storyHelp: opts.body.storyHelp === true,
    format: typeof opts.body.format === "string" ? opts.body.format : null,
    genre: opts.body.genre ?? null,
    replace,
    ...(opts.body.newIdea ? { newIdea: { ...opts.body.newIdea, ...next } } : {}),
    ...(opts.body.replanIndices?.length ? { replanIndices: opts.body.replanIndices } : {}),
    variant: opts.body.variant ?? null,
    ...(opts.body.baseShots ? { baseShots: opts.body.baseShots } : {}),
    // Only what is attached counts: the request's own list, else the project cast chosen on Idea or Shots.
    references: await ownUses({ repository: opts.repository, ownerId: opts.ownerId, uses: opts.body.references ?? film.world.defaults?.references ?? [] }),
    ...(starts.length ? { starts } : {}),
    ...(opts.body.placeNames ? { placeNames: opts.body.placeNames } : {}),
  });
  const keyHash = opts.hash();
  const baseKey = planIdempotencyKey(payload, keyHash);
  const sameKey = `${baseKey}:${project.updatedAt}`;
  const idempotencyKey = opts.body.retry ? `${baseKey}:${newId("job", clock)}` : sameKey;
  return opts.queue.enqueue<PlanPayload>({
    ownerId: opts.ownerId,
    kind: "plan",
    payload,
    groupId,
    idempotencyKey,
    // A plan that failed or was cancelled never blocks planning the same text again.
    freshIfDead: true,
    timeoutMs: PLAN_JOB_TIMEOUT_MS,
    maxAttempts: PLAN_MAX_ATTEMPTS,
  });
}

/** Improve one prompt. It is a plan job in `improve` mode, so it shares the planner's timeouts, call caps and repair retry. */
export async function enqueueImproveJob(opts: {
  ownerId: string;
  projectId: string;
  groupId: string;
  prompt: string;
  modelId: string | null;
  imageToVideo?: boolean;
  castNames?: string[];
  media?: "video" | "image";
  context?: string;
  maxChars?: number | null;
  planner?: boolean;
  shot?: { id: string; film: string[]; facts: string[] };
  queue: JobQueue;
  settings: SettingsStore;
  secrets: SecretBox;
  repository: Repository;
  hash: HashFactory;
}): Promise<Job<PlanPayload>> {
  const prompt = opts.prompt.trim();
  if (!prompt) throw invalidInput("Write your prompt first.", "");
  const project = await opts.repository.getProject(opts.projectId);
  if (!project || project.ownerId !== opts.ownerId) throw invalidInput("That project was not found.", "Pick another project.");
  clientForRole({ roles: filledRoles(opts.settings), role: "planner", getKey: (kind) => opts.secrets.getText(kind) });
  const payload = assertPlanPayload({
    ...emptyPlanPayload(), projectId: project.id, short: prompt, mode: "improve",
    improve: { modelId: opts.modelId, imageToVideo: opts.imageToVideo === true, castNames: opts.castNames ?? [], ...(opts.media === "image" ? { media: "image" } : {}), ...(opts.context ? { context: opts.context } : {}), ...(opts.maxChars ? { maxChars: opts.maxChars } : {}), ...(opts.planner ? { planner: true } : {}), ...(opts.shot ? { shot: opts.shot } : {}) },
  });
  return opts.queue.enqueue<PlanPayload>({
    ownerId: opts.ownerId, kind: "plan", payload, groupId: opts.groupId,
    idempotencyKey: planIdempotencyKey(payload, opts.hash()), freshIfDead: true, timeoutMs: PLAN_JOB_TIMEOUT_MS, maxAttempts: PLAN_MAX_ATTEMPTS,
  });
}

/** Tailor a Recast direction: a plan job in `tailor` mode, on the planner model, with the room and Riff's words to leave out. */
export async function enqueueTailorJob(opts: { ownerId: string; projectId: string; groupId: string; prompt: string; tailor: NonNullable<PlanPayload["tailor"]>; queue: JobQueue; settings: SettingsStore; secrets: SecretBox; repository: Repository; hash: HashFactory }): Promise<Job<PlanPayload>> {
  const project = await opts.repository.getProject(opts.projectId);
  if (!project || project.ownerId !== opts.ownerId) throw invalidInput("That project was not found.", "Pick another project.");
  clientForRole({ roles: filledRoles(opts.settings), role: "planner", getKey: (kind) => opts.secrets.getText(kind) });
  const payload = assertPlanPayload({ ...emptyPlanPayload(), projectId: project.id, short: opts.prompt.trim(), mode: "tailor", tailor: opts.tailor });
  return opts.queue.enqueue<PlanPayload>({
    ownerId: opts.ownerId, kind: "plan", payload, groupId: opts.groupId,
    idempotencyKey: planIdempotencyKey(payload, opts.hash()), freshIfDead: true, timeoutMs: PLAN_JOB_TIMEOUT_MS, maxAttempts: PLAN_MAX_ATTEMPTS,
  });
}

/** Draft a 3D layout scene for a blocked shot. A plan job in `scene` mode, so it shares the planner's timeouts, call caps and repair retry. */
export async function enqueueSceneJob(opts: {
  ownerId: string;
  projectId: string;
  groupId: string;
  /** The request text, from `sceneRequestText`. */
  request: string;
  /** Look at drawn frames of the draft and fix what is wrong, with up to two vision calls. */
  revise?: boolean;
  /** The saved shot the layout is for; it must belong to the project. */
  shotId?: string;
  queue: JobQueue;
  settings: SettingsStore;
  secrets: SecretBox;
  repository: Repository;
  hash: HashFactory;
}): Promise<Job<PlanPayload>> {
  const request = opts.request.trim();
  if (!request) throw invalidInput("Describe the shot first.", "");
  const project = await opts.repository.getProject(opts.projectId);
  if (!project || project.ownerId !== opts.ownerId) throw invalidInput("That project was not found.", "Pick another project.");
  clientForRole({ roles: filledRoles(opts.settings), role: "planner", getKey: (kind) => opts.secrets.getText(kind) });
  if (opts.revise) clientForRole({ roles: filledRoles(opts.settings), role: "qaVision", getKey: (kind) => opts.secrets.getText(kind) });
  let continuity = "";
  if (opts.shotId) {
    const shot = await opts.repository.getShot(opts.shotId);
    if (!shot || shot.projectId !== project.id) throw invalidInput("That shot was not found.", "Reload the page.");
    // A Planner shot's layout starts from where the shot before it ended (people, poses, camera side).
    continuity = await continuityFor(opts.repository, shot);
  }
  const payload = assertPlanPayload({ ...emptyPlanPayload(), projectId: project.id, short: continuity ? `${request}\n${continuity}` : request, mode: "scene", ...(opts.revise ? { revise: true } : {}), ...(opts.shotId ? { sceneShotId: opts.shotId } : {}) });
  return opts.queue.enqueue<PlanPayload>({
    ownerId: opts.ownerId, kind: "plan", payload, groupId: opts.groupId,
    idempotencyKey: planIdempotencyKey(payload, opts.hash()), freshIfDead: true, timeoutMs: SCENE_JOB_TIMEOUT_MS, maxAttempts: PLAN_MAX_ATTEMPTS,
  });
}

export function sequenceForShot(shot: Shot, prior?: SequenceContext, scene?: import("@riff/core").ProjectWorld["scene"], projectStyle?: string | null): SequenceContext {
  return prior ?? { ...(scene ? { scene } : {}), references: [...shot.references], stylePresetId: shot.stylePresetId ?? projectStyle ?? null, mood: shot.mood, lighting: shot.lighting, seedPolicy: "fixed", seed: Math.abs(systemClock.now()) % 2_147_483_647 };
}
export function shotWithContext(shot: Shot, context: SequenceContext, format?: string | null): string {
  shot = shotAsWritten(shot);
  // The angles of a shot are told by the second, and it may have been given another length since.
  if (shot.spec?.angles?.length) shot = { ...shot, prompt: runToSend(shot.prompt, shot.durationSec) };
  // A self-filmed format leads with how the camera frames, so the model reads it before anything else. A product or
  // detail shot, and a shot drawn from a layout, keep their own framing, and a shot cut between angles has one in each of them.
  const held = shot.cameraPresetId === "static" ? SELF_FILMED_FRAMING_STILL : SELF_FILMED_FRAMING;
  const selfFilmed = selfFilmedFormat(format) && !shot.spec?.blocking && !shot.spec?.angles?.length && shot.framing !== "insert" && shot.framing !== "product" && !shot.prompt.includes(SELF_FILMED_FRAMING) ? held : "";
  // A shot set in one of several places carries its own setting and light instead of the sequence's one place.
  const own = shot.spec?.setting?.trim();
  // Nor is the sequence's place sent with words that say the shot is somewhere else.
  if (!own && context.scene && saysElsewhere(shot.prompt, `${context.scene.setting} ${context.scene.props}`)) { const { scene: _left, ...rest } = context; context = rest; }
  if (own) context = { ...context, ...(context.scene ? { scene: { ...context.scene, setting: own, lighting: shot.spec?.light?.trim() || context.scene.lighting } } : { scene: { setting: own, lighting: shot.spec?.light?.trim() ?? "", props: "", colours: "", camera: "" } }) };
  // A shot with its own move keeps it alone: the scene's general camera next to it asked for two different moves.
  const motion = shot.spec?.camera?.motion?.trim();
  const ownCamera = Boolean(shot.cameraPresetId) || Boolean(motion && motion !== "static");
  // One mood and one light: the shot's own, else the run's. Both at once ("tense" then "joyful") contradicted each other.
  const mood = shot.mood || context.mood;
  const light = (shot.lighting || context.lighting).replace(/-/g, " ");
  return [selfFilmed, /\b(?:close-up|medium shot|wide shot|long shot|establishing|over-the-shoulder)\b/i.test(shot.prompt.slice(0, 60)) ? "" : framingPhrase(shot.framing), shot.prompt, context.scene ? [["Scene", context.scene.setting], ["Props", context.scene.props], ["Colours", context.scene.colours], ["Scene lighting", context.scene.lighting], ["Scene camera", ownCamera ? "" : context.scene.camera]].filter(([, text]) => text?.trim()).map(([label, text]) => `${label}: ${text!.trim().replace(/[.\s]+$/, "")}.`).join(" ") : "", mood ? `Mood: ${mood}.` : "", light ? `Lighting: ${light}.` : ""].filter(Boolean).join(" ");
}

/**
 * The spec a shot's clip compiles from. Its camera move is the shot's own Movement: with one chosen, the planner's free words
 * for the move are not added again, so the prompt never carries two different moves.
 */
export function sentSpec(shot: Shot, aspect: import("@riff/core").AspectRatio, cast: ReadonlyArray<{ id: string; kind: string }> = []): Record<string, unknown> {
  shot = shotAsWritten(shot);
  const spec = (shot.spec ?? {}) as Record<string, unknown>;
  const camera = { ...((spec.camera as Record<string, unknown> | undefined) ?? { motion: "static", open: true }) };
  // Another Movement than the one it was planned with is the one it is made and checked with.
  if (shot.cameraPresetId && shot.cameraPresetId !== camera.presetId) { camera.motion = shot.cameraPresetId.replace(/-/g, " "); delete camera.open; }
  if (shot.cameraPresetId) camera.presetId = shot.cameraPresetId; else delete camera.presetId;
  // A shot cut between angles is made from the list of them in its words, and checked against that list, whoever wrote it last.
  const angles = shot.spec?.angles?.length ? anglesAsWritten(runToSend(shot.prompt, shot.durationSec), shot.spec.angles, shot.spec.sound?.dialogue, (shot.spec.subjects ?? []).filter((row) => cast.find((item) => item.id === row.castId)?.kind !== "product").map((row) => row.label)) : null;
  return { ...spec, camera, ...(angles ? { angles } : {}), durationSec: shot.durationSec, aspect };
}

type ShotRunOpts = {
  /** The saved voices of the cast: their words go on each speaker's lines. */
  voices?: VoiceStore;
  log?: AgentLog;
  /** So a set of several takes is checked against the project's call cap before any is queued. */
  ledger?: Ledger;
  ownerId: string;
  projectId?: string;
  groupId: string;
  generateAudio?: boolean;
  joinAfter?: boolean;
  queue: JobQueue;
  settings: SettingsStore;
  storage?: Storage;
  dataDir?: string;
  secrets: SecretBox;
  repository: Repository;
  gates: GateStore;
  hash: HashFactory;
  clock?: Clock;
};

/**
 * Render the shot at `index`. It carries on into the next shot only when that shot continues from it;
 * a hard cut starts a segment of its own (see `startLaterSegments`).
 */
/** A run of shots drawn as one clip: their joined scene, their words in order, and where each sits in the clip. */
type GroupRun = { shotIds: string[]; scene: import("@riff/core").SceneSpec; trims: Array<{ inMs: number; outMs: number }> };

async function enqueueShotAt(opts: ShotRunOpts, index: number, inherited?: import("@riff/core").SequenceContext, group?: GroupRun) {
  const project = await ensurePlannerProject({ ownerId: opts.ownerId, repository: opts.repository, clock: opts.clock, projectId: opts.projectId });
  const shots = await allShots(opts.repository, project.id);
  const shot = shots[index];
  if (!shot) throw invalidInput("Plan the shots first.", "");
  if (!shot.prompt.trim()) throw invalidInput("This shot needs a prompt.", "");
  if (shot.spec?.blocking && !shot.spec.scene) throw invalidInput("Draft the layout for this shot first, or turn blocking off.", "");
  const following = shots[index + 1];
  const next = following && following.cut === "continue" ? following : undefined;
  const sequence = sequenceForShot(shot, inherited, project.world.scene, project.world.memory?.look.stylePackId);
  // One route for the whole film, decided from its video model and kept once a clip exists: a film never mixes routes.
  const settled = await decideFilmSpeech({ project, shots, settings: opts.settings, repository: opts.repository, clock: opts.clock });
  const filmSpeaks = effectiveTalking(settled.world.sound ?? DEFAULT_SOUND) === "native";
  // The words for each speaker's voice are the ones saved with their Library person, so a line is described the same
  // way in every plan and project. The saved sample itself is added where the take is sent.
  const speakers = (shot.spec?.sound?.dialogue ?? []).map((row) => row.who);
  const voiced = opts.voices && speakers.length ? await syncVoiceWords({ ownerId: opts.ownerId, repository: opts.repository, voices: opts.voices, clock: opts.clock, project: settled, speakers }) : settled;
  void voiced;
  const uses = shot.references;
  // A blocked shot sends only its set picture (the empty place): a composed picture fights the layout's camera and poses.
  const start = sentStartPicture(shot);
  const inputs = framedInputs(uses, start, sequence.stylePresetId);
  // A grouped run says each shot in order, with where it sits in the clip; the layout carries the cuts.
  const members = group ? group.shotIds.map((id) => shots.find((row) => row.id === id)!) : [];
  const refused = leftOutFor(await shotRefusals(opts.queue, opts.ownerId), shot, project.world);
  const words = group
    ? members.map((m, i) => `Shot ${i + 1} (${(group.trims[i]!.inMs / 1000).toFixed(1)} to ${(group.trims[i]!.outMs / 1000).toFixed(1)} s): ${shotWithContext(m, sequence, project.world.format)}`).join(" ")
    : shotWithContext(arrivingOf(shot.spec?.subjects) === "all" ? { ...shot, prompt: withEmptyOpening(shot.prompt) } : shot, sequence, project.world.format);
  return enqueueVideoJob({ storage: opts.storage, dataDir: opts.dataDir, log: opts.log, ...(opts.ledger ? { ledger: opts.ledger } : {}),
    ownerId: opts.ownerId,
    body: {
      prompt: [words, ...(await framedLines(opts.repository, uses, start, sequence.stylePresetId, group ? null : shot.spec?.angles?.length ? "in-angles" : arrivingOf(shot.spec?.subjects), turnsIn(shot.spec)))].join(" "),
      shotCut: shot.cut,
      // The model the person chose for this shot, when they chose one: it stands, and nothing is routed in its place.
      ...(shotClipModel(shot, project.world) ? { modelOverride: shotClipModel(shot, project.world) } : {}),
      spec: sentSpec(shot, project.aspectRatio, project.world.memory?.cast),
      // A blocked shot sends its saved scene as the layout; the scene sets length, shape and camera. A run sends its joined scene.
      ...(group ? { layout: { sceneSpec: group.scene, presetId: null }, shotGroup: { shotIds: group.shotIds, trims: group.trims } } : shot.spec?.blocking ? { layout: { presetId: shot.cameraPresetId } } : {}),
      durationSec: group ? group.scene.durationSec : shot.durationSec,
      aspectRatio: project.aspectRatio,
      ...(project.aspectSource === "user" ? { strictOutput: true } : {}),
      cameraPresetId: shot.cameraPresetId,
      stylePresetId: inputs.stylePresetId,
      seed: sequence.seed,
      references: inputs.references,
      startImageAssetId: start,
      mode: start ? "image" : "text",
      // With the video model's own sound chosen for the short (or followed from its playbook), clips ask for sound unless this run
      // says otherwise.
      generateAudio: (opts.generateAudio ?? filmSpeaks) === true,
      joinAfter: opts.joinAfter,
      groupId: opts.groupId,
      projectId: project.id,
      shotId: shot.id,
      thenShotId: group ? null : next?.id ?? null,
      ...(refused.length ? { rejectedFaceModels: refused } : {}),
    },
    sequence,
    queue: opts.queue,
    settings: opts.settings,
    secrets: opts.secrets,
    repository: opts.repository,
    gates: opts.gates,
    hash: opts.hash,
  });
}

/** Hard cuts have no frame to wait for, so every segment after `from` starts at once instead of after the one before it. */
async function startLaterSegments(opts: ShotRunOpts, from: number, inherited: import("@riff/core").SequenceContext | undefined) {
  const project = await ensurePlannerProject({ ownerId: opts.ownerId, repository: opts.repository, clock: opts.clock, projectId: opts.projectId });
  const shots = await allShots(opts.repository, project.id);
  const started: Job[] = [];
  for (let i = from + 1; i < shots.length; i += 1) {
    const shot = shots[i]!;
    if (shot.cut !== "hard" || !shot.prompt.trim()) continue;
    started.push(await enqueueShotAt(opts, i, inherited));
  }
  return started;
}

/**
 * Before anything is queued, every shot about to be made is routed again. A shot no model can make stops the run here, with
 * the fix, instead of failing when it runs or being left out without a word.
 */
async function assertShotRoutes(opts: ShotRunOpts, projectId: string, shotIds?: readonly string[]): Promise<void> {
  if (!opts.storage) return;
  // A talking shot about to be made for the first time is as long as its voice, when that voice exists.
  const owned = await opts.repository.getProject(projectId);
  if (owned) await fitShotsToVoices({ ownerId: opts.ownerId, project: owned, shots: await allShots(opts.repository, projectId), queue: opts.queue, repository: opts.repository, clock: opts.clock });
  const summary = await refreshShotRoutes({ sending: true, settings: opts.settings, secrets: opts.secrets, repository: opts.repository, storage: opts.storage, dataDir: opts.dataDir ?? "", ownerId: opts.ownerId, projectId, clock: opts.clock, runs: await routedRuns(opts.repository, projectId, opts.dataDir), ...(shotIds ? { only: shotIds } : {}) });
  const refused = routeRefusal(summary, shotIds);
  if (refused) throw invalidInput(refused.message, refused.fix);
}

export async function enqueueShotOne(opts: ShotRunOpts) {
  const project = await ensurePlannerProject({ ownerId: opts.ownerId, repository: opts.repository, clock: opts.clock, projectId: opts.projectId });
  assertFilmApproved(project, await allShots(opts.repository, project.id));
  await assertShotRoutes(opts, project.id);
  const runs = project.world.multiShotClips ? groupedRuns(await allShots(opts.repository, project.id), opts.dataDir) : [];
  if (!runs.length) {
    const first = await enqueueShotAt(opts, 0);
    await startLaterSegments(opts, 0, (first.payload as import("@riff/core").VideoPayload).sequence);
    return first;
  }
  // Several blocked shots in one place as one clip with cuts (a project setting). Every other shot is made as before.
  const shots = await allShots(opts.repository, project.id);
  const head = new Map(runs.map((run) => [run.shotIds[0]!, run]));
  const inside = new Set(runs.flatMap((run) => run.shotIds.slice(1)));
  let first: Awaited<ReturnType<typeof enqueueShotAt>> | undefined;
  let inherited: import("@riff/core").SequenceContext | undefined;
  for (let i = 0; i < shots.length; i += 1) {
    const shot = shots[i]!;
    if (inside.has(shot.id) || (i > 0 && (shot.cut !== "hard" || !shot.prompt.trim()))) continue;
    const run = head.get(shot.id);
    let job: Awaited<ReturnType<typeof enqueueShotAt>>;
    try {
      job = await enqueueShotAt(opts, i, inherited, run);
    } catch (error) {
      // No route takes this run as one clip: its shots are made one by one, as before.
      if (!run || !isRiffError(error) || error.code !== "invalid_input") throw error;
      job = await enqueueShotAt(opts, i, inherited);
      for (const id of run.shotIds.slice(1)) await enqueueShotAt(opts, shots.findIndex((row) => row.id === id), inherited);
    }
    if (i === 0) inherited = (job.payload as import("@riff/core").VideoPayload).sequence;
    first ??= job;
  }
  return first!;
}

/**
 * The runs of blocked shots that can be one clip on a route that follows cuts: inside the longest clip such a route makes and
 * the number of shots its playbook says one clip holds (the scene's own cut limit when it lists none).
 */
/** The runs a project's blocked shots are sent as, in the shape the route reads: empty unless the short makes several shots as one clip. */
export async function routedRuns(repository: Repository, projectId: string, dataDir?: string): Promise<Array<{ shotIds: string[]; durationSec: number; cuts: number[] }>> {
  const project = await repository.getProject(projectId);
  if (!project?.world.multiShotClips) return [];
  return groupedRuns(await allShots(repository, projectId), dataDir).map((run) => ({ shotIds: run.shotIds, durationSec: run.scene.durationSec, cuts: [...((run.scene as { cuts?: readonly number[] }).cuts ?? [])] }));
}

function groupedRuns(shots: Shot[], dataDir?: string): GroupRun[] {
  const routes = Object.entries(loadRoutingPolicy(dataDir ?? "").policy.models).filter(([, row]) => row.layoutCuts);
  if (!routes.length) return [];
  const maxSeconds = Math.max(...routes.map(([, row]) => row.durationSec?.[1] ?? SCENE_LIMITS.maxDurationSec));
  const maxShots = Math.max(...routes.map(([key]) => playbookFor(key.split(":").slice(1).join(":")).clipShotsMax ?? SCENE_LIMITS.maxCuts + 1));
  const groupable = shots.map(shotAsWritten).map((shot) => ({ id: shot.id, durationSec: shot.spec?.scene?.durationSec ?? shot.durationSec, ...(shot.spec?.blocking && shot.spec.scene ? { scene: shot.spec.scene } : {}), ...(shot.spec?.setting ? { place: shot.spec.setting } : {}), cut: shot.cut }));
  return groupRuns(groupable, { maxSeconds, maxShots }).map((ids) => {
    const scenes = ids.map((id) => shots.find((row) => row.id === id)!.spec!.scene!);
    const { scene } = joinScenes(scenes);
    return { shotIds: ids, scene, trims: cutTrims(scenes.map((s) => s.durationSec)) };
  });
}

export async function enqueueVariantSet(opts: {
  ownerId: string;
  projectId?: string;
  short: string;
  format: string;
  aspectRatio?: unknown;
  groupId: string;
  references?: PlanPayload["references"];
  queue: JobQueue;
  settings: SettingsStore;
  storage?: Storage;
  dataDir?: string;
  secrets: SecretBox;
  repository: Repository;
  hash: HashFactory;
  clock?: Clock;
}): Promise<Job<PlanPayload>[]> {
  const format = adFormat(opts.format);
  if (!format) throw invalidInput("Pick an ad format first.", "");
  const variants: Array<PlanPayload["variant"]> = [
    { setting: "format", value: format.id },
    // Another way in, said for this kind of film: a story has no product to open on.
    { setting: "hook", value: planTemplate(format.id)?.otherOpening ?? `${format.hook} Open on the product.` },
    { setting: "length", value: "6" },
  ];
  const parent = await ensurePlannerProject({ ownerId: opts.ownerId, repository: opts.repository, projectId: opts.projectId, clock: opts.clock });
  const parentShots = await allShots(opts.repository, parent.id);
  const baseShots = await Promise.all(parentShots.map(async ({ latestGenerationId, prompt, durationSec, cameraPresetId, stylePresetId, mood, lighting, cut, references, framing, spec }) => {
    const generation = latestGenerationId ? await opts.repository.getGeneration(latestGenerationId) : null;
    return { prompt, durationSec, cameraPresetId, stylePresetId, mood, lighting, cut, framing, ...(spec ? { spec: plannedParts(spec) } : {}), references: generation?.references.length ? generation.references : references };
  }));
  const family = new Set((await listPlannerProjects(opts.repository, opts.ownerId)).filter(row => row.world.variantOf === (parent.world.variantOf ?? parent.id)).map(row => row.id));
  const prior: Job<PlanPayload>[] = []; let cursor: string | undefined;
  do {
    const page = await opts.queue.list({ ownerId: opts.ownerId, kind: ["plan"], groupId: opts.groupId }, { limit: 200, cursor });
    prior.push(...page.items.filter(job => { const p = job.payload as PlanPayload; return family.has(p.projectId) && p.short === opts.short && p.format === format.id && Boolean(p.variant); }) as Job<PlanPayload>[]);
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  const existing = variants.map(variant => prior.find(job => job.payload.variant?.setting === variant?.setting && job.payload.variant?.value === variant?.value));
  if (existing.every((job): job is Job<PlanPayload> => Boolean(job))) return existing;
  const jobs: Job<PlanPayload>[] = [];
  for (const [index, variant] of variants.entries()) {
    if (existing[index]) { jobs.push(existing[index]!); continue; }
    const job = await enqueuePlanJob({
      ...opts,
      body: {
        projectId: parent.id,
        baseShots,
        short: opts.short,
        format: format.id,
        aspectRatio: opts.aspectRatio,
        variant,
        replace: jobs.length === 0,
        retry: jobs.length > 0,
        references: mergeReferences(baseShots.flatMap(shot => shot.references), opts.references ?? []),
        groupId: opts.groupId,
      },
    });
    jobs.push(job);
  }
  return jobs;
}

export async function saveRecipe(opts: {
  ownerId: string;
  projectId?: string;
  name: string;
  repository: Repository;
  recipes: RecipeStore;
  clock?: Clock;
}): Promise<RecipeRow> {
  const name = opts.name.trim();
  if (!name) throw invalidInput("The recipe needs a name.", "");
  const clock = opts.clock ?? systemClock;
  const project = await ensurePlannerProject({ ownerId: opts.ownerId, repository: opts.repository, clock, projectId: opts.projectId });
  const shots = await allShots(opts.repository, project.id);
  if (shots.length === 0) throw invalidInput("Plan the shots first.", "");
  const avatars = (await opts.repository.listAvatars(opts.ownerId, { limit: 200 })).items;
  const refs = (await opts.repository.listReferences(opts.ownerId, undefined, { limit: 200 })).items;
  const assets = (await opts.repository.listAssets(opts.ownerId, undefined, { limit: 200 })).items;
  const valid = {
    avatars: new Set(avatars.map((row) => row.id)),
    references: new Set(refs.map((row) => row.id)),
    assets: new Set(assets.map((row) => row.id)),
  };
  const { variantOf: _family, variant: _variant, ...portableWorld } = project.world;
  const world = {
    ...portableWorld,
    shots: shots.map((shot) => ({
      prompt: shot.prompt,
      durationSec: shot.durationSec,
      cameraPreset: shot.cameraPresetId,
      mood: shot.mood,
      lighting: shot.lighting,
      cut: shot.cut,
      references: keepValidLinks(shot.references, valid),
    })),
  };
  const now = iso(clock.now());
  return await opts.recipes.save({
    id: newId("recipe", clock),
    ownerId: opts.ownerId,
    name,
    format: project.world.format ?? "custom",
    parentId: null,
    world,
    createdAt: now,
    updatedAt: now,
  });
}

export async function loadRecipe(opts: {
  ownerId: string;
  projectId?: string;
  recipeId: string;
  replace: boolean;
  repository: Repository;
  recipes: RecipeStore;
  clock?: Clock;
}): Promise<{ shotCount: number }> {
  const recipe = await opts.recipes.get(opts.recipeId);
  if (!recipe || recipe.ownerId !== opts.ownerId) throw invalidInput("That recipe was not found.", "Pick another.");
  const clock = opts.clock ?? systemClock;
  const project = await ensurePlannerProject({ ownerId: opts.ownerId, repository: opts.repository, clock, projectId: opts.projectId });
  const existing = await allShots(opts.repository, project.id);
  if (existing.length > 0 && !opts.replace) {
    throw conflict(
      "Replace the shot list? This removes shots that have not been generated.",
      existing.some((row) => row.latestGenerationId) ? "Finished shots stay." : "Confirm replace, then load again.",
    );
  }
  if (opts.replace) {
    for (const shot of existing) {
      if (shot.latestGenerationId) continue;
      await opts.repository.deleteShot(shot.id);
    }
  }
  const kept = (await allShots(opts.repository, project.id)).length;
  const now = iso(clock.now());
  const cameras = new Set(CAMERA_PRESETS.map((row) => row.id));
  const planned = Array.isArray(recipe.world.shots) ? recipe.world.shots : [];
  for (const [i, row] of planned.entries()) {
    if (!row || typeof row !== "object") continue;
    const rec = row as {
      prompt?: string;
      durationSec?: number;
      cameraPreset?: string | null;
      mood?: string;
      lighting?: string;
      framing?: string;
      cut?: string;
      references?: Shot["references"];
    };
    const prompt = typeof rec.prompt === "string" ? rec.prompt.trim() : "";
    if (!prompt) continue;
    const durationSec = typeof rec.durationSec === "number" && rec.durationSec >= 1 ? Math.round(rec.durationSec) : 4;
    await opts.repository.insertShot({
      id: newId("shot", clock),
      projectId: project.id,
      index: kept + i,
      title: `Shot ${kept + i + 1}`,
      prompt,
      durationSec,
      cameraPresetId: rec.cameraPreset && cameras.has(rec.cameraPreset) ? rec.cameraPreset : null,
      stylePresetId: null,
      startFrom: "blank",
      startImageAssetId: null,
      mood: typeof rec.mood === "string" ? rec.mood : "",
      lighting: typeof rec.lighting === "string" ? rec.lighting : "",
      framing: typeof rec.framing === "string" && isFramingOption(rec.framing) ? rec.framing : "",
      cut: rec.cut === "hard" ? "hard" : "continue",
      references: Array.isArray(rec.references) ? rec.references : [],
      latestGenerationId: null,
      trimInMs: 0,
      trimOutMs: null,
      createdAt: now,
      updatedAt: now,
    });
  }
  const { variantOf: _family, variant: _variant, ...portableWorld } = recipe.world;
  await opts.repository.saveProject({
    ...project,
    world: { ...project.world, ...portableWorld, logline: recipe.world.logline || project.world.logline },
    // A format the person chose wins over a recipe's own.
    aspectRatio: project.aspectSource === "user" ? project.aspectRatio : adFormat(recipe.format)?.aspect ?? project.aspectRatio,
    updatedAt: now,
  });
  return { shotCount: planned.length };
}

export async function resetPlannerShots(opts: {
  ownerId: string;
  projectId?: string;
  repository: Repository;
  ledger?: Ledger;
  scriptOnly?: boolean;
  clock?: Clock;
}): Promise<void> {
  const project = await findPlannerProject(opts.repository, opts.ownerId, opts.projectId);
  if (!project) return;
  const shots = await allShots(opts.repository, project.id);
  for (const shot of shots) await opts.repository.deleteShot(shot.id);
  const clock = opts.clock ?? systemClock;
  if (opts.scriptOnly) {
    const current = await findPlannerProject(opts.repository, opts.ownerId, project.id);
    if (!current) return;
    await opts.repository.saveProject({
      ...current,
      world: { ...current.world, logline: "", story: "", script: undefined, keptJoins: [], shots: [] },
      updatedAt: iso(clock.now()),
    });
    return;
  }
  await opts.repository.resetSequence(opts.ownerId, project.id);
  opts.ledger?.clearProject(project.id);
  // Starting over also forgets a chosen ratio, so the next Idea starts from the default again.
  await opts.repository.saveProject({
    ...project,
    aspectRatio: "16:9",
    aspectSource: "legacy",
    world: emptyWorld(),
    updatedAt: iso(clock.now()),
  });
}

/**
 * The models that refused each shot of this person's, by the shot's id: `all` of them, and those that refused over `faces` (a
 * known character, a real-looking face) and not over the request itself, which the same model may well take the next time.
 */
export type ShotRefusals = Map<string, { all: string[]; faces: string[] }>;
export async function shotRefusals(queue: JobQueue, ownerId: string): Promise<ShotRefusals> {
  const out: ShotRefusals = new Map();
  for (const job of (await queue.list({ ownerId, kind: ["video"], status: ["failed"] }, { limit: 50 })).items) {
    const payload = job.payload as { shotId?: string; model?: string; rejectedFaceModels?: string[] };
    if (!payload.shotId || job.error?.code !== "likeness_rejected") continue;
    const used = (job.checkpoint as { faceModel?: string } | null)?.faceModel ?? payload.model;
    const before = out.get(payload.shotId) ?? { all: [], faces: [] }, now = [...(payload.rejectedFaceModels ?? []), ...(used ? [used] : [])];
    out.set(payload.shotId, { all: [...new Set([...before.all, ...now])], faces: job.error.message === SAFETY_REFUSED ? before.faces : [...new Set([...before.faces, ...(used ? [used] : [])])] });
  }
  return out;
}

/**
 * The models left out when a shot is made or priced. With no model chosen for it, those that refused it before: it goes to
 * another one. A model the person chose, for the shot or the film, is asked every time: leaving it out for an earlier refusal
 * made every reshoot on another model, with nothing on the screen to say so.
 */
export function leftOutFor(refusals: ShotRefusals, shot: Pick<Shot, "id" | "spec">, world: Parameters<typeof shotClipModel>[1]): string[] {
  const refused = refusals.get(shot.id), chosen = shotClipModel(shot, world);
  if (!refused) return [];
  if (!chosen) return refused.all;
  const own = modelIdKey(chosen.id);
  return refused.faces.filter((id) => modelIdKey(id) !== own && !taskSiblings(own).includes(modelIdKey(id)));
}

export async function enqueueReshootShot(opts: {
  log?: AgentLog;
  ledger?: Ledger;
  ownerId: string;
  projectId?: string;
  groupId: string;
  shotId: string;
  generationId?: string | null;
  sequenceClipId?: string;
  generateAudio?: boolean;
  joinAfter?: boolean;
  startImageAssetId?: string | null;
  note?: string;
  /** Carry on into the shots after this one, as a first render does. A plain reshoot stops here. */
  continueAfter?: boolean;
  /** Told which take was set aside. A mark-up note makes it a rejection, otherwise a reshoot. */
  onVerdict?: (v: { jobId: string; verdict: "reshot" | "rejected"; note: string }) => Promise<void> | void;
  queue: JobQueue;
  settings: SettingsStore;
  storage?: Storage;
  dataDir?: string;
  secrets: SecretBox;
  repository: Repository;
  gates: GateStore;
  hash: HashFactory;
  clock?: Clock;
}) {
  const shot = await opts.repository.getShot(opts.shotId);
  if (!shot) throw invalidInput("That shot was not found.", "Reload the page.");
  const project = await opts.repository.getProject(shot.projectId);
  if (!project || project.ownerId !== opts.ownerId) throw invalidInput("That shot was not found.", "Reload the page.");
  if (!shot.prompt.trim()) throw invalidInput("This shot needs a prompt.", "");
  if (shot.spec?.blocking && !shot.spec.scene) throw invalidInput("Draft the layout for this shot first, or turn blocking off.", "");
  await assertShotRoutes(opts, project.id, [shot.id]);
  let references = [...shot.references];
  let sequence = sequenceForShot(shot, undefined, project.world.scene, project.world.memory?.look.stylePackId);
  let referenceSnapshot: import("@riff/core").ReferenceSnapshot | undefined;
  let priorSeed: number | null = null;
  let previousStart = shot.startImageAssetId;
  let previousCut = shot.cut;
  const selectedGenerationId = opts.generationId === undefined ? shot.latestGenerationId : opts.generationId;
  if (selectedGenerationId) {
    const gen = await opts.repository.getGeneration(selectedGenerationId);
    if (!gen || gen.ownerId !== opts.ownerId) throw invalidInput("That take was not found.", "Reload the edit.");
    if (gen && gen.references.length > 0) references = gen.references;
    const source = gen?.jobId ? await opts.queue.get(gen.jobId) : null;
    if (source) referenceSnapshot = (source.result as import("@riff/core").VideoResult | null)?.referenceSnapshot;
    if (source && opts.onVerdict) { const note = (opts.note ?? "").trim(); await opts.onVerdict({ jobId: source.id, verdict: note ? "rejected" : "reshot", note }); }
    if (source) { const payload = source.payload as import("@riff/core").VideoPayload; sequence = sequenceForShot(shot, payload.sequence); priorSeed = payload.seed; previousStart = payload.startImageAssetId; previousCut = payload.shotCut ?? shot.cut; }
    references = mergeReferences(sequence.references, references);
  } else {
    // A shot whose takes all failed has no saved take. It keeps the sequence it was first run with (seed, mood, lighting and
    // references) instead of starting a new one, so a retry stays in step with the shots around it.
    const failed = (await opts.queue.list({ ownerId: opts.ownerId, projectId: project.id, kind: ["video"] }, { limit: 200 })).items
      .find((job) => (job.payload as { shotId?: string }).shotId === shot.id && (job.payload as import("@riff/core").VideoPayload).sequence);
    if (failed) {
      const payload = failed.payload as import("@riff/core").VideoPayload;
      sequence = sequenceForShot(shot, payload.sequence);
      priorSeed = payload.seed;
      previousCut = payload.shotCut ?? shot.cut;
      // A continue shot finds the current last frame of the shot before it below; a hard cut keeps its picture.
      previousStart = previousCut === "hard" || shot.index === 0 ? payload.startImageAssetId ?? shot.startImageAssetId : null;
      references = mergeReferences(sequence.references, references);
    }
  }
  // A shot whose join was changed since the take starts the way it is told to now: a new cut on its own picture, a new join on the
  // last frame of the shot before. The take's own start is only for a clip of an edit made again as it was.
  if (!opts.sequenceClipId && shot.index > 0 && shot.cut !== previousCut) { previousCut = shot.cut; previousStart = shot.cut === "hard" ? shot.startImageAssetId : null; }
  // A hard cut whose picture was changed since the take starts from the picture now chosen for it.
  if (!opts.sequenceClipId && (previousCut === "hard" || shot.index === 0) && shot.startImageAssetId && shot.startImageAssetId !== previousStart) previousStart = shot.startImageAssetId;
  let startImageAssetId = opts.startImageAssetId ?? previousStart;
  // A shot that continues picks up from the last frame of the shot before it, also when it is made again. Without this a reshoot of a
  // failed continue shot started from text alone and did not continue at all.
  let continuity = "", carriedFrom: Shot[] | undefined;
  if (!startImageAssetId && shot.index > 0 && previousCut !== "hard" && shot.cut !== "hard") {
    const film = await allShots(opts.repository, project.id), prev = film.find((row) => row.index === shot.index - 1);
    const gen = prev?.latestGenerationId ? await opts.repository.getGeneration(prev.latestGenerationId) : null;
    const last = (gen?.params as { lastAssetId?: unknown } | undefined)?.lastAssetId;
    if (prev && typeof last === "string") { startImageAssetId = last; continuity = `${continuityLine(prev, CAMERA_PRESETS)} `; carriedFrom = film; }
  }
  // A blocked shot sends only its set picture, on a reshoot too.
  if (isBlockedShot(shot) && startImageAssetId && startImageAssetId !== sentStartPicture(shot)) startImageAssetId = null;
  const inputs = framedInputs(references, startImageAssetId, shot.stylePresetId ?? sequence.stylePresetId);
  const rejectedFaceModels = leftOutFor(await shotRefusals(opts.queue, opts.ownerId), shot, project.world);
  const note = typeof opts.note === "string" ? opts.note.trim() : "";
  const base = shotWithContext(arrivingOf(shot.spec?.subjects) === "all" ? { ...shot, prompt: withEmptyOpening(shot.prompt) } : shot, sequence, project.world.format);
  const prompt = [`${continuity}${note ? `${base}. ${note}` : base}`, ...(await framedLines(opts.repository, references, startImageAssetId, shot.stylePresetId ?? sequence.stylePresetId, shot.spec?.angles?.length ? "in-angles" : arrivingOf(shot.spec?.subjects), turnsIn(shot.spec)))].join(" ");
  return enqueueVideoJob({ storage: opts.storage, dataDir: opts.dataDir, log: opts.log, ...(opts.ledger ? { ledger: opts.ledger } : {}),
    ownerId: opts.ownerId,
    body: {
      prompt,
      shotCut: previousCut,
      ...(shotClipModel(shot, project.world) ? { modelOverride: shotClipModel(shot, project.world) } : {}),
      spec: { ...sentSpec(shot, project.aspectRatio, project.world.memory?.cast), ...(carriedFrom && shot.spec?.subjects ? { subjects: looksShown(carriedFrom, shot.index) } : {}) },
      // A blocked shot sends its saved scene as the layout; the scene sets length, shape and camera.
      ...(shot.spec?.blocking ? { layout: { presetId: shot.cameraPresetId } } : {}),
      durationSec: shot.durationSec,
      aspectRatio: project.aspectRatio,
      ...(project.aspectSource === "user" ? { strictOutput: true } : {}),
      cameraPresetId: shot.cameraPresetId,
      stylePresetId: inputs.stylePresetId,
      seed: sequence.seedPolicy === "fixed" ? sequence.seed : priorSeed,
      references: inputs.references,
      ...(startImageAssetId ? { faceAnchors: references.filter((use) => use.source.type === "avatar" && use.role === "identity").map((use) => use.source.id) } : {}),
      startImageAssetId,
      mode: startImageAssetId ? "image" : "text",
      generateAudio: opts.generateAudio === true,
      joinAfter: opts.joinAfter,
      groupId: opts.groupId,
      projectId: project.id,
      shotId: shot.id,
      ...(opts.continueAfter ? { thenShotId: await continuingShotId(opts.repository, project.id, shot.index) } : {}),
      ...(opts.sequenceClipId ? { sequenceClip: { id: opts.sequenceClipId, generationId: selectedGenerationId } } : {}),
      retry: true,
      ...(rejectedFaceModels.length ? { rejectedFaceModels } : {}),
    },
    sequence,
    referenceSnapshot,
    queue: opts.queue,
    settings: opts.settings,
    secrets: opts.secrets,
    repository: opts.repository,
    gates: opts.gates,
    hash: opts.hash,
  });
}

export async function patchPlannerShot(opts: {
  ownerId: string;
  projectId?: string;
  shotId: string;
  patch: Partial<Pick<Shot, "spec" | "prompt" | "durationSec" | "cameraPresetId" | "mood" | "lighting" | "framing" | "cut" | "references" | "trimInMs" | "trimOutMs">>;
  repository: Repository;
  clock?: Clock;
}): Promise<Shot> {
  const clock = opts.clock ?? systemClock;
  const shot = await opts.repository.getShot(opts.shotId);
  if (!shot) throw invalidInput("That shot was not found.", "Reload the page.");
  const project = await opts.repository.getProject(shot.projectId);
  if (!project || project.ownerId !== opts.ownerId) throw invalidInput("That shot was not found.", "Reload the page.");
  // A continue shot starts from the end of the one before it, so it never keeps a start picture of its own.
  const patch: ShotPatch = { ...opts.patch };
  await assertOwnMedia({ repository: opts.repository, ownerId: opts.ownerId, uses: patch.references, assetIds: [patch.startImageAssetId, patch.endImageAssetId], had: { uses: shot.references, assetIds: [shot.startImageAssetId, shot.endImageAssetId] } });
  const continues = shot.index > 0 && (patch.cut ?? shot.cut) === "continue";
  if (continues && typeof patch.startImageAssetId === "string") throw conflict("Use as a hard cut? This shot will start from this picture instead of continuing.", "Confirm to switch it to a hard cut.");
  if (continues && patch.cut === "continue" && shot.startImageAssetId) Object.assign(patch, { startImageAssetId: null, startFrom: "previous" });
  // A join the person sets is theirs: a shot told to carry on is never made a cut again.
  if (patch.cut !== undefined) patch.specPart = { ...patch.specPart, join: patch.cut === "continue" ? { kept: true } : null };
  // The shot's own list of lines follows the ones changed in its words.
  const said = shot.spec?.sound?.dialogue ?? [];
  if (said.length && patch.prompt !== undefined && patch.prompt !== shot.prompt && patch.spec === undefined) {
    const lines = linesAfterWords({ before: shot.prompt, after: patch.prompt }, said, ["Narrator", ...(project.world.memory?.cast ?? []).map((item) => item.name)]);
    if (JSON.stringify(lines) !== JSON.stringify(said)) patch.spec = specWithLines(shot.spec, said, lines);
  }
  const saved = await opts.repository.updateShot(shot.id, { ...patch, updatedAt: iso(clock.now()) });
  // Shots that go straight on from this one begin on people as it now leaves them.
  const edited = looksEdited(shot.spec?.subjects, saved.spec?.subjects);
  if (edited.length) {
    const shots = await allShots(opts.repository, project.id);
    for (const { shot: next, subjects } of looksFollowing(shots, shots.findIndex((row) => row.id === saved.id), edited)) await opts.repository.updateShot(next.id, { specPart: { subjects: subjects as never }, updatedAt: iso(clock.now()) });
  }
  return saved;
}

/** Keeps a continue join as it is, for this take of the shot. A new take is measured again. */
export async function keepPlannerJoin(opts: { ownerId: string; shotId: string; repository: Repository; clock?: Clock }) {
  const shot = await opts.repository.getShot(opts.shotId);
  const project = shot ? await opts.repository.getProject(shot.projectId) : null;
  if (!shot || !project || project.ownerId !== opts.ownerId) throw invalidInput("That shot was not found.", "Reload the page.");
  const key = `${shot.id}:${shot.latestGenerationId ?? ""}`;
  const kept = [...(project.world.keptJoins ?? []).filter((row) => row !== key), key];
  return opts.repository.saveProject({ ...project, world: { ...project.world, keptJoins: kept }, updatedAt: iso((opts.clock ?? systemClock).now()) });
}

export { AD_FORMATS };

export async function selectPlannerProject(opts: { ownerId: string; projectId: string; repository: Repository; prefs: Preferences }) {
  const project = await findPlannerProject(opts.repository, opts.ownerId, opts.projectId);
  await opts.prefs.set(opts.ownerId, "activeProjectId", project!.id);
  return project!;
}


async function continuingShotId(repository: Repository, projectId: string, index: number): Promise<string | null> {
  const following = (await allShots(repository, projectId))[index + 1];
  return following && following.cut === "continue" ? following.id : null;
}

/** Which shots a render covers. `chain` is a shot and only the shots that continue from it; `from` also starts the later hard-cut segments. */
export type RenderScope = { kind: "shot"; shotId: string } | { kind: "from"; shotId: string } | { kind: "chain"; shotId: string } | { kind: "shots"; shotIds: string[] } | { kind: "all" };

export function parseRenderScope(raw: unknown): RenderScope | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  if (row.kind === "all") return { kind: "all" };
  if (row.kind === "shots") {
    const ids = Array.isArray(row.shotIds) ? [...new Set(row.shotIds.filter((id): id is string => typeof id === "string" && id.length > 0))] : [];
    return ids.length > 0 ? { kind: "shots", shotIds: ids } : null;
  }
  if ((row.kind === "shot" || row.kind === "from" || row.kind === "chain") && typeof row.shotId === "string" && row.shotId) return { kind: row.kind, shotId: row.shotId };
  return null;
}

/**
 * Render one shot, a shot and everything after it, or the whole short.
 * The whole short is refused once any shot has a take unless the caller confirms, so a stray click cannot repay finished shots.
 * A shot that is already rendering is never queued twice.
 */
export async function enqueueRenderScope(opts: Parameters<typeof enqueueShotOne>[0] & { scope: RenderScope; confirmRerender?: boolean; shotId?: never }) {
  const { scope, confirmRerender, ...rest } = opts;
  const project = await ensurePlannerProject({ ownerId: opts.ownerId, repository: opts.repository, clock: opts.clock, projectId: opts.projectId });
  const shots = await allShots(opts.repository, project.id);
  if (shots.length === 0) throw invalidInput("Plan the shots first.", "");
  assertFilmApproved(project, shots);
  if (scope.kind === "all") {
    if (shots.some(shot => shot.latestGenerationId) && confirmRerender !== true) {
      throw conflict("This short already has takes.", "Choose a shot to redo, or confirm to render everything again.");
    }
    return enqueueShotOne({ ...rest, projectId: project.id });
  }
  if (scope.kind === "shots") {
    const chosen = shots.filter(shot => scope.shotIds.includes(shot.id));
    if (chosen.length !== scope.shotIds.length) throw invalidInput("A chosen shot was not found.", "Reload the page.");
    const busyIds = new Set((await opts.queue.list({ ownerId: opts.ownerId, kind: ["video"], status: ["queued", "running"] }, { limit: 100 })).items
      .map(job => (job.payload as { shotId?: string | null }).shotId));
    const busyShot = chosen.find(shot => busyIds.has(shot.id));
    if (busyShot) throw conflict(`Shot ${busyShot.index + 1} is already rendering.`, "Wait for it to finish.");
    const emptyShot = chosen.find(shot => !shot.prompt.trim());
    if (emptyShot) throw invalidInput(`Shot ${emptyShot.index + 1} needs a prompt.`, "");
    await assertShotRoutes(rest, project.id, chosen.map(shot => shot.id));
    // A continue shot starts from the last frame of the shot before it, which does not exist until that shot is made. So a run of
    // continue shots is started at its head and carries on shot by shot; starting them together made each one from text alone.
    const chosenIds = new Set(chosen.map(shot => shot.id));
    const continuesFromChosen = (shot: typeof chosen[number]) => shot.index > 0 && shot.cut === "continue" && chosenIds.has(shots[shot.index - 1]!.id);
    const starters = chosen.filter(shot => !continuesFromChosen(shot));
    for (const shot of starters) {
      const behind = shots[shot.index - 1];
      if (shot.index > 0 && shot.cut === "continue" && !shot.startImageAssetId && behind && !behind.latestGenerationId) {
        throw conflict(`Shot ${shot.index + 1} continues from shot ${shot.index}, which has no take yet.`, `Render shot ${shot.index} first, or include it.`);
      }
      // The run's later shots follow on their own; one that was not chosen would be made again by the chain, so it must be chosen too.
      let i = shot.index + 1;
      while (shots[i]?.cut === "continue" && chosenIds.has(shots[i]!.id)) i += 1;
      if (i > shot.index + 1 && shots[i]?.cut === "continue") {
        throw conflict(`Shot ${i + 1} continues from shot ${i} and would be made again.`, "Choose the whole run of continue shots, or render shots one at a time.");
      }
    }
    let first: Awaited<ReturnType<typeof enqueueReshootShot>> | null = null;
    for (const shot of starters) {
      const next = shots[shot.index + 1];
      const job = await enqueueReshootShot({ ...rest, projectId: project.id, shotId: shot.id, continueAfter: Boolean(next && next.cut === "continue" && chosenIds.has(next.id)) });
      first ??= job;
    }
    return first!;
  }
  const target = shots.find(shot => shot.id === scope.shotId);
  if (!target) throw invalidInput("That shot was not found.", "Reload the page.");
  const rendering = (await opts.queue.list({ ownerId: opts.ownerId, kind: ["video"], status: ["queued", "running"] }, { limit: 100 })).items
    .some(job => (job.payload as { shotId?: string | null }).shotId === target.id);
  if (rendering) throw conflict(`Shot ${target.index + 1} is already rendering.`, "Wait for it to finish.");
  await assertShotRoutes(rest, project.id, [target.id]);
  const job = await enqueueReshootShot({ ...rest, projectId: project.id, shotId: target.id, continueAfter: scope.kind === "from" || scope.kind === "chain" });
  if (scope.kind === "from") await startLaterSegments(rest, target.index, (job.payload as import("@riff/core").VideoPayload).sequence);
  return job;
}


/**
 * Choose the project's format. It applies to takes made from now on; a take already made keeps the ratio it was made with.
 * Setting it marks the project as chosen, so a model that cannot make this ratio is refused instead of quietly producing another.
 */
export async function setProjectAspect(opts: { ownerId: string; projectId?: string; aspectRatio: unknown; repository: Repository; clock?: Clock }) {
  const ratio = opts.aspectRatio;
  if (typeof ratio !== "string" || !isAspectRatio(ratio)) throw invalidInput("That format is not available.", "Choose 16:9, 9:16, 1:1 or another listed ratio.");
  // Chosen on Idea before any plan, the ratio creates the project, so the first plan starts at it.
  const project = await ensurePlannerProject({ ownerId: opts.ownerId, projectId: opts.projectId, repository: opts.repository, clock: opts.clock });
  return opts.repository.saveProject({ ...project, aspectRatio: ratio, aspectSource: "user", updatedAt: iso((opts.clock ?? systemClock).now()) });
}

/** The format and genre the next plan follows, kept on the project so leaving the page keeps them. Nothing is planned. */
export async function setPlanOptions(opts: { ownerId: string; projectId?: string; format: unknown; genre: unknown; repository: Repository; clock?: Clock }) {
  const format = opts.format === null || opts.format === "" ? null : typeof opts.format === "string" && planTemplate(opts.format) ? opts.format : undefined;
  if (format === undefined) throw invalidInput("That format is not available.", "Pick a format from the list.");
  const genre = opts.genre === null || opts.genre === "" ? null : isGenreId(opts.genre) ? opts.genre : undefined;
  if (genre === undefined) throw invalidInput("That genre is not available.", "Pick a genre from the list.");
  const project = await ensurePlannerProject({ ownerId: opts.ownerId, projectId: opts.projectId, repository: opts.repository, clock: opts.clock });
  const world = { ...project.world, format };
  if (genre) world.genre = genre; else delete world.genre;
  return opts.repository.saveProject({ ...project, world, updatedAt: iso((opts.clock ?? systemClock).now()) });
}

/** How the short sounds: who talks and with what, the music under the cut, and the narrator's voice. */
/** Draw a run of blocked shots in one place as one clip with cuts, on routes that follow cuts. Off by default. */
export async function setMultiShotClips(opts: { ownerId: string; projectId?: string; on: unknown; repository: Repository; clock?: Clock }) {
  const project = await findPlannerProject(opts.repository, opts.ownerId, opts.projectId);
  if (!project) throw invalidInput("Plan the shots first.", "");
  const { multiShotClips: _was, ...rest } = project.world;
  return opts.repository.saveProject({ ...project, world: { ...rest, ...(opts.on === true ? { multiShotClips: true } : {}) }, updatedAt: iso((opts.clock ?? systemClock).now()) });
}

export async function setPlannerSound(opts: { ownerId: string; projectId?: string; sound: unknown; repository: Repository; clock?: Clock }) {
  const project = await findPlannerProject(opts.repository, opts.ownerId, opts.projectId);
  if (!project) throw invalidInput("Plan the shots first.", "");
  const next = parseSound(opts.sound);
  if (!next) throw invalidInput("That sound setting is not valid.", "Reload the page.");
  if (next.music) {
    const asset = await opts.repository.getAsset(next.music.assetId);
    if (!asset || asset.ownerId !== opts.ownerId || (asset.kind !== "audio" && asset.kind !== "video")) throw invalidInput("That sound was not found.", "Choose it again.");
  }
  return opts.repository.saveProject({ ...project, world: { ...project.world, sound: next }, updatedAt: iso((opts.clock ?? systemClock).now()) });
}

/** Ambience and effects on or off for the short, switched where their price is shown. Nothing else of the sound changes. */
export async function setPlannerEffects(opts: { ownerId: string; projectId?: string; on: unknown; repository: Repository; clock?: Clock }) {
  const project = await findPlannerProject(opts.repository, opts.ownerId, opts.projectId);
  if (!project) throw invalidInput("Plan the shots first.", "");
  const sound = project.world.sound ?? DEFAULT_SOUND;
  return opts.repository.saveProject({ ...project, world: { ...project.world, sound: { ...sound, effects: opts.on === true } }, updatedAt: iso((opts.clock ?? systemClock).now()) });
}

/** With the approval gate on, pictures and drafts wait until the film as it is now has been approved. */
export function assertFilmApproved(project: import("@riff/core").Project, shots: readonly Shot[]): void {
  if (!project.world.approveFilm) return;
  if (project.world.filmApproved !== filmKey(shots)) throw conflict("Watch the film and approve it first.", "Play it through in Watch, then choose Approve the film.");
}

/** The person has watched the free animatic and approves the film as it is now. A later change to any shot needs a new approval. */
export async function approvePlannerFilm(opts: { ownerId: string; projectId?: string; repository: Repository; clock?: Clock }) {
  const project = await ensurePlannerProject({ ownerId: opts.ownerId, repository: opts.repository, clock: opts.clock, projectId: opts.projectId });
  const shots = await allShots(opts.repository, project.id);
  if (!shots.length) throw invalidInput("Plan the shots first.", "");
  return opts.repository.saveProject({ ...project, world: { ...project.world, filmApproved: filmKey(shots) }, updatedAt: iso((opts.clock ?? systemClock).now()) });
}

/** The approval gate on or off for the short (Plan options). Off by default. */
export async function setApproveFilm(opts: { ownerId: string; projectId?: string; on: unknown; repository: Repository; clock?: Clock }) {
  const project = await ensurePlannerProject({ ownerId: opts.ownerId, repository: opts.repository, clock: opts.clock, projectId: opts.projectId });
  const { approveFilm: _was, ...rest } = project.world;
  return opts.repository.saveProject({ ...project, world: { ...rest, ...(opts.on === true ? { approveFilm: true } : {}) }, updatedAt: iso((opts.clock ?? systemClock).now()) });
}
