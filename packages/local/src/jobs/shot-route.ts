import { endsUnclear, facesAtEnd, facesUnseen, openedAnew, peopleAtEnd, looksInPart, missingAtStart, newId, shotCraft, shotInParts, invalidInput, conflict, comesInPartway, endPicturesDue, framesShowCast, shotClipModel, type Project, styleProfile, parseRolePick, emptyMemory, encodeRolePick, isBlockedShot, isRiffError, iso, PROVIDER_KINDS, sentStartPicture, shortModelName, shotPromptRoom, systemClock, withModelOverride, picksForTier, type Clock, type ModelOverride, type ReferenceUse, type Repository, type Shot, type Storage } from "@riff/core";
import { otherProviderFor, reachablePick } from "../settings/pick-provider.js";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SecretBox } from "../secrets/secrets.js";
import { framesOnlyShots } from "./end-pictures.js";
import { mediaHaveFaces } from "../face-track/inputs.js";
import type { ModelRoles, SettingsStore } from "../settings/settings-store.js";
import { reviewVideoInputs } from "./input-review.js";
import { attachProjectCast, projectInputs } from "./project-inputs.js";
import { planAutoRoute } from "./route-auto.js";

/**
 * The model a shot's draft will really be made on, decided the way the send decides it and before anything is planned,
 * pictured or priced for it: the layout route for a blocked shot, auto routing in auto mode, else the Settings pick; then
 * the input fallback for what the shot sends (a start frame, its pictures, real faces, the keys present). Everything that
 * depends on the model (the plan's lengths and prompt room, the estimate, the confirmation, the request itself) reads this,
 * so they cannot disagree. Models are told apart by what their schemas take, never by name.
 */
export type ShotRoute = {
  /** `provider:id` of the model the draft is made on. Empty when no model can make the shot. */
  model: string;
  /** Its short name, for the person. */
  name: string;
  /** `provider:id` asked for first: the Settings pick, the auto pick or the layout route. */
  requested: string;
  via: "settings" | "auto" | "layout" | "shot";
  /** Why the draft is not on the model asked for, in plain words. Null when it is. */
  reason: string | null;
  /** The routed model's own limits: what the plan and the request are fitted to. */
  limits: { min: number | null; max: number | null; durations: readonly number[]; promptMax: number | null; modelId: string; /** It takes no pictures of people: it meets them in the clip's first frame, and is sent words for them and never a name. */ framesOnly?: true } | null;
  /** The length the clip is made at on this model. */
  durationSec: number;
  /** Set when the shot cannot be made as it is: what is wrong and what to change. */
  problem: { message: string; fix: string } | null;
  /** The model its HD will be made on, and what to know when that differs from the draft. Null when it cannot be read. */
  final: { model: string; name: string; note: string | null; /** The longest clip that model makes, where it says. */ longest?: number | null } | null;
  /** The routed model makes its own sound: its live schema lists a switch for it, or it always does. */
  speaks: boolean;
};

export type RouteAsk = {
  /** A blocked shot's layout clip: only models that take a guide clip can make it. */
  layout?: { durationSec: number; cuts: readonly number[] } | null;
  /** The clip starts from a picture or from the last frame of the shot before it. */
  startFrame: boolean;
  endFrame?: boolean;
  /** The clip's first or last frame shows everyone in the shot, so a model that takes no pictures of people can make it. */
  framesShowCast?: boolean;
  references: readonly ReferenceUse[];
  durationSec: number;
  cut?: string;
  cameraPresetId?: string | null;
  generateAudio?: boolean;
  photoreal?: boolean;
  /** A real face is in the shot's start picture: a model that takes no real faces is not its route. */
  faces?: boolean;
  /** The film's style pack: in a drawn style the cast pictures are not real faces. */
  stylePresetId?: string | null;
  /** The project's picture shape. With `strictOutput` (the person chose it) a model that cannot make it is not a route. */
  aspectRatio?: string;
  strictOutput?: boolean;
  /** The model the person chose for this shot or its film: it is the route, and nothing is routed in its place. */
  model?: ModelOverride | null;
};

export type RouteEnv = { settings: SettingsStore; secrets: SecretBox; repository: Repository; storage: Storage; dataDir: string; ownerId: string };

/** A stand-in for a picture that does not exist yet: the route needs to know there will be one, not which. */
export const PLANNED_PICTURE = "planned";
const PLANNED = PLANNED_PICTURE;
/** How a model with no place for a person's picture is turned down (`videoModelProblem`). */
const NO_CAST_PICTURES = /takes (?:no reference pictures|a start picture or reference pictures, not both)$/;

function filledRoles(settings: SettingsStore): ModelRoles {
  const roles = settings.getModelRoles();
  const extras = Object.fromEntries(Object.entries(roles).filter(([, v]) => v)) as Partial<ModelRoles>;
  return { ...picksForTier("medium"), ...extras };
}

/** Routes asked for again within a few seconds (a screen that re-reads the plan) are answered from memory. */
const recent = new Map<string, { at: number; route: ShotRoute }>();
const RECENT_MS = 20_000;
export function forgetRoutes(): void { recent.clear(); }

const pinName = (key: string) => shortModelName(key.slice(key.indexOf(":") + 1));

export async function routeShot(env: RouteEnv, ask: RouteAsk, clock: Clock = systemClock): Promise<ShotRoute> {
  // A shot's own model may be on the service's other provider: it is routed, and its HD too, from that one's models.
  const model = reachablePick(env.settings, "videoPreview", ask.model ?? null) as ModelOverride | null;
  if (model) ask = { ...ask, model };
  const there = otherProviderFor(env.settings, "videoPreview", model);
  if (there) env = { ...env, settings: env.settings.onProvider(there) };
  const roles = filledRoles(env.settings);
  const mode = env.settings.getRoutingMode();
  const keys = PROVIDER_KINDS.map((id) => (env.secrets.getText(id) ? id : "")).join(",");
  const cacheKey = JSON.stringify([roles.videoPreview, mode, keys, ask.stylePresetId ?? null, ask.layout ?? null, ask.startFrame, ask.endFrame === true, ask.framesShowCast === true, ask.references.map((use) => `${use.role}:${use.source.type}:${use.source.id}`), ask.durationSec, ask.cut ?? "", ask.cameraPresetId ?? "", ask.generateAudio === true, ask.photoreal === true, ask.aspectRatio ?? "", ask.strictOutput === true, ask.faces === true, roles.videoFinal, ask.model ? encodeRolePick(ask.model.provider, ask.model.id) : ""]);
  const hit = recent.get(cacheKey);
  if (hit && clock.now() - hit.at < RECENT_MS) return hit.route;
  const route = await decide(env, ask, roles, mode);
  recent.set(cacheKey, { at: clock.now(), route });
  return route;
}

async function decide(env: RouteEnv, ask: RouteAsk, roles: ModelRoles, mode: string): Promise<ShotRoute> {
  const references = [...ask.references];
  const none = (requested: string, via: ShotRoute["via"], message: string, fix: string): ShotRoute => ({ model: "", name: "", requested, via, reason: null, limits: null, durationSec: ask.durationSec, problem: { message, fix }, final: null, speaks: false });
  let override: ModelOverride | null = null;
  let via: ShotRoute["via"] = "settings";
  let autoFinal: ModelOverride | null = null;
  const settingsPick = parseRolePick(roles.videoPreview);
  // What a blocked shot is made on when the Settings model cannot take its layout, said on the shot.
  let layoutReason: string | null = null;
  if (ask.model) {
    override = ask.model; via = "shot";
  } else if (ask.layout) {
    // A blocked shot goes to the layout route unless the person picks a model on the shot; the shot says so.
    if (settingsPick) layoutReason = "a blocked shot is made on a layout model; pick another on the shot to change it";
    const planned = await planAutoRoute({ body: { references, durationSec: ask.layout.durationSec, generateAudio: ask.generateAudio, photoreal: ask.photoreal, layoutClip: ask.layout, stylePresetId: ask.stylePresetId ?? null }, roles, secrets: env.secrets, dataDir: env.dataDir });
    if (!planned || !("decision" in planned)) return none(roles.videoPreview, "layout", "No available model takes a layout clip for this shot.", "Add a key for a model that takes a guide video, or turn blocking off.");
    override = planned.override; via = "layout"; autoFinal = { provider: planned.frozen.final.provider, id: planned.frozen.final.id };
  } else if (mode === "auto") {
    const planned = await planAutoRoute({ body: { references, durationSec: ask.durationSec, shotCut: ask.cut, startImageAssetId: ask.startFrame ? PLANNED : null, cameraPresetId: ask.cameraPresetId, generateAudio: ask.generateAudio, photoreal: ask.photoreal, stylePresetId: ask.stylePresetId ?? null }, roles, secrets: env.secrets, dataDir: env.dataDir });
    if (planned && "decision" in planned) { override = planned.override; via = "auto"; autoFinal = { provider: planned.frozen.final.provider, id: planned.frozen.final.id }; }
  }
  const review = (pick: ModelOverride | null, quality: "draft" | "final" = "draft") => reviewVideoInputs({
    // A layout sets its own length; any other Planner shot is fitted to the routed model.
    fitLength: !ask.layout, inspectMedia: false, strictOutput: ask.strictOutput === true && !ask.layout,
    input: { quality, references, stylePresetId: ask.stylePresetId ?? null, ...(ask.faces ? { hasPhotorealFace: true } : {}), ...(ask.aspectRatio ? { aspectRatio: ask.aspectRatio } : {}), durationSec: ask.layout?.durationSec ?? ask.durationSec, ...(!ask.layout && ask.startFrame ? { startImageAssetId: PLANNED } : {}), ...(!ask.layout && ask.endFrame ? { lastImageAssetId: PLANNED } : {}), ...(!ask.layout && ask.framesShowCast ? { framesShowCast: true } : {}), ...(ask.layout ? { motionGuide: null } : {}) },
    roles: withModelOverride(roles, quality === "final" ? "videoFinal" : "videoPreview", pick), repository: env.repository, storage: env.storage, dataDir: env.dataDir, ownerId: env.ownerId, getKey: (kind) => env.secrets.getText(kind), roster: env.settings.getModelRoster(),
  });
  let checked: Awaited<ReturnType<typeof review>>;
  try {
    checked = await review(override);
  } catch (error) {
    if (!isRiffError(error) || !["invalid_input", "unsupported", "not_found"].includes(error.code)) throw error;
    // An auto pick the live model cannot take falls back to the Settings model, as the send does. A layout has no other route.
    if (via !== "auto") return none(override ? encodeRolePick(override.provider, override.id) : roles.videoPreview, via, error.message, error.hint);
    try { checked = await review(null); via = "settings"; override = null; } catch (again) {
      if (!isRiffError(again) || !["invalid_input", "unsupported", "not_found"].includes(again.code)) throw again;
      return none(roles.videoPreview, "settings", again.message, again.hint);
    }
  }
  const requested = override ? encodeRolePick(override.provider, override.id) : roles.videoPreview;
  // Where the service picks each level's models, leaving one is no news to a person who never chose it: the shot says why
  // only for a model they picked themselves.
  const chosen = via === "shot" || env.settings.deployment.settings === "person";
  const model = encodeRolePick(checked.provider as ModelOverride["provider"], checked.model);
  // Someone who comes in partway is in no first frame, so the shot goes where their picture can be sent. That is Riff doing its
  // job, and it is said as that: "takes no reference pictures" read as a fault someone had to put right.
  const why = (reason: string | null | undefined, name: string) => (reason && ask.startFrame && !ask.layout && !ask.framesShowCast && NO_CAST_PICTURES.test(reason) ? `someone comes in partway, and ${name} can be shown their picture` : reason ?? null);
  const output = checked.limits.output;
  // Sent pictures beside the first frame, some models make one length and no other: a plan of shorter shots came out longer.
  const only = references.length ? output.referenceSettings?.durationSec : undefined;
  const madeSec = ask.layout ? ask.layout.durationSec : checked.durationSec;
  // A clip can be trimmed down to its shot, never stretched up to it.
  const longest = output.max ?? (output.durations.length ? Math.max(...output.durations) : null);
  const problem = !ask.layout && longest !== null && ask.durationSec > longest
    ? { message: `${shortModelName(checked.model)} makes clips up to ${longest} s; this shot is ${ask.durationSec} s.`, fix: `Make it ${longest} s, or split it into ${Math.ceil(ask.durationSec / longest) === 2 ? "two" : Math.ceil(ask.durationSec / longest)} shots.` }
    : null;
  // HD is made on the model the route froze for it (auto, layout), on the shot's own model where the person picked one (a take
  // made on a pick is finished on it), or on the Settings final model, checked for the same inputs.
  // What differs from the draft is said now, on the shot, not first in the HD confirmation.
  let final: ShotRoute["final"] = null;
  try {
    const hd = await review(via === "shot" ? override : via === "settings" ? null : autoFinal, "final");
    const hdLongest = hd.limits.output.max ?? (hd.limits.output.durations.length ? Math.max(...hd.limits.output.durations) : null);
    const hdName = shortModelName(hd.model);
    const note = !ask.layout && hdLongest !== null && ask.durationSec > hdLongest ? `HD on ${hdName} makes clips up to ${hdLongest} s; this shot is ${ask.durationSec} s.`
      : !ask.layout && hd.durationSec !== madeSec ? `HD on ${hdName} is made at ${hd.durationSec} s (the draft at ${madeSec} s).`
      : hd.routeReason && chosen ? `HD goes to ${hdName}: ${why(hd.routeReason, hdName)}.` : null;
    final = { model: encodeRolePick(hd.provider as ModelOverride["provider"], hd.model), name: hdName, note, longest: hdLongest };
  } catch (error) {
    if (!isRiffError(error) || !["invalid_input", "unsupported", "not_found"].includes(error.code)) throw error;
    final = { model: "", name: "", note: `HD cannot be made as set: ${error.message}` };
  }
  return {
    model, name: shortModelName(checked.model), requested, via,
    reason: !chosen ? null : why(checked.routeReason, shortModelName(checked.model)) ?? (checked.model !== requested.slice(requested.indexOf(":") + 1) ? `${pinName(requested)} cannot take these inputs` : via === "layout" && settingsPick && checked.model !== settingsPick.id ? layoutReason : null),
    limits: { min: only ?? output.min, max: only ?? output.max, durations: only ? [only] : output.durations, promptMax: checked.limits.promptMax ?? null, modelId: checked.model, ...(checked.limits.referenceImageMax === 0 ? { framesOnly: true as const } : {}) },
    durationSec: madeSec,
    problem,
    final,
    speaks: checked.limits.nativeAudio === true || checked.limits.alwaysAudio === true,
  };
}

/**
 * What a shot will send, read the way the send reads it: its own attachments plus the project cast it names or lists.
 * `endComing` is a shot whose end picture Make pictures has still to make.
 */
async function askFor(env: RouteEnv, shot: Shot, shots: readonly Shot[], project: Project, endComing: boolean): Promise<RouteAsk | null> {
  const world = project.world;
  const blocked = isBlockedShot(shot);
  // A blocked shot with no layout yet has nothing to route: drafting the layout comes first.
  if (blocked && !shot.spec?.scene) return null;
  const data = await projectInputs({ repository: env.repository, ownerId: env.ownerId, projectId: shot.projectId, text: shot.prompt, references: [...shot.references] });
  const castIds = (shot.spec?.subjects ?? []).flatMap((subject) => (subject.castId ? [subject.castId] : []));
  const references = attachProjectCast(data.memory ?? emptyMemory(), shot.prompt, data.references, Number.MAX_SAFE_INTEGER, castIds).references;
  const scene = shot.spec?.scene;
  const talking = world.sound?.talking;
  const endFrame = !blocked && (Boolean(shot.endImageAssetId) || endComing);
  return {
    layout: blocked && scene ? { durationSec: scene.durationSec, cuts: (scene as { cuts?: readonly number[] }).cuts ?? [] } : null,
    // Every Planner shot starts from a picture: its own, or the last frame of the shot it continues. One with no picture yet
    // is routed as it will be sent once Make pictures has run.
    startFrame: !blocked && (Boolean(sentStartPicture(shot)) || shot.index === 0 || shot.cut === "hard" || shots[shot.index - 1] !== undefined),
    endFrame,
    ...(!blocked && framesShowCast(shot.spec?.subjects, endFrame) ? { framesShowCast: true } : {}),
    references,
    durationSec: shot.durationSec,
    cut: shot.cut,
    cameraPresetId: shot.cameraPresetId,
    generateAudio: talking === "native",
    photoreal: data.memory?.look.photoreal === true,
    // A drawn film's pictures are drawn in its style: a face found in one is not a real person's.
    faces: !blocked && styleProfile(data.memory?.look.stylePackId).realFaces && shot.spec?.pictureFaces?.assetId === sentStartPicture(shot) && shot.spec.pictureFaces.faces === true,
    stylePresetId: data.memory?.look.stylePackId ?? null,
    aspectRatio: project.aspectRatio,
    strictOutput: project.aspectSource === "user",
    ...(shotClipModel(shot, world) ? { model: shotClipModel(shot, world) } : {}),
  };
}

/**
 * Shots someone comes into partway whose end picture shows them, on a model that takes no pictures of people, before that
 * picture exists. Like a start picture not made yet, it is counted: a shot shown on another model until Make pictures had run
 * looked like a fault in the plan. A shot that already has a clip is shown as that clip was made.
 */
async function endPicturesComing(env: RouteEnv, project: Project, shots: readonly Shot[]): Promise<Shot[]> {
  if (project.world.endPictures === false || !shots.some((shot) => comesInPartway(shot) && !shot.endImageAssetId)) return [];
  const framesOnly = await framesOnlyShots(env, shots, project.world);
  // In film order, each with the pictures the shots before it will have by then: one that carries on may open on an end picture.
  const pictured = shots.map((shot) => (!shot.startImageAssetId && !shot.spec?.blocking && (shot.index === 0 || shot.cut === "hard") ? { ...shot, startImageAssetId: PLANNED } : shot));
  for (const [i, shot] of pictured.entries()) if (endPicturesDue(pictured, { framesOnly }).includes(shot)) pictured[i] = { ...shot, endImageAssetId: PLANNED };
  return shots.filter((shot, i) => pictured[i]!.endImageAssetId === PLANNED && comesInPartway(shot) && framesOnly(shot) && !shot.latestGenerationId);
}

const upper = (text: string) => `${text.slice(0, 1).toUpperCase()}${text.slice(1)}`;
const andNames = (names: readonly string[]) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0] ?? "");

/** Whether a member of the cast is somebody, and not a product. */
const personIn = (project: Project) => { const cast = project.world.memory?.cast ?? []; return (castId: string | undefined) => cast.find((item) => item.id === castId)?.kind !== "product"; };

/**
 * Shots whose words bring a face near that is in neither the picture they start on nor the one they end on, on a model that is sent
 * those and no pictures of people: whose, and when.
 */
async function facesMadeUp(env: RouteEnv, project: Project, shots: readonly Shot[]): Promise<Map<string, ReturnType<typeof facesUnseen>>> {
  // A shot put in by hand lists nobody, and one with new words may name somebody it does not list: its words are read for the whole cast.
  const people = (project.world.memory?.cast ?? []).filter((item) => item.kind !== "product").map((item) => ({ castId: item.id, label: item.name, action: "" }));
  const read = shots.map((shot) => { const listed = shot.spec?.subjects ?? []; return { ...shot, spec: { ...shot.spec, subjects: [...listed, ...people.filter((item) => !listed.some((row) => row.castId === item.castId || row.label === item.label))] } as Shot["spec"] }; });
  const out = new Map(read.flatMap((shot) => { const rows = isBlockedShot(shot) ? [] : facesUnseen(shot, read, personIn(project)); return rows.length ? [[shot.id, rows] as const] : []; }));
  if (!out.size) return out;
  const about = shots.filter((shot) => out.has(shot.id)), framesOnly = await framesOnlyShots(env, shots, project.world, about);
  for (const shot of about) if (!framesOnly(shot)) out.delete(shot.id);
  return out;
}

/**
 * Shots that carry on and show someone who is not in the frame they start from, on a model that is sent that frame and no
 * pictures of people: who is missing, by shot. A model that takes pictures of people beside a first frame is sent theirs already.
 */
async function unseenAtStart(env: RouteEnv, project: Project, shots: readonly Shot[]): Promise<Map<string, string[]>> {
  const isPerson = personIn(project);
  const out = new Map(shots.flatMap((shot, i) => {
    const before = shots[i - 1];
    // The picture it ends on is sent as well: whoever's face that one shows is known by it.
    const missing = isBlockedShot(shot) || !before || isBlockedShot(before) ? [] : missingAtStart(shot, before, isPerson).filter((name) => !facesAtEnd(shot, shots, isPerson).includes(name));
    return missing.length ? [[shot.id, missing] as const] : [];
  }));
  if (!out.size) return out;
  const about = shots.filter((shot) => out.has(shot.id)), framesOnly = await framesOnlyShots(env, shots, project.world, about);
  for (const shot of about) if (!framesOnly(shot)) out.delete(shot.id);
  return out;
}

/** The shots a shot too long for its model is parted into, or null where it cannot be. */
export const partsOf = (shot: Shot, limits: NonNullable<ShotRoute["limits"]>) =>
  shot.spec?.blocking ? null : shotInParts({ prompt: shot.prompt, durationSec: shot.durationSec, angles: shot.spec?.angles, dialogue: shot.spec?.sound?.dialogue }, limits, shotCraft(shot.spec)?.linePace);

/** The words shown on a shot about its route. Empty when it goes to the model asked for at its own length. */
export function routeNote(route: ShotRoute, shot: Pick<Shot, "durationSec">, was?: string | null): string {
  if (route.problem) return `${route.problem.message} ${route.problem.fix}`.trim();
  const moved = was && was !== route.model ? `Now goes to ${route.name} (was ${pinName(was)})` : `Goes to ${route.name}`;
  const parts: string[] = [];
  if (route.reason) parts.push(`${moved}: ${route.reason}.`);
  else if (was && was !== route.model) parts.push(`${moved}.`);
  // Nothing cuts it down again: the join plays all of it unless somebody trims it.
  if (route.durationSec > shot.durationSec) parts.push(`Made at ${route.durationSec} s, not ${shot.durationSec} s: ${route.name} makes no ${shot.durationSec} s clip.`);
  if (route.final?.note) parts.push(route.final.note);
  return parts.join(" ");
}

export type RouteSummary = {
  /** Shots by the model they go to, in shot order, with why when it is not the model asked for. */
  routes: Array<{ model: string; name: string; shots: number[]; reason: string | null; via: ShotRoute["via"] }>;
  /** Shots no model can make as they are. */
  problems: Array<{ shotId: string; shot: number; message: string; fix: string; /** It is too long for its model, and Riff can part it where it cuts (`splitPlannerShot`). */ parts?: number }>;
  /** How many characters of a shot's words the model it goes to is sent (`shotPromptRoom`), by the shot's id. None for a shot that goes nowhere, or in one clip with others. */
  rooms: Record<string, number>;
};

/**
 * Routes every shot of a plan and saves the result on the shot (`spec.route`) when it changed, so the model a shot goes to is
 * always on the shot before anything is sent: after planning, and again whenever the plan is read, which covers a change of
 * Settings model, keys, blocking, length or picture. A shot that moved says so ("Now goes to ...").
 */
export async function refreshShotRoutes(env: RouteEnv & { projectId: string; clock?: Clock; only?: readonly string[]; /** The clips are about to be made or priced, so only pictures that exist count. */ sending?: boolean; /** Nothing of the film is being made, so a shot may be made to start on a cut (`unseenAtStart`). */ settleJoins?: boolean; /** Runs of blocked shots that are sent as one clip, in shot order (see `groupedRuns`). */ runs?: ReadonlyArray<{ shotIds: readonly string[]; durationSec: number; cuts: readonly number[] }> }): Promise<RouteSummary & { shots: Shot[] }> {
  const project = await env.repository.getProject(env.projectId);
  const shots: Shot[] = [];
  if (!project || project.ownerId !== env.ownerId) return { routes: [], problems: [], rooms: {}, shots };
  let cursor: string | undefined;
  do { const page = await env.repository.listShots(project.id, { limit: 200, cursor }); shots.push(...page.items); cursor = page.nextCursor ?? undefined; } while (cursor);
  const summary: RouteSummary = { routes: [], problems: [], rooms: {} };
  const now = () => iso((env.clock ?? systemClock).now());
  // Asking the models takes a moment, and the person may have changed the shot meanwhile: what was worked out is added to the
  // shot as it is now, never to the copy read at the start.
  const save = async (i: number, found: Record<string, unknown>) => {
    shots[i] = await env.repository.updateShot(shots[i]!.id, { specPart: found, updatedAt: now() });
  };
  const count = (route: ShotRoute, shot: Shot) => {
    const row = summary.routes.find((item) => item.model === route.model && item.reason === route.reason);
    if (row) row.shots.push(shot.index + 1); else summary.routes.push({ model: route.model, name: route.name, shots: [shot.index + 1], reason: route.reason, via: route.via });
  };
  // Several blocked shots sent as one clip are one request: the run is routed once, at its joined length, and its later
  // shots are marked as made inside it. A run no route takes falls back to its shots one by one, as the send does.
  const inRun = new Map<string, { head: string; route: ShotRoute }>();
  const unseen = await unseenAtStart(env, project, shots);
  // Before any clip of it is made, such a shot starts on a cut, from a picture of its own drawn with its cast. While clips are
  // being made nothing changes: a run already carries on from one to the next.
  if (env.settleJoins && !env.sending) for (const [id, people] of [...unseen]) {
    const i = shots.findIndex((row) => row.id === id), shot = shots[i]!;
    if (shot.latestGenerationId || shot.spec?.join?.kept) continue;
    const anew = openedAnew({ prompt: shot.prompt, angles: shot.spec?.angles, dialogue: shot.spec?.sound?.dialogue }, (shot.spec?.subjects ?? []).map((row) => row.label));
    shots[i] = await env.repository.updateShot(id, { cut: "hard", startFrom: "blank", ...(anew ? { prompt: anew.prompt } : {}), specPart: { join: { missing: people }, ...(anew ? { angles: anew.angles } : {}) }, updatedAt: now() });
    unseen.delete(id);
  }
  // Read after that, from the shots as they start now.
  const madeUp = await facesMadeUp(env, project, shots);
  const coming = new Set(env.sending ? [] : (await endPicturesComing(env, project, shots)).map((shot) => shot.id));
  for (const run of env.runs ?? []) {
    const head = shots.find((row) => row.id === run.shotIds[0]);
    if (!head) continue;
    const ask = await askFor(env, head, shots, project, false);
    if (!ask) continue;
    const route = await routeShot(env, { ...ask, layout: { durationSec: run.durationSec, cuts: run.cuts }, durationSec: run.durationSec }, env.clock);
    if (!route.problem) for (const id of run.shotIds) inRun.set(id, { head: head.id, route });
  }
  for (const [i, listed] of shots.entries()) {
    let shot = listed;
    if (!shot.prompt.trim() || (env.only && !env.only.includes(shot.id))) continue;
    // A start picture is looked at once for a real face; the answer stays on the shot until the picture changes.
    const start = isBlockedShot(shot) ? null : sentStartPicture(shot);
    if (start && shot.spec?.pictureFaces?.assetId !== start) {
      const faces = await pictureHasFace(env, start);
      if (faces !== null) { await save(i, { pictureFaces: { assetId: start, faces } }); shot = shots[i]!; }
    }
    const run = inRun.get(shot.id);
    const ask = run ? null : await askFor(env, shot, shots, project, coming.has(shot.id));
    if (!run && !ask) continue;
    const route = run ? run.route : await routeShot(env, ask!, env.clock);
    const before = shot.spec?.route;
    const joined = Boolean(run && run.head !== shot.id);
    const head = run ? shots.find((row) => row.id === run.head)! : null;
    // Seen in the clip itself, somebody may be there and too small to copy. From the plan alone, they are not in it.
    const unseenIn = (names: readonly string[]) => {
      const before = shots[i - 1], there = before ? peopleAtEnd(before, (castId) => project.world.memory?.cast.find((item) => item.id === castId)?.kind !== "product") : [];
      if (before && endsUnclear(before)) return `${andNames(names)} cannot be made out in the last frame of shot ${shot.index}`;
      return names.every((name) => there.includes(name)) ? `the face of ${andNames(names)} is not seen in the last frame of shot ${shot.index}` : `${andNames(names)} ${names.length === 1 ? "is" : "are"} not in the last frame of shot ${shot.index}`;
    };
    const lost = unseen.get(shot.id), gone = shot.cut === "hard" ? shot.spec?.join?.missing : undefined;
    const near = (madeUp.get(shot.id) ?? []).filter((row) => !lost?.includes(row.name)), theirs = `the face${near.length > 1 ? "s" : ""} of ${andNames(near.map((row) => row.name))}`;
    const note = joined ? `Made in one clip with shot ${head!.index + 1}, on ${route.name}.`
      : run ? `Made as one ${route.durationSec} s clip with the shots that follow, on ${route.name}.`
      : [gone && !shot.latestGenerationId ? `Starts on a cut: ${unseenIn(gone)}, so this shot's own picture shows them.` : "",
        lost && !route.problem ? `${upper(unseenIn(lost))}, where this one starts, and ${route.name} is sent no pictures of people. Change it to a cut so its picture can show them.` : "",
        near.length && !route.problem ? `${upper(theirs)} ${near.length > 1 ? "come" : "comes"} near (${near.map((row) => row.at).join(", ")}) and ${near.length > 1 ? "are" : "is"} not in the picture this shot starts on${shot.endImageAssetId ? " or the one it ends on" : ""}. ${route.name} is sent no other, so it makes up a stranger's. End the shot on a picture that shows ${near.length > 1 ? "them" : "it"} from the side, or tell that moment without ${near.length > 1 ? "them" : "it"}.` : "",
        routeNote(route, shot, before?.model && before.model !== route.model ? before.model : null) || (before?.model === route.model && before.note?.startsWith("Now goes to") ? before.note : "")].filter(Boolean).join(" ");
    const next = { model: route.model, name: route.name, madeSec: joined ? 0 : route.durationSec, ...(note ? { note } : {}), ...(route.problem ? { problem: true } : {}), ...(route.model ? { speaks: route.speaks } : {}), ...(route.final?.model ? { final: { model: route.final.model, name: route.final.name } } : {}), ...(joined ? { joined: true } : {}) };
    if (JSON.stringify(before ?? null) !== JSON.stringify(next)) await save(i, { route: next });
    if (!run && route.limits) summary.rooms[shot.id] = shotPromptRoom(route.limits.promptMax, route.limits.modelId);
    if (route.problem) {
      const parts = !run && route.limits && !shot.latestGenerationId ? partsOf(shot, route.limits)?.length : undefined;
      summary.problems.push({ shotId: shot.id, shot: shot.index + 1, ...route.problem, ...(parts ? { parts, fix: route.problem.fix.replace(/split it into .+ shots\.$/, `split it into ${parts === 2 ? "two" : parts} shots.`) } : {}) }); continue;
    }
    count(route, shot);
  }
  return { ...summary, shots };
}

/**
 * Where drafts asked for together go, for those that go elsewhere than their shot says. A shot that carries on from one made with
 * it is made on the model that one was given, chosen or routed, so a run keeps one look; it is never routed by itself, and nor
 * is one a model refused (`refused`). With `asItIs` a shot with no picture yet is read as sent from its words alone, not as it
 * will be once it is pictured. Nothing is saved: the shots go on saying where they go once they have their pictures.
 */
export async function routesTogether(env: RouteEnv, opts: { routing: RouteSummary & { shots: readonly Shot[] }; only: readonly string[]; asItIs?: boolean; refused?: { has(id: string): boolean } | null }): Promise<Map<string, ShotRoute>> {
  const { shots, routes } = opts.routing, ids = new Set(opts.only), out = new Map<string, ShotRoute>();
  const project = shots[0] ? await env.repository.getProject(shots[0].projectId) : null;
  if (!project || project.ownerId !== env.ownerId) return out;
  const auto = env.settings.getRoutingMode() === "auto", settings = parseRolePick(filledRoles(env.settings).videoPreview);
  // The model each clip of a run is given, which the next one is made on. Null leaves it to Settings.
  const given = new Map<string, ModelOverride | null>();
  for (const shot of shots) {
    if (!ids.has(shot.id) || !shot.prompt.trim() || isBlockedShot(shot)) continue;
    const before = shot.index > 0 && shot.cut === "continue" ? shots[shot.index - 1] : undefined;
    const own = shotClipModel(shot, project.world), carried = before && given.get(before.id), bare = opts.asItIs === true && !before && !shot.startImageAssetId;
    const unrouted = Boolean((before && ids.has(before.id)) || opts.refused?.has(shot.id));
    const routed = !unrouted && routes.some((row) => row.via === "auto" && row.shots.includes(shot.index + 1)) ? parseRolePick(shot.spec?.route?.model ?? "") : null;
    given.set(shot.id, carried ?? own ?? routed);
    const pick = carried ?? (unrouted && auto && !own ? settings : null);
    if (!pick && !bare) continue;
    const ask = await askFor(env, shot, shots, project, false);
    if (!ask) continue;
    const route = await routeShot(env, { ...ask, ...(bare ? { startFrame: false } : {}), ...(pick ? { model: pick } : {}) });
    out.set(shot.id, route);
    if (bare && !own && !pick) given.set(shot.id, route.via === "auto" ? parseRolePick(route.requested) : null);
  }
  return out;
}

/** Whether a picture holds a real face. Null when it cannot be looked at, so it is tried again on the next read. */
async function pictureHasFace(env: RouteEnv, assetId: string): Promise<boolean | null> {
  const tmp = await mkdtemp(join(tmpdir(), "riff-route-faces-"));
  try {
    return await mediaHaveFaces({ repository: env.repository, storage: env.storage, dataDir: env.dataDir, ownerId: env.ownerId, assetIds: [assetId], tmp });
  } catch {
    return null;
  } finally { await rm(tmp, { recursive: true, force: true }); }
}

/** One line per model for a confirmation: how many shots go where, and why when it is not the model asked for. */
export function routeLines(summary: RouteSummary): string[] {
  const many = summary.routes.length > 1 || summary.routes.some((row) => row.reason);
  if (!many) return [];
  return summary.routes.map((row) => `${row.shots.length} ${row.shots.length === 1 ? "shot goes" : "shots go"} to ${row.name}${row.reason ? `: ${row.reason}` : ""}.`);
}

/** Refuses, before anything is queued, a shot no model can make, with the fix. */
export function routeRefusal(summary: RouteSummary, shotIds?: readonly string[]): { message: string; fix: string } | null {
  const hit = summary.problems.find((row) => !shotIds || shotIds.includes(row.shotId));
  return hit ? { message: `Shot ${hit.shot} cannot be made: ${hit.message}`, fix: hit.fix } : null;
}

/**
 * Parts shots that are too long for the model they go to into shots it can make, each where it cuts already (`shotInParts`). A film
 * planned on a model with long clips and then put on another one is made whole this way. The first part keeps the shot, its place
 * and its picture; the others follow it, each on a cut, and wait for a picture of their own. Nothing is made and nothing is paid for.
 */
export async function splitPlannerShots(env: RouteEnv & { projectId?: string; shotIds: readonly string[]; /** Shots a clip is being made for. */ making?: ReadonlySet<string>; clock?: Clock }): Promise<{ shots: Shot[] }> {
  const first = env.shotIds[0] ? await env.repository.getShot(env.shotIds[0]) : null, project = first ? await env.repository.getProject(first.projectId) : null;
  if (!first || !project || project.ownerId !== env.ownerId || (env.projectId && env.projectId !== project.id)) throw invalidInput("That shot was not found.", "Reload the page.");
  const read = async () => { const out: Shot[] = []; let cursor: string | undefined; do { const page = await env.repository.listShots(project.id, { limit: 200, cursor }); out.push(...page.items); cursor = page.nextCursor ?? undefined; } while (cursor); return out; };
  const shots = await read(), chosen = shots.filter((shot) => env.shotIds.includes(shot.id));
  if (chosen.length !== new Set(env.shotIds).size) throw invalidInput("That shot was not found.", "Reload the page.");
  // Everything is worked out before anything is written, so a shot that cannot be parted leaves the film as it was.
  const ready: Array<{ shot: Shot; parts: NonNullable<ReturnType<typeof partsOf>> }> = [];
  for (const shot of chosen) {
    const named = `Shot ${shot.index + 1}`;
    if (env.making?.has(shot.id)) throw conflict(`${named} is being made.`, "Wait for it to finish.");
    if (shot.latestGenerationId) throw invalidInput(`${named} has a clip already.`, "Duplicate the shot, then split the copy.");
    const ask = await askFor(env, shot, shots, project, false), limits = ask ? (await routeShot(env, ask, env.clock)).limits : null;
    const parts = limits ? partsOf(shot, limits) : null;
    if (!parts) throw invalidInput(`${named} cannot be split where it cuts.`, limits?.max && shot.durationSec > limits.max ? `Make it ${limits.max} s, or choose a model with longer clips.` : "It fits its model already.");
    ready.push({ shot, parts });
  }
  const now = iso((env.clock ?? systemClock).now()), added: string[] = [], changed: Shot[] = [];
  const specOf = (shot: Shot, part: (typeof ready)[number]["parts"][number], from: number) => {
    const { route: _route, pictureFaces: _faces, pictureNote: _note, join: _join, angles, subjects, sound, ...rest } = shot.spec!;
    const { dialogue: _lines, ...heard } = sound ?? {};
    // Whoever changed in an earlier part is as they became in the picture this one starts from.
    return { ...rest, subjects: (subjects ?? []).map((row) => looksInPart(row, angles ?? [], from, from + part.angles.length)), beats: part.angles.map((angle) => angle.action), angles: part.angles, durationSec: part.durationSec, ...(part.dialogue.length || Object.keys(heard).length ? { sound: { ...heard, ...(part.dialogue.length ? { dialogue: part.dialogue } : {}) } } : {}) };
  };
  try {
    // From the last to the first, so no place counted from the start moves under the next.
    for (const { shot, parts } of [...ready].reverse()) {
      const [head, ...others] = parts;
      for (const [n, part] of [...others.entries()].reverse()) {
        const made = await env.repository.insertShot({
          ...shot, id: newId("shot", env.clock ?? systemClock), index: shot.index + 1, title: `Shot ${shot.index + n + 2}`, prompt: part.prompt, durationSec: part.durationSec, spec: specOf(shot, part, parts.slice(0, n + 1).reduce((sum, row) => sum + row.angles.length, 0)),
          cut: "hard", startFrom: "blank", startImageAssetId: null, endImageAssetId: n === others.length - 1 ? shot.endImageAssetId ?? null : null,
          references: shot.references.map((row) => ({ ...row })), latestGenerationId: null, trimInMs: 0, trimOutMs: null, createdAt: now, updatedAt: now,
        });
        added.push(made.id);
      }
      changed.push(shot);
      await env.repository.updateShot(shot.id, { prompt: head!.prompt, durationSec: head!.durationSec, spec: { ...specOf(shot, head!, 0), ...(shot.spec!.pictureFaces ? { pictureFaces: shot.spec!.pictureFaces } : {}), ...(shot.spec!.join ? { join: shot.spec!.join } : {}) }, endImageAssetId: null, trimInMs: 0, trimOutMs: null, updatedAt: now });
    }
  } catch (error) {
    for (const id of added) await env.repository.deleteShot(id).catch(() => undefined);
    for (const was of changed) await env.repository.updateShot(was.id, was).catch(() => undefined);
    throw error;
  }
  return { shots: await read() };
}
