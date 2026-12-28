import { withContinuity } from "../../blocking/continuity.js";
import { withNewIdea, withoutLastPlan } from "../../jobs/last-plan.js";
import { arenaLine, inOneView, inViews, onlyHeard, CAST_SEEN_PROMPT, parseSeen, seenLabels, seenLine, anglesNeed, angleTiming, angleWords, craftFor, partedAngles, sharedAngles, runFieldRoom, runFits, filmKind, plannedFormat, shotCraftOn, type AngleTiming, timedAngles, withLinesPlaced, withoutPlacedLines, type Craft, type ShotAngle, withModelOverride, scriptLineSeconds, CLIP_VOICE_PACE, lineTimeNote, type LineTiming, FILM_CALL_BOUND, styleCamera, cameraPhrase, beatSeconds, crowdedNote, motionLine, scriptParts, statedLength, briefSubject, settingWithPlace, shotPlaces, filmLength, trackLength, fitSeconds, fitToLength, lengthProblem, lineBudget, shorterLinesPrompt, withShorterLines, SPEECH_PACE_FALLBACK, settlePeople, showsSubject, subjectProblem, withOwnOutfit, withSubjectSeen, planJobTool } from "@riff/core";
import { DEFAULT_SOUND, PLACE_LOOKS_MAX, effectiveTalking, joinSpoken, modelSpeech, oneShotEach, scriptPieces, withVoiceWords, writtenVoices, withCastBodies, notAPerson, styleProfile, filmRules } from "@riff/core";
import { readSavedMoves } from "../../blocking/moves-store.js";
import {
  type PlannedShot,
  adFormat,
  parseRolePick,
  planTemplate,
  startPictures,
  speechSeconds,
  speakableParts,
  briefTone,
  PRODUCT_DESCRIBE_PROMPT,
  parseProductNote,
  parseThings,
  productLine,
  propLine,
  PROPS_DESCRIBE_PROMPT,
  sellsThing,
  extractDialogue,
  withoutSpokenLines,
  type PlannedCharacter,
  assertPlanPayload,
  buildPlanInput,
  CAMERA_PRESETS,
  firstPlanPrompt,
  fitDurationToModel,
  withinHd,
  lintCuts,
  restedCuts,
  carriesOver,
  carriedLooks,
  fitPromptLength,
  planFieldRoom,
  scriptFieldRoom,
  openingCast,
  withSpotsApart,
  withoutFigures,
  agreeBeatPronouns,
  shotPromptRoom,
  IDEA_PASSES,
  SCRIPT_PASSES,
  treatmentPrompt,
  parseTreatment,
  beatsPrompt,
  parseBeats,
  shotsContext,
  planLints,
  reviewPrompt,
  parseReview,
  parseReviewScene,
  parseReviewCharacters,
  parseReviewLayout,
  spatialPlans,
  spatialLine,
  briefGenre,
  directionLints,
  directShots,
  cameraPresetForWords,
  presence,
  fillsFrame,
  sceneFromShots,
  applyPlanEdits,
  withTreatmentWorld,
  type PlanPass,
  iso,
  castEntries,
  castForShot,
  castLine,
  peopleOf,
  namedOnce,
  asksForLook,
  readForName,
  samePerson,
  type PlanPerson,
  castSentence,
  parseSceneNote,
  sceneEntries,
  sceneForShot,
  picturedPlaces,
  staysInOnePlace,
  bringsOthers,
  knownAs,
  showsCopies,
  withFacesLearned,
  sceneLine,
  settingLine,
  SCENE_DESCRIBE_PROMPT,
  keepValidLinks,
  liveProviderAllowed,
  loadRoleModel,
  mergeReferences,
  mergeScriptPlan,
  readScript,
  scriptPlanPrompt,
  textPlanPrompt,
  mergeTextPlan,
  videoLimitsFromSchema,
  type DurationLimits,
  newId,
  parsePlan,
  parseWorld,
  plannedChecks,
  plannerCameraIds,
  predictionText,
  PLAN_PAID_TIMEOUT_MS,
  repairPlanPrompt,
  readPaidCheckpoint,
  RiffError,
  runPaid,
  type ClaimedJob,
  type Clock,
  type HashFactory,
  type JobQueue,
  type PaidCheckpoint,
  type PlanCheckpoint,
  type PlanJobResult,
  type ImproveJobResult,
  improveSystem,
  improveRequest,
  improveShotSystem,
  heldToShot,
  filmFacts,
  momentsIn,
  tailorSystem,
  parseTailor,
  TAILOR_FAILED_LINE,
  type TailorJobResult,
  improvableWords,
  sceneWithRepair,
  reviseScene,
  type SceneJobResult,
  parseImprove,
  resolveProfile,
  IMPROVE_FAILED_LINE,
  type CastItem,
  type PlanPayload,
  type Project,
  varietyLine,
  type ReferenceUse,
  type Repository,
  type Shot,
  type Storage,
  type UsageMeter,
} from "@riff/core";
import { decideFilmSpeech, ensureProjectVoices, projectVoicePace } from "../../jobs/planner-sound.js";
import { syncVoiceWords } from "../../jobs/cast-voice.js";
import { join } from "node:path";
import { mkdir, writeFile } from "node:fs/promises";
import { renderFrames } from "../../blocking/render.js";
import { beatRuns, readTrack, sectionsLine, type TrackRead } from "../../media/beats.js";
import { listedCallCost, paidWithEstimate, recordCharge } from "../../usage/record.js";
import { describeVision } from "../../vision/describe.js";
import { extractPoster } from "../../ffmpeg/poster.js";
import { jobTmpDir, removeDir, writeObjectFile } from "../../ffmpeg/files.js";
import { clientForRole as defaultClientForRole } from "../../provider/for-role.js";
import type { SecretBox } from "../../secrets/secrets.js";
import type { SettingsStore } from "../../settings/settings-store.js";
import type { Ledger } from "../../ledger/reservations.js";
import type { AgentLog } from "../../ledger/agent-log.js";
import type { JobHandler, WorkerCtx } from "../registry.js";
import { refreshShotRoutes, routeShot } from "../../jobs/shot-route.js";

export type PlanHandlerDeps = {
  /** The cast's saved voices: a speaker with one keeps its words in a new plan. */
  voices?: import("../../voice/voice-store.js").VoiceStore;
  queue: JobQueue;
  settings: SettingsStore;
  secrets: SecretBox;
  storage: Storage;
  artifacts: import("@riff/core").ArtifactStore;
  repository: Repository;
  usage: UsageMeter;
  ledger: Ledger;
  log: AgentLog;
  dataDir: string;
  clock: Clock;
  hash: HashFactory;
  clientFor?: typeof defaultClientForRole;
  sleep?: typeof sleep;
};

/** Camera words that keep the camera still. */
const STILL_CAMERA = /^\s*(?:static|still|locked(?:[- ]off)?|fixed|none|no (?:camera )?(?:move|movement)|holds?(?: still)?|tripod)\b/i;

/** Cast pictures looked at together for a film whose shots are cut between angles; anyone past them is told apart by the words alone. */
const CAST_LOOK_MAX = 6;

const CANCELLED = () => new RiffError("cancelled", "This job was cancelled.", "Start a new one if you still want it.");

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(CANCELLED());
      return;
    }
    const t = setTimeout(resolve, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(CANCELLED());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function asCheckpoint(raw: unknown): PlanCheckpoint {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return raw as PlanCheckpoint;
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

/** Everything the model hears besides the brief or script itself. */
function planExtras(payload: PlanPayload, extras: { cast: string; scene: string; known?: string; track?: string; variety?: string }): string[] {
  const format = planTemplate(payload.format) ? null : adFormat(payload.format);
  const lines: string[] = [];
  if (format) lines.push(`Format: ${format.label}. ${format.hook}`);
  if (extras.track) lines.push(extras.track);
  if (payload.variant) {
    // One of three alternatives. The plain one is the film as its kind is usually made, which the format's own rules already say.
    if (payload.variant.setting === "length") lines.push(`This version runs calmer: fewer shots, each about ${payload.variant.value} seconds, held on one thing worth watching.`);
    else if (payload.variant.setting === "hook") lines.push(`This version opens another way: ${payload.variant.value}`);
    else if (!planTemplate(payload.variant.value)) lines.push(`Format variant: ${payload.variant.value}`);
  }
  if (payload.baseShots?.length) lines.push(`Keep this shot list, cast and look. Change only the requested variant setting: ${JSON.stringify(payload.baseShots.map(({ prompt, durationSec, cut, spec }) => ({ prompt, durationSec, cut, ...(spec?.sound?.dialogue?.length ? { dialogue: spec.sound.dialogue } : {}) })))}`);
  if (extras.variety) lines.push(extras.variety);
  if (extras.scene) lines.push(`Scene: ${extras.scene}`);
  if (extras.cast) lines.push(extras.cast);
  if (extras.known) lines.push(extras.known);
  return lines;
}

/** People already in the project without a picture: the planner reuses their names and looks instead of inventing new ones. */
function knownPeopleLine(memory: import("@riff/core").ProjectMemory | undefined): string {
  const people = (memory?.cast ?? []).filter((item) => item.kind === "person" && !item.references.length);
  if (!people.length) return "";
  return `People already in this short (keep their names and looks, do not list them in characters): ${people.map((item) => `${item.name}${item.description ? `: ${item.description.replace(/[.\s]+$/, "")}` : ""}`).join("; ")}.`;
}

/**
 * The track's length, when the format cuts to its track (a music video): the plan fills it. Music laid under an ad or a story
 * is cut to the edit instead, so its length says nothing about how long the short is.
 */
async function trackSeconds(repository: Repository, world: import("@riff/core").Project["world"], format: string | null): Promise<number> {
  const id = world.sound?.music?.assetId;
  if (!id || planTemplate(format)?.sound !== "track") return 0;
  const asset = await repository.getAsset(id);
  return asset?.durationSec ? Math.round(asset.durationSec) : 0;
}

function trackLine(seconds: number): string {
  return seconds ? `Track: ${seconds} seconds. The shots together should last about ${seconds} seconds.` : "";
}

/**
 * Invented people join the project cast with one look line, so every picture and clip that names them carries the same
 * description (and their picture, once one is made). An existing cast item of that name is kept as it is.
 */
export function withPlannedCharacters(memory: import("@riff/core").ProjectMemory, characters: readonly PlannedCharacter[], newId: () => string): import("@riff/core").ProjectMemory {
  const cast = [...memory.cast];
  let heard = false;
  for (const person of characters) {
    const at = cast.findIndex((item) => samePerson(item.name, person.name));
    // Someone already in the cast keeps everything they have; how they sound is added only where nothing says it yet.
    if (at >= 0) { if (person.voice && !cast[at]!.voice) { cast[at] = { ...cast[at]!, voice: person.voice }; heard = true; } continue; }
    cast.push({ id: newId(), name: person.name, kind: "person", sourceId: null, references: [], sheetAssetId: null, viewAssetIds: [], description: person.look, pin: "named", identityAssets: [], by: "plan", ...(person.voice ? { voice: person.voice } : {}) });
  }
  return cast.length === memory.cast.length && !heard ? memory : { ...memory, cast, revision: memory.revision + 1 };
}

/**
 * Cast ids for a shot: its attached pictures, the cast it lists, and whoever its words put in the frame. Someone the words
 * call off screen, or name only as what another person looks at, is not in the shot: listing them attached their picture,
 * and the picture and the clip then drew a person the words keep out.
 */
function shotSubjects(memory: import("@riff/core").ProjectMemory, uses: readonly ReferenceUse[], planned: PlannedShot): Array<{ castId: string; label: string; action: string }> {
  const said = [...(planned.cast ?? []), ...(planned.dialogue ?? []).map((row) => row.who)];
  const named = { has: (name: string) => said.some((row) => samePerson(row, name)) };
  // What a shot cut between angles shows is told in them: its own words may only say what it opens on.
  const words = [planned.prompt, ...(planned.angles ?? []).map((angle) => angle.action)].join(" "), everyone = memory.cast.map((item) => item.name);
  return memory.cast.filter((item) => item.kind === "product" ? showsProduct(words, item.name) : !onlyHeard(planned, item.name.trim())).filter((item) => {
    if (item.references.some((ref) => uses.some((use) => use.source.type === ref.source.type && use.source.id === ref.source.id))) return true;
    const where = presence(planned, item.name.trim(), everyone);
    if (item.kind === "product") return named.has(item.name) || where !== "none";
    // With no cast list to go by (a script the model left bare), a name the words aim at still counts, as it always did.
    return where === "seen" || (named.has(item.name) && where !== "off") || (where === "target" && planned.cast === undefined);
  }).map((item) => ({ castId: item.id, label: item.name, action: "" }));
}

/**
 * An attached picture is left off a shot that only hears that person, whose words say they are off screen, or aim a look at them in a frame one
 * face fills. Any other mention keeps the picture, as before: "cut to Image 2" names a picture to use, not a person to look at.
 */
function inFrameUses(planned: PlannedShot, uses: ReferenceUse[], cast: ReturnType<typeof castEntries>): ReferenceUse[] {
  const one = fillsFrame(planned), everyone = cast.map((row) => row.label);
  return uses.filter((use) => {
    const entry = cast.find((row) => row.use.source.type === use.source.type && row.use.source.id === use.source.id);
    if (use.role === "identity" && entry?.names.some((name) => onlyHeard(planned, name))) return false;
    const said = entry?.names.map((name) => presence(planned, name, everyone)).filter((where) => where !== "none") ?? [];
    return !said.length || said.some((where) => where === "seen" || (where === "target" && !one));
  });
}

/** A shot cut between angles as it was read: every line in one of its angles, and the angles filling its time. Any other shot as it is. */
function runTimed(shot: PlannedShot, timing: AngleTiming): PlannedShot {
  if (!shot.angles?.length) return shot;
  const angles: ShotAngle[] = withLinesPlaced(shot.angles, shot.dialogue);
  return { ...shot, angles: timedAngles(angles, Math.max(shot.durationSec, anglesNeed(angles, timing)), timing) };
}

/**
 * The light the writer gives the place of a shot cut between angles, beside the attached picture of it. The picture's own line says what is there
 * in a sentence ("a murky sky"); a script that says the sky is dark red was heard by the planner alone, and the sky of each
 * shot's picture was its own.
 */
function arenaLight(location: string | undefined, places: ReadonlyArray<{ name: string; lighting: string }>): string {
  const place = places.find((row) => row.name.toLowerCase() === (location ?? "").trim().toLowerCase() && row.lighting.trim()) ?? places.find((row) => row.lighting.trim());
  return place ? `Scene lighting: ${place.lighting.trim().replace(/[.\s]+$/, "")}.` : "";
}

/** The longest clip the draft model makes, or null when it does not say. */
function longestShot(limits: DurationLimits | null): number | null {
  if (!limits) return null;
  if (limits.durations.length) return Math.max(...limits.durations);
  return limits.max;
}

/**
 * A spoken part longer than the longest clip is split across shots: the next part continues from the same shot (a continue
 * cut), with the same action, so the voice never runs over a different picture. Splits at sentence ends, then at clause
 * ends, never inside a clause: a thought is not cut in two. `voice` is the voice's own pace once one of its lines is made. A
 * shot cut between angles says its lines over them, at its kind's pace (`inAngles`): it is parted between its angles first, and
 * where one line alone is too long its angles are shared out with it.
 */
export function splitLongLines(shots: readonly PlannedShot[], maxSec: number | null, voice?: number | null, inAngles?: AngleTiming): PlannedShot[] {
  if (!maxSec) return [...shots];
  const out: PlannedShot[] = [];
  for (const shot of shots.flatMap((row) => (inAngles ? partedAngles(row, maxSec, inAngles) : [row]))) {
    const run = inAngles && shot.angles?.length ? shot.angles : null, pace = run ? inAngles!.pace : voice;
    if (run && runFits(withLinesPlaced(run, shot.dialogue), maxSec, inAngles!)) { out.push(shot); continue; }
    const lines = shot.dialogue?.length ? shot.dialogue : extractDialogue(shot.prompt).map((row) => ({ who: row.who || "Speaker", line: row.line }));
    if (speechSeconds(lines, pace) <= maxSec) { out.push(shot); continue; }
    type Said = { who: string; line: string; delivery?: string };
    const pieces: Said[][] = [[]];
    for (const row of lines as Said[]) {
      const said = (line: string): Said => ({ who: row.who, line, ...(row.delivery ? { delivery: row.delivery } : {}) });
      for (const unit of speakableParts(row.line, (text) => speechSeconds([{ line: text }], pace) <= maxSec)) {
        const current = pieces[pieces.length - 1]!;
        if (current.length && speechSeconds([...current, said(unit)], pace) > maxSec) pieces.push([said(unit)]);
        else if (current.length && current[current.length - 1]!.who === row.who) current[current.length - 1] = said(joinSpoken(current[current.length - 1]!.line, unit));
        else current.push(said(unit));
      }
    }
    if (run) { out.push(...sharedAngles(shot, pieces, maxSec, inAngles!)); continue; }
    pieces.forEach((dialogue, part) => out.push(part === 0 ? { ...shot, prompt: withoutSpokenLines(shot.prompt, lines), dialogue } : { ...shot, prompt: withoutSpokenLines(shot.prompt, lines), dialogue, cut: "continue", references: [] }));
  }
  return out;
}

function parseMemoryOf(world: import("@riff/core").Project["world"]): import("@riff/core").ProjectMemory {
  return world.memory ?? parseWorld(world).memory!;
}

/**
 * How long a shot is made: as planned, or as long as its lines and its actions take when that is more. Where a script gives a
 * scene its own time (`timed`), only a line that would be cut off stretches it. A script or text the person wrote (`written`)
 * is timed in its own order, what is written before a line first; an idea's lines are planned over their shot's action.
 */
function spokenLength(planned: PlannedShot, limits: DurationLimits | null, opts: LineTiming & { written: boolean; timed: boolean; angles: AngleTiming }): number {
  // A shot cut between angles is as long as they are, with its lines said inside them.
  if (planned.angles?.length) { const need = Math.max(planned.durationSec, anglesNeed(planned.angles, opts.angles)); return limits ? fitDurationToModel(need, limits) : need; }
  // A shot is also as long as its beats need: three actions in four seconds is what a model drops or freezes.
  const needed = Math.max(opts.written ? scriptLineSeconds(planned, opts) : 0, opts.timed ? 0 : speechSeconds(planned.dialogue ?? [], opts.pace), opts.timed ? 0 : beatSeconds(planned.beats, opts.beatSec));
  if (needed <= planned.durationSec) return planned.durationSec;
  return limits ? fitDurationToModel(needed, limits) : needed;
}

/**
 * Lens, blocking and how the shot ends have no column of their own: they join the prompt, where the person can edit them. `run`
 * is the film's kind where it has a way of its own (`craftFor`), and the pace its lines are timed at.
 */
function withDirections(planned: Pick<PlannedShot, "prompt" | "lens" | "blocking" | "motion" | "endState" | "openState" | "beats" | "angles" | "dialogue" | "cast">, motionRoom?: number | null, run: { craft: Craft | null; pace?: number | null } = { craft: null }): string {
  // A shot cut between angles is told angle by angle, each with its second and the lines said in it. It ends on the move, so no last view is written.
  if (planned.angles?.length) {
    const words = withoutPlacedLines(planned.prompt, planned.dialogue ?? []);
    return [words, planned.openState ? `Opens with: ${planned.openState.replace(/[.\s]+$/, "")}.` : "", `Motion: ${angleWords(planned.angles, planned.dialogue, planned.prompt, run.pace, run.craft ? { wide: run.craft.firstFrame.wide, people: run.craft.fast !== null || (run.craft.wideOfPeople === true && (planned.cast ?? [])), cast: planned.cast ?? [] } : {})}`].filter(Boolean).join(" ");
  }
  // The beats in order are the motion a clip is told.
  const motion = motionLine(planned.beats, planned.motion, motionRoom);
  const extra = [planned.lens ? `Lens: ${planned.lens}.` : "", planned.openState ? `Opens with: ${planned.openState.replace(/[.\s]+$/, "")}.` : "", motion ? `Motion: ${motion.replace(/[.\s]+$/, "")}.` : "", planned.blocking ? `Blocking: ${planned.blocking.replace(/[.\s]+$/, "")}.` : "", planned.endState ? `Ends with: ${planned.endState.replace(/[.\s]+$/, "")}.` : ""].filter(Boolean);
  return extra.length ? `${planned.prompt} ${extra.join(" ")}` : planned.prompt;
}

/**
 * The picture behind an attached item, so it can be looked at: an uploaded picture itself, a Library reference's first
 * picture, or an avatar's cover. Only reading `getAsset` missed every Library item, so a product attached from the Library
 * was never described and the planner invented one.
 */
export async function pictureAsset(repository: Repository, ownerId: string, source: ReferenceUse["source"]): Promise<import("@riff/core").Asset | null> {
  let id: string | undefined = source.id;
  if (source.type === "reference") { const row = await repository.getReference(source.id); id = row?.ownerId === ownerId ? row.assetIds[0] : undefined; }
  else if (source.type === "avatar") { const row = await repository.getAvatar(source.id); id = row?.ownerId === ownerId ? [...row.views].sort((a, b) => a.position - b.position)[0]?.assetId : undefined; }
  const asset = id ? await repository.getAsset(id) : null;
  return asset && asset.ownerId === ownerId && asset.kind === "image" ? asset : null;
}

/**
 * Whether a shot's words show the product. A product the planner listed but the words never name is left off the shot:
 * attached anyway, its picture fought words about something else and the picture model blended the two.
 */
export function showsProduct(words: string, name: string): boolean {
  const text = words.toLowerCase();
  if (/\bthe product\b/.test(text) || text.includes(name.trim().toLowerCase())) return true;
  const noun = name.trim().toLowerCase().split(/\s+/).at(-1) ?? "";
  if (noun.length < 3) return false;
  return (text.match(/[\p{L}]+/gu) ?? []).some((word) => word === noun || (word.length >= 4 && (noun.endsWith(word) || word.endsWith(noun))));
}

/** Attached items this owner can use, each with the name a script or the planner may call it by. Anything else is dropped. */
async function ownedAttachments(repository: Repository, ownerId: string, uses: readonly ReferenceUse[]): Promise<{ use: ReferenceUse; name: string | null }[]> {
  const out: { use: ReferenceUse; name: string | null }[] = [];
  for (const use of mergeReferences([], [...uses])) {
    const { type, id } = use.source;
    if (type === "avatar") { const row = await repository.getAvatar(id); if (row?.ownerId === ownerId) out.push({ use, name: row.name }); }
    else if (type === "reference") { const row = await repository.getReference(id); if (row?.ownerId === ownerId) out.push({ use, name: row.name }); }
    else { const row = await repository.getAsset(id); if (row?.ownerId === ownerId && row.kind === "image") out.push({ use, name: row.name ?? null }); }
  }
  return out;
}

/**
 * The limits a plan is fitted to: those of the model its shots will really be drafted on. A Planner shot starts from a
 * picture, so the model is the one the route picks for a start frame and the plan's attached pictures (the Settings pick,
 * the auto pick, or the model the input fallback moves to), not simply the Settings draft model: planned for one and made
 * on another, shots came out at lengths the second model does not make. Falls back to the Settings model when the route
 * cannot be read; no limits when that cannot be read either.
 */
async function videoDurationLimits(deps: PlanHandlerDeps, ownerId: string, references: readonly ReferenceUse[], filmModel: import("@riff/core").ModelOverride | null): Promise<(DurationLimits & { modelId: string; promptMax: number | null; framesOnly?: true }) | null> {
  try {
    const route = await routeShot({ settings: deps.settings, secrets: deps.secrets, repository: deps.repository, storage: deps.storage, dataDir: deps.dataDir, ownerId }, { startFrame: true, references, durationSec: 4, ...(filmModel ? { model: filmModel, framesShowCast: true } : {}) }, deps.clock);
    if (route.limits) {
      const { promptMax, modelId, framesOnly } = route.limits, { min, max, durations } = withinHd(route.limits, route.final?.longest);
      return min === null && max === null && durations.length === 0 && !promptMax ? null : { min, max, durations, modelId, promptMax, ...(framesOnly ? { framesOnly } : {}) };
    }
  } catch { /* the Settings model below */ }
  try {
    const { client, pick } = (deps.clientFor ?? defaultClientForRole)({ roles: withModelOverride(deps.settings.getModelRoles(), "videoPreview", filmModel), role: "videoPreview", getKey: (kind) => deps.secrets.getText(kind) });
    const model = await loadRoleModel(client, pick);
    const { output } = videoLimitsFromSchema(model.schema, pick.id);
    // A model that lists a prompt limit but no lengths still sizes the plan to its prompt.
    return output.min === null && output.max === null && output.durations.length === 0 && !model.caps.promptMax ? null : { min: output.min, max: output.max, durations: output.durations, modelId: pick.id, promptMax: model.caps.promptMax ?? null, ...(model.caps.referenceImageMax === 0 ? { framesOnly: true as const } : {}) };
  } catch {
    return null;
  }
}

export function createPlanHandler(getDeps: () => PlanHandlerDeps): JobHandler {
  return async (job: ClaimedJob, ctx: WorkerCtx, signal: AbortSignal) => {
    const deps = getDeps();
    const payload = assertPlanPayload(job.payload);
    if (liveProviderAllowed()) deps.artifacts.requireRemote();
    const loaded = await deps.repository.getProject(payload.projectId);
    if (!loaded || loaded.ownerId !== job.ownerId) throw new RiffError("not_found", "The project was not found.", "Reload the page.");
    const seen = new Map<string, Partial<CastItem>>();
    /** A film whose people and things have with them what a look at their pictures found. */
    const withSeen = (film: Project): Project => {
      const memory = film.world.memory;
      if (!memory?.cast.some((item) => seen.has(item.id))) return film;
      return { ...film, world: { ...film.world, memory: { ...memory, revision: memory.revision + 1, cast: memory.cast.map((item) => ({ ...item, ...seen.get(item.id) })) } } };
    };
    // A plan from a different brief is a different plan: it does not inherit the place the last plan settled on or the people
    // it invented. What the person set or attached (a chosen scene, their cast, their avatars) stays, as does everything in
    // a re-plan of the same brief, a variant or a continuation. A shot's words to improve or to lay out are no brief at all.
    const asPlanned = (film: Project): Project => (payload.mode ? film : withSeen(withoutLastPlan(payload.newIdea ? withNewIdea(film, payload.newIdea) : film, payload)));
    const project = asPlanned(loaded);
    /**
     * Keeps with someone what a look at their picture found. The look is paid for, so it is saved at once, on the film as it is
     * now; whatever else this plan changes of the film waits until the plan is ready.
     */
    const keepSeen = async (rows: ReadonlyMap<string, Partial<CastItem>>) => {
      for (const [id, row] of rows) seen.set(id, { ...seen.get(id), ...row });
      project.world = withSeen(project).world;
      const now = await deps.repository.getProject(payload.projectId), next = now && withSeen(now);
      if (next && next !== now) await deps.repository.saveProject({ ...next, updatedAt: iso(deps.clock.now()) });
    };
    // A spoken shot is sized at the pace of the short's own voices once one is made, else at the named fallback. The voices of a
    // film's last plan are not those of another idea.
    const pace = payload.newIdea ? null : await projectVoicePace({ ownerId: job.ownerId, project: loaded, queue: deps.queue, repository: deps.repository }).catch(() => null);

    const resolveClient = deps.clientFor ?? defaultClientForRole;
    const { client, pick } = resolveClient({
      roles: deps.settings.getModelRoles(),
      role: "planner",
      getKey: (kind) => deps.secrets.getText(kind),
    });
    const model = await loadRoleModel(client, pick);
    const cameras = plannerCameraIds(CAMERA_PRESETS);
    // A scene picture is one by its role, from an upload or the Library alike; only uploads counted, so a Library place joined the cast as a person.
    const isScenePicture = (use: ReferenceUse) => use.source.type !== "avatar" && use.role === "scene";
    // A product is not a person to cast: it is described to the planner on its own line and attached only where a shot shows it.
    const productIds = new Set((project.world.memory?.cast ?? []).filter((item) => item.kind === "product").flatMap((item) => item.references.map((ref) => ref.source.id)));
    const cast = castEntries(await ownedAttachments(deps.repository, job.ownerId, payload.references.filter((use) => !isScenePicture(use) && !productIds.has(use.source.id))));
    // Everyone this plan may name, by every name it may use, with the project cast's name as the one that is saved. An attached
    // picture of someone already in the cast is that person; one of nobody yet is known by its label.
    const castRows = (project.world.memory?.cast ?? []).filter((item) => item.kind !== "product");
    const knownRows: PlanPerson[] = [
      ...castRows.map((item) => ({ name: item.name, aliases: [...item.references.flatMap((ref) => (ref.character ? [ref.character] : [])), ...cast.filter((entry) => item.references.some((ref) => ref.source.type === entry.use.source.type && ref.source.id === entry.use.source.id)).flatMap((entry) => entry.names)], pictured: item.references.length > 0 })),
      ...cast.map((entry) => ({ name: entry.label, aliases: entry.names, pictured: true })),
    ];
    const known = peopleOf(knownRows);
    const lookAsked = asksForLook(payload.short);
    const sceneAttached = payload.baseShots?.length ? [] : await ownedAttachments(deps.repository, job.ownerId, payload.references.filter(isScenePicture));
    const read = payload.baseShots?.length ? { kind: "brief" as const } : readScript(payload.short);
    // A film of one shot to a scene has them planned again by their place in the list, each still one shot, so no other shot
    // moves. Where a scene took several shots, the scene is planned again as a whole and may take more or fewer. Which shots those
    // are is settled here: one added, moved or taken out while planning never has another's words written over it.
    const again = payload.replanIndices?.length ? new Set(payload.replanIndices) : null;
    const inFilm = again ? (await allShots(deps.repository, payload.projectId)).map((shot) => shot.id) : [];
    const cutFrom = project.world.script?.madeFrom;
    const byScene = read.kind === "script" && inFilm.length > 0 && cutFrom !== undefined && !oneShotEach(scriptPieces(payload.short), inFilm, cutFrom);
    const sceneAt = new Map(inFilm.flatMap((id, at) => { const scene = byScene ? cutFrom[id] : at; return scene === undefined ? [] : [[id, scene] as const]; }));
    const scenes = read.kind === "script" ? read.scenes.map((scene) => (again && !byScene ? { ...scene, single: true } : scene)) : null;
    // A drawn, rendered or clay film is staged, timed and checked in its own terms (its style record says how).
    const stylePackId = project.world.memory?.look.stylePackId ?? null;
    const { beatSec } = styleProfile(stylePackId);
    // The kind of film this is: what the person chose, else what the words plainly are (a creator's ad, a demo, a match, a
    // chase, a fight). A parody is comedy played straight, whatever happens in it, so an idea that asks for one is read as that first.
    const parody = read.kind === "brief" && !payload.baseShots?.length ? briefGenre(payload.short) : null;
    const { format, genre, toUs } = filmKind({ format: payload.format, genre: payload.genre ?? parody, logline: payload.short });
    const blocks = read.kind === "text" ? read.blocks : null;

    const startedAt = job.startedAt ? Date.parse(job.startedAt) : deps.clock.now();

    async function beat(update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) {
      const hb = await ctx.heartbeat(update);
      if (hb.cancelRequested) throw CANCELLED();
    }

    // Scene pictures are described once (cached on the project), so a text-only planner can use them. A failed look is not a failed plan.
    const sceneNotes: NonNullable<typeof project.world.sceneNotes> = { ...(project.world.sceneNotes ?? {}) };
    const tmp = jobTmpDir(deps.dataDir, job.id);
    // Looking at scenes must never use the calls the plan itself needs: keep room for the planner and its one repair.
    const lookRoom = Math.max(0, Math.min(PLACE_LOOKS_MAX, deps.settings.getBudget().perJobCalls - 2));
    for (const [n, item] of sceneAttached.slice(0, lookRoom).entries()) {
      const id = item.use.source.id;
      // Every picture and clip of the film is told its place from this look, so one that fails is tried once more, as the look at its people is.
      for (let tries = 2; tries > 0 && !sceneNotes[id]; tries -= 1) try {
        await mkdir(tmp, { recursive: true });
        const asset = await pictureAsset(deps.repository, job.ownerId, item.use.source);
        if (!asset) break;
        const original = join(tmp, `scene-${n}-original`), png = join(tmp, `scene-${n}.png`);
        await writeObjectFile(deps.storage, asset.storageKey, original);
        if (!(await extractPoster(original, png))) break;
        const { text } = await describeVision({
          jobId: job.id, ownerId: job.ownerId, projectId: payload.projectId, role: "describe", prompt: SCENE_DESCRIBE_PROMPT, framePaths: [png], referenceUrls: [],
          timeoutMs: Math.min(job.timeoutMs, PLAN_PAID_TIMEOUT_MS), startedAt, queue: deps.queue, settings: deps.settings, secrets: deps.secrets, storage: deps.storage, usage: deps.usage,
          ledger: deps.ledger, log: deps.log, clock: deps.clock, heartbeat: beat, sleep: deps.sleep ?? sleep, progressLabel: "Planning", checkpointKey: `scene-${id.toLowerCase()}`, clientFor: deps.clientFor,
        }, signal);
        sceneNotes[id] = parseSceneNote(text);
      } catch (error) {
        if (signal.aborted || (error instanceof RiffError && error.code === "cancelled")) throw CANCELLED();
      }
    }
    // The planner reads only words, so the product photo is looked at once and named. The note is kept on the cast item.
    // Only a plan reads the note: an Improve, a layout draft or a tailored direction never pays for that look.
    let productNote = "";
    if (!payload.baseShots?.length && !payload.mode && !sellsThing(format, genre)) {
      // A story's props are looked at once, all together, and each is told as the thing it is.
      const props = (project.world.memory?.cast ?? []).filter((item) => item.kind === "product" && item.references.length > 0 && !item.missing).slice(0, CAST_LOOK_MAX);
      const unknown = props.filter((item) => !item.description.trim()), looks = new Map<string, Partial<CastItem>>();
      // A thing is in the shots that show it. Kept in every one, a cup from the kitchen was in the sword fight as well.
      const everywhere = props.filter((item) => item.pin === "always");
      if (everywhere.length) await keepSeen(new Map(everywhere.map((item) => [item.id, { pin: "named" as const }])));
      if (unknown.length) try {
        await mkdir(tmp, { recursive: true });
        const pngs: string[] = [], looked: typeof unknown = [];
        for (const [n, item] of unknown.entries()) {
          const asset = await pictureAsset(deps.repository, job.ownerId, item.references[0]!.source);
          const original = join(tmp, `prop-${n}-original`), png = join(tmp, `prop-${n}.png`);
          if (!asset) continue;
          await writeObjectFile(deps.storage, asset.storageKey, original);
          if (await extractPoster(original, png)) { pngs.push(png); looked.push(item); }
        }
        if (looked.length) {
          const { text } = await describeVision({
            jobId: job.id, ownerId: job.ownerId, projectId: payload.projectId, role: "describe", prompt: PROPS_DESCRIBE_PROMPT, framePaths: pngs, frameLabels: looked.map((_item, n) => `Object ${n + 1}`), referenceUrls: [],
            timeoutMs: Math.min(job.timeoutMs, PLAN_PAID_TIMEOUT_MS), startedAt, queue: deps.queue, settings: deps.settings, secrets: deps.secrets, storage: deps.storage, usage: deps.usage,
            ledger: deps.ledger, log: deps.log, clock: deps.clock, heartbeat: beat, sleep: deps.sleep ?? sleep, progressLabel: "Planning", checkpointKey: "props", clientFor: deps.clientFor,
          }, signal);
          parseThings(text, looked.length).forEach((row, n) => {
            const item = looked[n]!, name = item.name === "The product" && row?.name ? `the ${row.name}` : item.name;
            if (row) looks.set(item.id, { name, description: row.look, pin: "named", references: item.references.map((ref) => ({ ...ref, character: name })) });
          });
          if (looks.size) await keepSeen(looks);
        }
      } catch (error) {
        if (signal.aborted || (error instanceof RiffError && error.code === "cancelled")) throw CANCELLED();
      }
      productNote = props.map((item) => propLine(looks.get(item.id)?.name ?? item.name, looks.get(item.id)?.description ?? item.description)).join("\n");
    } else if (!payload.baseShots?.length && !payload.mode) {
      const memoryNow = project.world.memory;
      const product = memoryNow?.cast.find((item) => item.kind === "product" && item.references.length > 0 && !item.missing);
      if (product && memoryNow) {
        let named = product;
        if (!product.description.trim()) {
          try {
            await mkdir(tmp, { recursive: true });
            const asset = await pictureAsset(deps.repository, job.ownerId, product.references[0]!.source);
            const original = join(tmp, "product-original"), png = join(tmp, "product.png");
            if (asset) {
              await writeObjectFile(deps.storage, asset.storageKey, original);
              if (await extractPoster(original, png)) {
                const { text } = await describeVision({
                  jobId: job.id, ownerId: job.ownerId, projectId: payload.projectId, role: "describe", prompt: PRODUCT_DESCRIBE_PROMPT, framePaths: [png], referenceUrls: [],
                  timeoutMs: Math.min(job.timeoutMs, PLAN_PAID_TIMEOUT_MS), startedAt, queue: deps.queue, settings: deps.settings, secrets: deps.secrets, storage: deps.storage, usage: deps.usage,
                  ledger: deps.ledger, log: deps.log, clock: deps.clock, heartbeat: beat, sleep: deps.sleep ?? sleep, progressLabel: "Planning", checkpointKey: "product", clientFor: deps.clientFor,
                }, signal);
                const note = parseProductNote(text);
                if (note) named = { ...product, name: product.name === "The product" ? `the ${note.product}` : product.name, description: [note.look, note.use ? `Used: ${note.use}` : ""].filter(Boolean).join(" ").slice(0, 200), pin: "named", references: product.references.map((ref) => ({ ...ref, character: product.name === "The product" ? `the ${note.product}` : product.name })) };
              }
            }
          } catch (error) {
            if (signal.aborted || (error instanceof RiffError && error.code === "cancelled")) throw CANCELLED();
          }
          if (named === product) deps.log.append({ jobId: job.id, projectId: payload.projectId, actor: "planner", action: "product_unread", stage: null, detail: { source: product.references[0]!.source.type } });
        }
        if (named.pin === "always") named = { ...named, pin: "named" };
        if (named !== product) await keepSeen(new Map([[product.id, { name: named.name, description: named.description, pin: named.pin, references: named.references }]]));
        // With no description, the Library name is the only word on what it is.
        const libraryName = named.description.trim() ? "" : product.references[0]!.source.type === "reference" ? (await deps.repository.getReference(product.references[0]!.source.id))?.name ?? "" : "";
        productNote = productLine(named.name, named.description, libraryName);
      }
    }
    // A music video's track is read once, on this computer: its sections shape the plan and its beats set the cuts.
    const track: TrackRead | null = await (async () => {
      const trackId = project.world.sound?.music?.assetId;
      if (payload.baseShots?.length || planTemplate(payload.format)?.sound !== "track" || !trackId) return null;
      const asset = await deps.repository.getAsset(trackId);
      if (!asset || asset.ownerId !== job.ownerId) return null;
      try {
        await mkdir(tmp, { recursive: true });
        const path = join(tmp, "track");
        await writeObjectFile(deps.storage, asset.storageKey, path);
        return await readTrack(path, signal);
      } catch {
        if (signal.aborted) throw CANCELLED();
        return null;
      }
    })();
    await removeDir(tmp);
    const sceneSet = sceneEntries(sceneAttached.map((item) => ({ ...item, name: payload.placeNames?.[item.use.source.id] ?? item.name, note: sceneNotes[item.use.source.id] ?? null })));
    const trackSec = payload.baseShots?.length ? 0 : await trackSeconds(deps.repository, project.world, payload.format);
    const extras = planExtras(payload, {
      cast: castLine(cast),
      scene: [project.world.scene ? JSON.stringify(project.world.scene) : "", sceneLine(sceneSet)].filter(Boolean).join("\n"),
      known: [productNote, knownPeopleLine(project.world.memory)].filter(Boolean).join("\n"),
      // What an open idea leaves out is drawn by the app (seeded by the job), not left to the model's favourites.
      variety: scenes !== null || blocks !== null || payload.baseShots?.length ? "" : varietyLine({ format, seed: job.id, brief: payload.short, hasPresenter: Boolean(castLine(cast)) || Boolean(knownPeopleLine(project.world.memory)) }),
      track: payload.baseShots?.length ? "" : [trackLine(trackSec), track ? sectionsLine(track.sections) : ""].filter(Boolean).join("\n"),
    });
    // The story steps' own answers, once they are made: the shots are planned from them.
    const context: string[] = [];
    // Every plan learns the draft model's lengths: a script fits its timing to them, an idea is told them and clamped to them.
    const limits = payload.baseShots?.length ? null : await videoDurationLimits(deps, job.ownerId, payload.references, project.world.models?.clips ?? null);
    // The length the film is held to: what the brief states, else its format's own short length. A script, a track and a
    // re-plan of chosen shots set their own. An alternative with longer shots has fewer of them, not a longer film.
    // A script that gives none of its scenes a length, but states the film's ("About 30 seconds"), is held to that like an
    // idea is: its scenes are sized by what happens in them, inside the stated time where their action allows.
    const untimedScript = scenes !== null && scenes.every((scene) => scene.durationSec === null) && Boolean(statedLength(payload.short)?.seconds);
    const film = (scenes === null || untimedScript) && blocks === null && !payload.baseShots?.length && !trackSec && !payload.replanIndices?.length ? filmLength(format, payload.short) : null;
    // What the finished plan is held to: that length, or the end of the track it is cut to.
    const held = film ?? (trackSec && !payload.replanIndices?.length ? trackLength(trackSec) : null);
    // An alternative made from a plan is made at lengths the model takes, so the list shows what will be rendered.
    const variantLimits = payload.baseShots?.length ? await videoDurationLimits(deps, job.ownerId, payload.references, project.world.models?.clips ?? null) : null;
    // How this kind is shot in this style on this model: in single views where the writer has made every shot of it.
    const clipModel = (limits ?? variantLimits)?.modelId ?? project.world.models?.clips?.id ?? parseRolePick(deps.settings.getModelRoles().videoPreview ?? "")?.id;
    const ownVoices = effectiveTalking(project.world.sound ?? DEFAULT_SOUND, modelSpeech(null, clipModel)) === "voice";
    const kind = craftFor({ format, genre, toUs, stylePackId, modelId: clipModel, longestSec: longestShot(limits ?? variantLimits), ownVoices }), craft: Craft | null = kind && scenes?.every((scene) => scene.view) ? inViews(kind) : kind;
    // What the planner is told: the model's lengths, and how long the whole short runs when a track sets it. An alternative keeps
    // its plan's lengths and is told none, but how many angles one of its clips may hold is its model's all the same.
    const planLimits = limits || trackSec || film ? { ...(limits ?? { min: null, max: null }), ...(trackSec ? { targetSec: trackSec } : {}), ...(film ? { film } : {}) } : craft && clipModel ? { min: null, max: null, modelId: clipModel } : null;
    const inAngles = angleTiming(craft, pace);

    // A film whose shots are cut between angles has to tell its people apart by sight, so each one's picture is looked at once and
    // what it shows is kept with them. The planner is told it, and so is the clip, in place of a name the video model never gets.
    // On a model that takes no pictures of people that holds for any film, unless their own words already tell them apart.
    const pictured = (project.world.memory?.cast ?? []).filter((item) => item.kind !== "product" && item.references.length > 0 && !item.missing);
    const nameless = Boolean(limits?.framesOnly) && seenLabels(pictured).size < pictured.length;
    if ((craft || nameless) && !payload.mode && !payload.baseShots?.length && project.world.memory) {
      const memoryNow = project.world.memory;
      const people = pictured.slice(0, CAST_LOOK_MAX);
      // Looked at side by side, so each is told by what sets them apart from the others; again only when one of the pictures is new.
      // A look that fails is tried once more, on the same paid call where one was sent; after that they are told apart by the words alone.
      for (let tries = 0; tries < 2 && people.some((item) => memoryNow.cast.find((row) => row.id === item.id)?.seen?.of !== item.references[0]!.source.id); tries += 1) try {
        await mkdir(tmp, { recursive: true });
        const pngs: string[] = [], looked: typeof people = [];
        for (const [n, item] of people.entries()) {
          const asset = await pictureAsset(deps.repository, job.ownerId, item.references[0]!.source);
          const original = join(tmp, `cast-${n}-original`), png = join(tmp, `cast-${n}.png`);
          if (!asset) continue;
          await writeObjectFile(deps.storage, asset.storageKey, original);
          if (await extractPoster(original, png)) { pngs.push(png); looked.push(item); }
        }
        const room = deps.settings.getBudget().perJobCalls - await deps.ledger.openCount({ jobId: job.id, kind: "call" }) - 3;
        if (!looked.length || room <= 0) break;
        const ids = looked.map((item) => item.references[0]!.source.id);
        const { text } = await describeVision({
          jobId: job.id, ownerId: job.ownerId, projectId: payload.projectId, role: "describe", prompt: CAST_SEEN_PROMPT, framePaths: pngs, frameLabels: looked.map((_item, n) => `Character ${n + 1}`), referenceUrls: [],
          timeoutMs: Math.min(job.timeoutMs, PLAN_PAID_TIMEOUT_MS), startedAt, queue: deps.queue, settings: deps.settings, secrets: deps.secrets, storage: deps.storage, usage: deps.usage,
          ledger: deps.ledger, log: deps.log, clock: deps.clock, heartbeat: beat, sleep: deps.sleep ?? sleep, progressLabel: "Planning", checkpointKey: `cast-${ids[0]!.toLowerCase()}`, clientFor: deps.clientFor,
        }, signal);
        const told = new Map(parseSeen(text, ids).flatMap((row, n) => (row ? [[looked[n]!.id, { seen: row }] as const] : [])));
        if (told.size) await keepSeen(told);
        break;
      } catch (error) {
        // Pictures that cannot be read are not a failed plan.
        if (signal.aborted || (error instanceof RiffError && error.code === "cancelled")) throw CANCELLED();
      } finally { await removeDir(tmp); }
      const shown = craft ? seenLine(project.world.memory!.cast) : "";
      if (shown) extras.push(shown);
    }

    // Writing a film's plan is a long call, priced on the page as one (`FILM_CALL_BOUND`): as much is set aside for it.
    const wholeFilm = planJobTool(payload) === "planner" && payload.mode !== "improve";
    async function completeOnce(prompt: string, ask: Parameters<typeof buildPlanInput>[3] = {}) {
      const input = buildPlanInput(model.schema, prompt, model.versionId, ask);
      // A scene makes up to two calls in a row; each gets its own limit within what is left of the job, so a slow first answer
      // does not leave the repair almost no time.
      const callStart = deps.clock.now();
      const jobLeft = startedAt + job.timeoutMs - callStart - 15_000;
      const callBudget = payload.mode === "scene"
        ? { startedAt: callStart, timeoutMs: Math.max(30_000, Math.min(PLAN_PAID_TIMEOUT_MS, jobLeft)) }
        : { startedAt, timeoutMs: Math.min(job.timeoutMs, PLAN_PAID_TIMEOUT_MS) };
      const paid = await runPaid(
        { jobId: job.id, projectId: payload.projectId, role: "planner", inputs: input },
        {
          ...callBudget,
          now: () => deps.clock.now(),
          sleep: deps.sleep ?? sleep,
          submit: (requestId) =>
            client.submit({ version: model.versionId ?? pick.version ?? pick.id, model: pick.id, input: input as Record<string, unknown>, idempotencyKey: requestId }, signal),
          get: async (id, jobUrls, getSignal) => {
            const elapsed = Math.max(0, deps.clock.now() - startedAt);
            const fraction = Math.min(0.9, elapsed / 120_000);
            const etaSec = fraction >= 0.9 ? null : Math.max(0, Math.round((120_000 - elapsed) / 1000));
            await beat({ progress: { fraction, label: "Planning", etaSec } });
            return client.getPrediction(id, getSignal ?? signal, jobUrls);
          },
          cancel: (id, jobUrls, cancelSignal) => client.cancelPrediction(id, cancelSignal ?? AbortSignal.timeout(15_000), jobUrls),
          streamOutputs: async () => [],
          reserve: async () => {
            const row = await deps.ledger.reserve({
              jobId: job.id,
              projectId: payload.projectId,
              caps: deps.settings.getBudget(),
              provider: pick.provider,
              upToMicroUsd: listedCallCost({ pick, modelRates: model.rates, ...(wholeFilm ? { tokens: FILM_CALL_BOUND.write } : {}) }),
            });
            return { id: row.id };
          },
          settle: async (callId, cost, predictionId) => {
            await deps.ledger.settle(callId, cost, predictionId);
          },
          release: async (callId) => {
            await deps.ledger.release(callId);
          },
          checkpoint: async () => {
            const current = await deps.queue.get(job.id);
            return readPaidCheckpoint(asCheckpoint(current?.checkpoint));
          },
          saveCheckpoint: async (cp: PaidCheckpoint) => {
            const current = await deps.queue.get(job.id);
            const prev = asCheckpoint(current?.checkpoint);
            await beat({ checkpoint: { ...prev, ...cp } });
          },
          log: async (entry) => {
            deps.log.append({
              jobId: job.id,
              projectId: payload.projectId,
              actor: entry.actor === "user" ? "user" : "planner",
              action: entry.action,
              stage: entry.stage ?? null,
              detail: entry.detail ?? {},
            });
          },
        },
        signal,
      );
      await recordCharge(
        deps.usage,
        paidWithEstimate({ userId: job.ownerId, jobId: job.id, role: "planner", pick, result: paid, modelRates: model.rates }),
      );
      const pred = await client.getPrediction(paid.predictionId, signal);
      return { text: predictionText(pred.output), paid };
    }

    if (payload.mode === "scene") {
      // A scene is data. One draft and at most one repair that names what was wrong; the person reviews it before anything is drawn or paid.
      let lastPaid: Awaited<ReturnType<typeof completeOnce>>["paid"] | null = null;
      let lastText = "";
      const saved = await readSavedMoves(deps.dataDir).catch(() => []);
      const draft = await sceneWithRepair({ request: payload.short, saved, reserve: async () => undefined, complete: async (p) => { if (lastPaid) await beat({ checkpoint: {} }); const a = await completeOnce(p); lastPaid = a.paid; lastText = a.text; return a.text; } });
      let spec = draft.ok ? draft.spec : null;
      if (!draft.ok) deps.log.append({ jobId: job.id, projectId: payload.projectId, actor: "planner", action: "scene_unreadable", stage: null, detail: { reasons: draft.reasons, chars: lastText.length, head: lastText.slice(0, 300), tail: lastText.slice(-300) } });
      let revised = false;
      let reviseCost = 0;
      if (spec && payload.revise) {
        // Optional look-and-revise: draw a few small frames and let the vision role correct the scene, at most twice. A failed look keeps the draft.
        await beat({ progress: { fraction: 0.6, label: "Blocking", etaSec: null } });
        const sceneTmp = join(jobTmpDir(deps.dataDir, job.id), "revise");
        try {
          await mkdir(sceneTmp, { recursive: true });
          const out = await reviseScene({
            spec, request: payload.short,
            look: async (prompt, frames, current, round) => {
              const paths: string[] = [];
              await renderFrames(current, { shortSide: 270, frames, signal }, async (index, png) => { const path = join(sceneTmp, `r${round}-${index}.png`); await writeFile(path, png); paths.push(path); });
              const { text, paid } = await describeVision({
                jobId: job.id, ownerId: job.ownerId, projectId: payload.projectId, role: "qaVision", prompt, framePaths: paths, frameLabels: frames.map((f) => `frame at ${Math.round((f / 24) * 10) / 10} s`), referenceUrls: [],
                timeoutMs: Math.min(job.timeoutMs, PLAN_PAID_TIMEOUT_MS), startedAt, queue: deps.queue, settings: deps.settings, secrets: deps.secrets, storage: deps.storage, usage: deps.usage,
                ledger: deps.ledger, log: deps.log, clock: deps.clock, heartbeat: beat, sleep: deps.sleep ?? sleep, progressLabel: "Blocking", checkpointKey: `revise-${round}`, clientFor: deps.clientFor,
              }, signal);
              reviseCost += paid.costMicroUsd ?? 0;
              return text;
            },
          });
          spec = out.spec;
          revised = out.changed;
        } catch (error) {
          if (signal.aborted || (error instanceof RiffError && error.code === "cancelled")) throw CANCELLED();
        } finally {
          await removeDir(sceneTmp);
        }
      }
      // Each cast member's stand-in gets the body their avatar calls for: a wolf is not left on the human figure.
      if (spec) {
        const sceneProject = await deps.repository.getProject(payload.projectId).catch(() => null);
        if (sceneProject) spec = withCastBodies(spec, parseWorld(sceneProject.world).memory?.cast ?? []);
      }
      await beat({ progress: { fraction: 1, label: "Blocking", etaSec: null } });
      // A draft for a saved shot lands on the shot, so leaving Planner or Editor while it runs keeps it. A shot that already has a
      // layout, or was switched off Model drafts it meanwhile, is left alone.
      if (spec && payload.sceneShotId) {
        const shot = await deps.repository.getShot(payload.sceneShotId).catch(() => null);
        // The same people keep their stand-ins, and a continue shot starts where the shot before ended.
        if (shot && shot.projectId === payload.projectId) spec = await withContinuity(deps.repository, shot, spec);
        const shotSpec = (shot?.spec ?? {}) as Record<string, unknown>;
        if (shot && shot.projectId === payload.projectId && shotSpec.blocking === "model" && !shotSpec.scene) {
          await deps.repository.updateShot(shot.id, { specPart: { scene: spec }, ...(spec.durationSec !== shot.durationSec ? { durationSec: spec.durationSec } : {}) });
        }
      }
      const paid = lastPaid as Awaited<ReturnType<typeof completeOnce>>["paid"] | null;
      const done: SceneJobResult = { scene: { spec, line: spec ? null : "Riff could not read a scene from that. Try again, or turn blocking off.", ...(payload.revise ? { revised } : {}) }, costMicroUsd: (paid?.costMicroUsd ?? 0) + reviseCost, costSource: paid?.costSource ?? "not_reported", providerJobId: paid?.predictionId ?? "" };
      return done as unknown as PlanJobResult;
    }

    if (payload.mode === "tailor" && payload.tailor) {
      // One text call, and one more only when the first answer cannot be used. Nothing is applied here: the person accepts it.
      const opts = payload.tailor;
      const system = tailorSystem(opts);
      const ask = (extra: string) => `${system}${extra}\nDirection: ${payload.short}`;
      let attempt = await completeOnce(ask(""));
      let read = parseTailor(attempt.text, payload.short, opts);
      let cost = attempt.paid.costMicroUsd;
      if (read.error) {
        await beat({ checkpoint: {} });
        const why = read.error === "long" ? `\nThe previous answer was too long: it must be ${opts.maxChars} characters or fewer. Take out more of what the app already says.` : read.error === "unreadable" ? "\nPrevious output was unreadable. Return JSON only." : "\nThe previous answer dropped or invented a name or a quoted line. Keep every name and quoted line exactly.";
        attempt = await completeOnce(ask(why));
        read = parseTailor(attempt.text, payload.short, opts);
        cost += attempt.paid.costMicroUsd;
      }
      await beat({ progress: { fraction: 1, label: "Tailoring", etaSec: null } });
      const done: TailorJobResult = { tailor: { prompt: read.changed ? read.prompt : payload.short, changed: read.changed, line: read.error ? TAILOR_FAILED_LINE : null }, costMicroUsd: cost, costSource: attempt.paid.costSource, providerJobId: attempt.paid.predictionId };
      return done as unknown as PlanJobResult;
    }

    if (payload.mode === "improve") {
      // One text call on the profile's rules, plus the same single repair the planner gets. Nothing is applied here: the person accepts the result.
      const opts = payload.improve ?? { modelId: null, imageToVideo: false, castNames: [] };
      // A Planner shot keeps its labelled lines (how it ends, its setting, its cast line) exactly as written: only its description is rewritten.
      const saved = opts.shot ? await deps.repository.getShot(opts.shot.id) : null;
      const shot = saved?.projectId === project.id ? { ...saved, prompt: payload.short } : null;
      const split = opts.planner ? improvableWords(payload.short, shot?.spec?.sound?.dialogue) : { words: payload.short, rejoin: (text: string) => text };
      const kept = payload.short.length - split.words.length;
      const room = typeof opts.maxChars === "number" ? Math.max(120, opts.maxChars - kept - 1) : null;
      // A shot cut between angles is written as the kind of film it was planned as.
      const runCraft = shotCraftOn(shot?.spec, { stylePackId, modelId: opts.modelId });
      const system = opts.shot
        ? improveShotSystem({ ...opts.shot, context: opts.context, modelId: opts.modelId, maxChars: room, craft: runCraft })
        : improveSystem(resolveProfile(opts.modelId), { ...opts, maxChars: room });
      // A shot's new words go through the checks every planned shot goes through, beside the parts of the shot they are sent with.
      const filmCast = (project.world.memory?.cast ?? []).filter((item) => item.kind !== "product");
      const inShot = (shot?.spec?.subjects ?? []).filter((row) => filmCast.some((item) => item.id === row.castId)).map((row) => row.label);
      const readAnswer = (text: string): { answer: ReturnType<typeof parseImprove>; again: string } => {
        const answer = parseImprove(text, split.words, opts.castNames, room);
        if (answer.error === "unreadable") return { answer, again: "Previous output was unreadable. Return JSON only." };
        if (!shot || !answer.changed) return { answer, again: "" };
        const held = heldToShot(shot, split.words, answer.prompt, inShot, {
          brief: project.world.script ? "" : project.world.logline ?? "", format: plannedFormat(project.world.format, shot.spec), genre: project.world.genre, stylePackId, who: known, craft: runCraft,
          people: filmCast.map((item) => ({ name: item.name, look: item.description })), scene: project.world.scene, hasScene: true,
        });
        if (held.faults.length) return { answer: { prompt: split.words, changed: false, error: "unfit" }, again: `YOUR LAST ANSWER COULD NOT BE USED:\n${held.faults.map((fault) => `- ${fault}`).join("\n")}\nWrite the words again without that. Return JSON only.` };
        return { answer: { prompt: held.words, changed: held.words !== split.words }, again: "" };
      };
      let attempt = await completeOnce(improveRequest(system, split.words));
      let cost = attempt.paid.costMicroUsd;
      const first = readAnswer(attempt.text);
      let read = first.answer;
      if (first.again) {
        await beat({ checkpoint: {} });
        attempt = await completeOnce(improveRequest(system, split.words, first.again));
        cost += attempt.paid.costMicroUsd;
        read = readAnswer(attempt.text).answer;
      }
      await beat({ progress: { fraction: 1, label: "Improving", etaSec: null } });
      const done: ImproveJobResult = { improve: { prompt: read.changed ? split.rejoin(read.prompt) : payload.short, changed: read.changed, line: read.error ? IMPROVE_FAILED_LINE : null }, costMicroUsd: cost, costSource: attempt.paid.costSource, providerJobId: attempt.paid.predictionId };
      return done as unknown as PlanJobResult;
    }

    // Planning in passes (Settings, Quality): an idea goes treatment, beats, shots, then a review; a script or long text keeps
    // its words and gets the review only. Each pass's answer is saved on the job, so a restart never pays for it again. When the
    // call cap leaves too few calls for every pass, the plan is made in one call as before and the result says so.
    const isIdea = !scenes && !blocks && !payload.baseShots?.length;
    const qa = deps.settings.getQa();
    const callsLeft = deps.settings.getBudget().perJobCalls - await deps.ledger.openCount({ jobId: job.id, kind: "call" });
    // Steps (Settings, Quality) are every pass. Without them a plan still gets its review: the shots, then the review, with
    // one call kept back so an unreadable answer can be asked for again.
    const stepPasses: readonly PlanPass[] = payload.baseShots?.length ? [] : isIdea ? IDEA_PASSES : SCRIPT_PASSES;
    const stepsOn = qa.planInPasses && stepPasses.length > 0;
    const reviewOn = qa.planReview && !payload.baseShots?.length;
    const REVIEW_CALLS = 3;
    const useSteps = stepsOn && callsLeft >= stepPasses.length;
    const usePasses = useSteps || (!stepsOn && reviewOn && callsLeft >= REVIEW_CALLS);
    let passNote = stepsOn && !useSteps
      ? `Planned in one step: the call cap leaves ${Math.max(0, callsLeft)} calls and planning in steps needs ${stepPasses.length}.`
      : reviewOn && !usePasses ? `Planned in one step, without the review: the call cap leaves ${Math.max(0, callsLeft)} calls and the review needs ${REVIEW_CALLS}.` : "";
    const ran: PlanPass[] = [];
    let spent = 0;
    /** The job's checkpoint without the paid call in flight: other saved answers (scenes looked at, passes made) stay. */
    const withoutCall = async (): Promise<Record<string, unknown>> => {
      const { predictionId: _p, callId: _c, urls: _u, requestId: _r, charged: _ch, pass: _pass, ...rest } = asCheckpoint((await deps.queue.get(job.id))?.checkpoint) as Record<string, unknown>;
      return rest;
    };
    /** A fresh paid checkpoint for the next call. */
    const clearPaid = async () => { await beat({ checkpoint: await withoutCall() }); };
    /** The most shots the answer may hold, so there is room to write them all: a clip for every part of a text, or as many as fit the time. */
    const seconds = film?.seconds[1] ?? trackSec;
    const mostShots = scenes ? scenes.reduce((n, scene) => n + (scene.single ? 1 : scriptParts(scene.text).length), 0)
      : blocks ? blocks.reduce((n, block) => n + scriptParts(block).length, 0)
      : film?.counted ? film.shots[1] : seconds ? Math.ceil(seconds / Math.max(1, limits ? fitDurationToModel(1, limits) : 2)) : 0;
    /** Writing the film is worked out; reading it over, or shortening its lines, is a check. */
    const thinking = (name: PlanPass) => ({ effort: name === "review" || name === "lines" ? "check" as const : "plan" as const, shots: mostShots });
    async function pass(name: PlanPass, prompt: string): Promise<{ text: string; paid: Awaited<ReturnType<typeof completeOnce>>["paid"] | null }> {
      const current = asCheckpoint((await deps.queue.get(job.id))?.checkpoint) as { passes?: Record<string, string>; pass?: string };
      const saved = current.passes?.[name];
      ran.push(name);
      if (typeof saved === "string") return { text: saved, paid: null };
      // A pass already in flight keeps its paid checkpoint; a new pass starts a fresh one.
      if (current.pass !== name) await beat({ checkpoint: { ...(await withoutCall()), pass: name } });
      const answer = await completeOnce(prompt, thinking(name));
      spent += answer.paid.costMicroUsd;
      const after = await withoutCall();
      await beat({ checkpoint: { ...after, passes: { ...((after.passes as Record<string, string> | undefined) ?? {}), [name]: answer.text } } });
      return answer;
    }
    const style = { format, genre, ...(toUs ? { toUs } : {}), tone: briefTone(payload.short), stylePackId, ...(payload.storyHelp ? { tell: true } : {}), ...(ownVoices ? { ownVoices } : {}) };
    let storyWorld: import("@riff/core").TreatmentWorld | null = null;
    if (useSteps && isIdea) {
      // The steps before the shots know the film they are for: its kind, its style, its length and what it already has.
      const runs = craft && craft.angles > 1 ? craft : null;
      const about = { facts: filmFacts(style, planLimits), has: extras, drawn: !styleProfile(stylePackId).lensLooks, runs };
      const treatment = parseTreatment((await pass("treatment", treatmentPrompt(payload.short, about))).text);
      storyWorld = treatment?.world ?? null;
      const beats = treatment ? parseBeats((await pass("beats", beatsPrompt(payload.short, treatment, about, momentsIn(style, planLimits)))).text) : null;
      if (treatment && beats) context.push(shotsContext(treatment, beats, runs));
      else passNote = "The story steps could not be read, so the shots were planned from the brief alone.";
    }
    // An idea is read with the same room the planner was told, so a longer model keeps longer motion, blocking, beats and sound.
    // A script keeps its own words whole: the fields added to its scenes get the room the model leaves after the longest scene.
    // Long text with no markers keeps the smallest field sizes.
    const shotRoom = scenes || blocks ? null : shotPromptRoom(limits?.promptMax, limits?.modelId);
    const sized = scenes ? scriptFieldRoom(shotPromptRoom(limits?.promptMax, limits?.modelId), Math.max(0, ...scenes.map((scene) => scene.text.length))) : planFieldRoom(shotRoom);
    const fieldSizes = craft ? runFieldRoom(sized, shotPromptRoom(limits?.promptMax, limits?.modelId), craft.angles) : sized;
    const ask = { ...style, limits: planLimits, sizes: fieldSizes, pace, ...(read.kind === "script" ? { note: read.note } : {}) };
    const shotsPrompt = (repair: boolean) => scenes ? scriptPlanPrompt(scenes, extras, cameras, repair, ask) : blocks ? textPlanPrompt(blocks, extras, cameras, repair, ask) : (repair ? repairPlanPrompt : firstPlanPrompt)(payload.short, cameras, planLimits, style, [...extras, ...context]);
    const firstPrompt = shotsPrompt(false);
    const firstAnswer = usePasses && isIdea ? await pass("shots", firstPrompt) : await completeOnce(firstPrompt, thinking("shots"));
    const first = { text: firstAnswer.text, paid: firstAnswer.paid ?? null };
    if (first.paid && !(usePasses && isIdea)) spent += first.paid.costMicroUsd;
    // An answer in single views has the whole room for each action, whatever it was asked for.
    const readPlan = (text: string) => { const inRuns = parsePlan(text, cameras, fieldSizes); return craft && !("error" in inRuns) && !inRuns.shots.some((shot) => shot.angles?.length) ? parsePlan(text, cameras, sized) : inRuns; };
    let reply = readPlan(first.text);
    let lastPaid = first.paid;
    let lastText = first.text;
    if ("error" in reply) {
      await clearPaid();
      const second = await completeOnce(shotsPrompt(true), thinking("shots"));
      reply = readPlan(second.text);
      spent += second.paid.costMicroUsd;
      lastPaid = second.paid;
      lastText = second.text;
    }
    // A script already holds every shot's text, so an unreadable reply only leaves the inferred fields blank.
    if ("error" in reply && !scenes && !blocks) {
      throw new RiffError("provider_rejected", "The plan could not be read.", "Plan again.");
    }
    const carry = craft !== null && carriesOver(craft);
    const lineTiming = { pace, beatSec, held: untimedScript, angles: inAngles, carry };
    const fromScript = scenes ? mergeScriptPlan(scenes, "error" in reply ? [] : reply.shots, limits, lineTiming) : null;
    const fromText = blocks ? mergeTextPlan(blocks, "error" in reply ? [] : reply.shots) : null;
    // A script or long text keeps its words, but like an idea a continue join the camera cannot carry is made a hard cut,
    // and long text is made at lengths the video model takes (a script's written lengths are fitted with a note).
    let parsed = fromScript
      ? { shots: lintCuts(fromScript.shots, carry), story: "" }
      : fromText
      ? { shots: lintCuts(limits ? fromText.shots.map((shot) => ({ ...shot, durationSec: fitDurationToModel(shot.durationSec, limits) })) : fromText.shots, carry), story: "" }
      : (() => {
          const idea = reply as Exclude<typeof reply, { error: "unreadable" }>;
          // A shot is planned at a length the model can make, so the list shows what will be rendered and nothing needs trimming.
          const room = planFieldRoom(shotRoom).words ?? Number.MAX_SAFE_INTEGER;
          const fitted = (limits ? idea.shots.map((shot) => ({ ...shot, durationSec: fitDurationToModel(shot.durationSec, limits) })) : idea.shots).map((shot) => ({ ...shot, prompt: fitPromptLength(shot.prompt, room) }));
          // A continue join the camera cannot carry is made a hard cut here, so no shot starts from a frame it does not match.
          return { ...idea, shots: lintCuts(fitted.map((shot) => runTimed(shot, inAngles)), carry) };
        })();
    // A kind that is one view to a clip stays one, however many the planner wrote for it.
    if (craft?.oneView) parsed = { ...parsed, shots: parsed.shots.map(inOneView) };
    // Every person by their one name before anything reads the plan: the checks, the review, the voices and the pictures. The
    // plan's own people count too, so a script's "JUNO:" is the character Juno and has her voice.
    const everyone = peopleOf([...knownRows, ...("error" in reply ? [] : reply.characters ?? []).map((row) => ({ name: row.name }))]);
    parsed = { ...parsed, shots: namedOnce(parsed.shots, everyone, { keepWords: !isIdea }) };
    // A plan with more shots than its film can hold, at the shortest clip the model makes, is cut to what it can before anything
    // is checked or priced: the opening and the ending stay, and what the story needs least goes first.
    const shortest = limits ? fitDurationToModel(1, limits) : 2;
    const cutTo = (toTime: boolean) => {
      if (!held || !isIdea || "error" in parsed) return;
      const fitted = fitToLength(parsed.shots, held, { shortest, toTime });
      if (!fitted.cut) return;
      deps.log.append({ jobId: job.id, projectId: payload.projectId, actor: "planner", action: "length_cut", detail: { planned: parsed.shots.length, kept: fitted.shots.length, held } });
      parsed = { ...parsed, shots: lintCuts(fitted.shots, carry) };
    };
    cutTo(false);
    // A plan is held to the rules of what it came back as. One made of single views, whatever it was asked for, is checked, read
    // over and corrected as those always were; a fast kind is a run of movement either way.
    const shotAs = craft?.fast || parsed.shots.some((shot) => shot.angles?.length) ? craft : null;
    /** People the planner listed who are already known under another name are not new people. */
    const newPeople = (rows: readonly PlannedCharacter[]) => rows.filter((row) => !known.resolve(row.name));
    // The review: free checks against Riff's own editing and direction rules, then one model review that returns edits by
    // shot number. The free fixes run after it, so a plan is corrected whether or not the review ran or did its job.
    let review: { lints: number; edits: number } | undefined;
    let directed: Record<string, number> | undefined;
    /** People the shots use but the plan never listed, each with a look: the review's when it wrote one, else the free one. */
    let foundPeople: PlannedCharacter[] = [];
    if (!payload.baseShots?.length && parsed.shots.length) {
      const fields = fieldSizes;
      const places = "error" in reply ? [] : reply.places ?? [];
      let direction = {
        brief: isIdea ? payload.short : "", format, genre, stylePackId, keepWords: !isIdea, keepLengths: Boolean(trackSec || track), limits, pace, craft: shotAs,
        hasScene: Boolean(project.world.scene) || sceneSet.length > 0 || places.length >= 2 || Boolean("scene" in parsed && parsed.scene) || !isIdea,
        // Where everyone stands: the planner's layout, and the shared scene whose props line carries the fixed layout.
        layout: "error" in reply ? undefined : reply.layout,
        scene: ("scene" in parsed && parsed.scene ? parsed.scene : project.world.scene) ?? null,
        // Everyone already known: the plan's characters, the project's cast and the pictures attached to this plan.
        people: [...newPeople("error" in reply ? [] : reply.characters ?? []), ...(project.world.memory?.cast ?? []).map((item) => ({ name: item.name, look: item.description })), ...cast.flatMap((entry) => entry.names.map((name) => ({ name })))],
        who: everyone,
      };
      let reviewPeople: PlannedCharacter[] = [];
      if (usePasses) {
        const tooLong = film ? lengthProblem(parsed.shots, film) : null;
        const about = isIdea ? briefSubject(payload.short) : null;
        const unseen = about ? subjectProblem(parsed.shots.map((shot) => shot.prompt), about) : null;
        const lints = [...(tooLong ? [{ shot: 0, problem: tooLong }] : []), ...(unseen ? [{ shot: 0, problem: unseen }] : []), ...planLints(parsed.shots), ...directionLints(parsed.shots, direction)];
        try {
          const reviewed = await pass("review", reviewPrompt(parsed.shots, lints, { words: fields.words, motion: fields.motion, blocking: fields.blocking }, { rules: filmRules(style, isIdea, shotAs), craft: shotAs, keepWords: !isIdea, needScene: !direction.hasScene, ...(isIdea ? { brief: payload.short } : {}), newPeople: directShots(parsed.shots, direction).characters.map((row) => row.name), layout: [...spatialPlans(parsed.shots, { names: direction.people.map((row) => row.name), layout: direction.layout, scene: direction.scene }).values()].map(spatialLine).filter(Boolean).join(". ") }));
          if (reviewed.paid) lastPaid = reviewed.paid;
          const edits = parseReview(reviewed.text, parsed.shots.length) ?? [];
          const written = direction.hasScene ? null : parseReviewScene(reviewed.text);
          reviewPeople = newPeople(parseReviewCharacters(reviewed.text));
          // A layout the review wrote replaces the planner's; a scene it wrote is the place the layout is read from.
          const placed = parseReviewLayout(reviewed.text);
          direction = { ...direction, ...(placed.length ? { layout: placed } : {}), ...(written ? { scene: written } : {}) };
          // The review may write any name the planner could: it is named once again.
          parsed = { ...parsed, ...(written ? { scene: written } : {}), shots: namedOnce(applyPlanEdits(parsed.shots, edits, { words: fields.words, motion: fields.motion, blocking: fields.blocking, beat: fields.beat, delivery: fields.delivery, keepWords: !isIdea, fit: fitPromptLength, fitLength: (seconds) => (limits ? fitDurationToModel(seconds, limits) : seconds), brief: payload.short }), everyone, { keepWords: !isIdea }) };
          review = { lints: lints.length, edits: edits.length };
        } catch (error) {
          if (signal.aborted || (error instanceof RiffError && error.code === "cancelled")) throw CANCELLED();
          // A review that fails is not a failed plan: the free fixes below still run.
          passNote = "The review could not be run, so the plan was checked without it.";
        }
      }
      const fixed = directShots(parsed.shots, direction);
      foundPeople = fixed.characters.map((row) => reviewPeople.find((r) => r.name.toLowerCase() === row.name.toLowerCase()) ?? row);
      if (fixed.fixes.length) directed = fixed.fixes.reduce<Record<string, number>>((sum, row) => ({ ...sum, [row.kind]: (sum[row.kind] ?? 0) + 1 }), {});
      // A short set in one place keeps its place: the planner's, else the review's, else the establishing shot's. The last is
      // used only when every shot names the same place, so a story that moves is never given its first shot's place throughout.
      const named = fixed.shots.map((shot) => (shot.location ?? shot.place ?? "").trim().toLowerCase());
      const onePlace = named.every(Boolean) && new Set(named).size === 1;
      const scene = "scene" in parsed && parsed.scene ? parsed.scene : !direction.hasScene && onePlace ? sceneFromShots(fixed.shots) : null;
      parsed = { ...parsed, ...(scene ? { scene } : {}), shots: lintCuts(fixed.shots, carry) };
    }

    // The film's time holds like its shot count: each shot comes down to what its lines need; a film still over
    // its time asks the planner once to shorten its own lines to a word budget, then comes down again. A pasted script
    // and a stated length the plan already meets are left alone; lines the person wrote are never shortened.
    if (held && (isIdea || untimedScript) && !("error" in parsed)) {
      const need = (shot: PlannedShot) => shot.angles?.length ? Math.max(limits?.min ?? 2, anglesNeed(shot.angles, inAngles)) : Math.max(limits?.min ?? 2, speechSeconds(shot.dialogue ?? [], pace), beatSeconds(shot.beats, beatSec), untimedScript ? scriptLineSeconds(shot, lineTiming) : 0);
      const fit = (seconds: number) => (limits ? fitDurationToModel(seconds, limits) : seconds);
      let timed = fitSeconds(parsed.shots, held, { need, fit });
      const linesLeft = deps.settings.getBudget().perJobCalls - await deps.ledger.openCount({ jobId: job.id, kind: "call" });
      if (film && isIdea && timed.over > 0 && linesLeft >= 1 && timed.shots.some((shot) => shot.dialogue?.length)) {
        try {
          const budget = lineBudget(timed.shots, film, { pace: pace ?? (shotAs && !shotAs.fast ? inAngles.pace : null) ?? SPEECH_PACE_FALLBACK, silentNeed: () => fit(limits?.min ?? 2) });
          const asked = await pass("lines", shorterLinesPrompt(timed.shots, budget, film));
          if (asked.paid) lastPaid = asked.paid;
          const shorter = withShorterLines(timed.shots, asked.text);
          if (shorter.changed) timed = fitSeconds(shorter.shots, film, { need, fit });
          deps.log.append({ jobId: job.id, projectId: payload.projectId, actor: "planner", action: "lines_shortened", detail: { changed: shorter.changed, overAfter: timed.over } });
        } catch (error) {
          if (signal.aborted || (error instanceof RiffError && error.code === "cancelled")) throw CANCELLED();
        }
      }
      parsed = { ...parsed, shots: timed.shots };
      // Still over with every shot and line as short as it gets: the shots the story needs least go.
      if (timed.over > 0) { cutTo(true); timed = fitSeconds(parsed.shots, held, { need, fit }); }
      if (timed.over > 0) passNote = [passNote, lengthProblem(timed.shots, held)].filter(Boolean).join(" ");
    }

    const madeLength = (seconds: number) => (variantLimits ? fitDurationToModel(seconds, variantLimits) : seconds);
    // A new opening is a shot of its own, with its own actions and lines; every other shot is the plan's, lines and all.
    const newOpening = payload.variant?.setting === "hook" ? parsed.shots[0] : undefined;
    const alternative = payload.baseShots?.length ? payload.baseShots.flatMap((base, index): Array<{ shot: PlannedShot; base?: typeof base }> => (index === 0 && newOpening
      ? splitLongLines([{ ...newOpening, durationSec: madeLength(newOpening.durationSec), cut: base.cut, references: base.references }], longestShot(variantLimits), pace, inAngles).map((shot) => ({ shot }))
      : [{ base, shot: {
        prompt: base.prompt, durationSec: payload.variant?.setting === "length" ? madeLength(Math.max(1, Number(payload.variant.value) || base.durationSec)) : base.durationSec,
        cameraPreset: base.cameraPresetId, mood: base.mood, lighting: base.lighting, cut: base.cut, references: base.references,
        ...(base.framing ? { framing: base.framing } : {}), ...(base.spec?.sound?.dialogue?.length ? { dialogue: base.spec.sound.dialogue } : {}),
      } }])) : null;
    // A line longer than the longest clip is shared by two shots, whoever wrote it. The parts of a script's or a text's shot
    // keep the scene it came from, and its note stays on the first. A re-plan of chosen shots keeps their number.
    const written = fromScript ?? fromText;
    const shared = written ? parsed.shots.flatMap((shot, at) => {
      const rows = again && !byScene ? [shot] : splitLongLines([shot], longestShot(limits), pace ?? CLIP_VOICE_PACE, inAngles);
      return rows.map((part, n) => ({ at, first: n === 0, shot: rows.length > 1 ? { ...part, durationSec: spokenLength({ ...part, durationSec: limits?.min ?? 2 }, limits, { written: true, timed: true, ...lineTiming }) } : part }));
    }) : [];
    const plannedShots: PlannedShot[] = alternative ? alternative.map((row) => row.shot) : written ? shared.map((row) => row.shot) : splitLongLines(parsed.shots, longestShot(limits), pace, inAngles);
    // A short that moves between places gives each shot its own setting instead of one place for all.
    const planPlaces = payload.baseShots?.length || "error" in reply ? [] : reply.places ?? [];
    // A music video cuts on the beat of its track: each shot is made at a length the model takes and trimmed to a beat, and so is
    // every cut inside it, where the model counts in less than whole seconds.
    const cuts = track && track.beats.length ? beatRuns(plannedShots, track.beats, (seconds) => (limits ? fitDurationToModel(seconds, limits) : seconds)) : null;
    if (!payload.replace && !payload.replanIndices?.length && (await allShots(deps.repository, payload.projectId)).length > 0) {
      throw new RiffError("conflict", "The shot list changed while planning.", "Plan again if you still want a new list.");
    }

    // Variants keep each base shot's own cast, limited to items this owner still has; a shot without one gets the project cast.
    const baseOwned = payload.baseShots?.length ? await ownedAttachments(deps.repository, job.ownerId, [...payload.baseShots.flatMap((shot) => shot.references), ...payload.references]) : [];
    const valid = {
      avatars: new Set(baseOwned.filter((row) => row.use.source.type === "avatar").map((row) => row.use.source.id)),
      references: new Set(baseOwned.filter((row) => row.use.source.type === "reference").map((row) => row.use.source.id)),
      assets: new Set(baseOwned.filter((row) => row.use.source.type === "asset").map((row) => row.use.source.id)),
    };

    // The answer is stored before the project is touched. Storage may be on another computer: when it could not be reached, the
    // old shots were already gone and the new ones stood with no cast, no story and no script behind them.
    const art = await deps.artifacts.put(new TextEncoder().encode(lastText), {
      kind: "plan",
      contentType: "application/json",
      inputs: { short: payload.short, storyHelp: payload.storyHelp, format: payload.format },
      jobId: job.id,
      projectId: payload.projectId,
      quality: null,
    });

    // The film as it is now, not as it was when planning began: what the person changed meanwhile stays.
    const current = await deps.repository.getProject(payload.projectId);
    if (!current || current.ownerId !== job.ownerId) throw new RiffError("not_found", "The project was not found.", "Reload the page.");
    const latest: Project = {
      ...asPlanned(current),
      ...(current.title !== loaded.title ? { title: current.title } : {}),
      ...(current.aspectRatio !== loaded.aspectRatio ? { aspectRatio: current.aspectRatio, aspectSource: current.aspectSource } : {}),
    };
    // Planned again, a film keeps the shots that have a clip, and the new ones go after them. Another idea takes the place of them all.
    const existing = await allShots(deps.repository, payload.projectId);
    const leaving = !payload.replace || payload.replanIndices?.length ? [] : existing.filter((shot) => payload.newIdea || !shot.latestGenerationId);
    const kept = payload.replace ? existing.length - leaving.length : 0;
    // The people the plan invented join the project cast before shots are written, so each shot can name them by id.
    const baseMemory = latest.world.memory ?? parseMemoryOf(latest.world);
    const drafted: PlannedCharacter[] | undefined = payload.baseShots?.length || "error" in reply ? undefined : newPeople([...(reply.characters ?? []), ...foundPeople]);
    // Everyone the plan wrote says whether they read as a woman, a man or neither, and each shot that shows one person
    // alone uses the pronouns their look calls for. People the person added keep their own words and only set the pronouns.
    const fixedPeople = baseMemory.cast.filter((item) => item.kind !== "product" && item.by !== "plan").map((item) => ({ name: item.name, look: item.description, fixed: true as const }));
    const plannedBefore = baseMemory.cast.filter((item) => item.kind !== "product" && item.by === "plan").map((item) => ({ name: item.name, look: item.description }));
    const peopleSettled = isIdea ? settlePeople([...(drafted ?? []).map((row) => ({ ...row })), ...plannedBefore, ...fixedPeople], plannedShots) : null;
    if (peopleSettled && (peopleSettled.stated.length || peopleSettled.agreed.length)) {
      deps.log.append({ jobId: job.id, projectId: payload.projectId, actor: "planner", action: "people_settled", detail: { stated: peopleSettled.stated, agreed: peopleSettled.agreed } });
      peopleSettled.shots.forEach((shot, i) => { plannedShots[i] = shot; });
    }
    // A shot that has someone swimming, washing, in bed, training or at a formal occasion names that person's outfit for it; and
    // a film about a thing shows it in more than half its shots, not only in what is said.
    const subject = isIdea ? briefSubject(payload.short) : null;
    if (isIdea) {
      const names = (peopleSettled?.people ?? []).map((row) => row.name);
      const inWords = (prompt: string) => names.filter((name) => new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(readForName(prompt, name, names)));
      // Swimwear and sleepwear are for people: a robot or a creature keeps its own look.
      const beings = new Set((peopleSettled?.people ?? []).filter((row) => notAPerson({ kind: "person", name: row.name, description: row.look })).map((row) => row.name));
      const wears = new Map((peopleSettled?.people ?? []).map((row) => [row.name, [row.look, baseMemory.cast.find((item) => samePerson(item.name, row.name))?.wardrobe].filter(Boolean).join(", ")]));
      const dressed: number[] = [];
      plannedShots.forEach((shot, i) => { const next = withOwnOutfit(shot.prompt, inWords(shot.prompt).filter((name) => !beings.has(name)).map((name) => ({ name, wears: wears.get(name) }))); if (next !== shot.prompt) { plannedShots[i] = { ...shot, prompt: next }; dressed.push(i + 1); } });
      const seen = withSubjectSeen(plannedShots, subject, (shot) => inWords(shot.prompt)[0] ?? null);
      seen.shots.forEach((shot, i) => { plannedShots[i] = shot; });
      if (dressed.length || seen.added.length) deps.log.append({ jobId: job.id, projectId: payload.projectId, actor: "planner", action: "shots_settled", detail: { ownOutfit: dressed, subject, subjectAdded: seen.added } });
    }
    const lookOf = (name: string) => peopleSettled?.people.find((row) => samePerson(row.name, name))?.look;
    const planned: PlannedCharacter[] | undefined = drafted?.map((row) => ({ ...row, look: lookOf(row.name) ?? row.look }));
    // Someone an earlier plan wrote into the cast without it is repaired too.
    const repairedCast = peopleSettled ? baseMemory.cast.map((item) => (item.by === "plan" && item.kind !== "product" && lookOf(item.name) && lookOf(item.name) !== item.description ? { ...item, description: lookOf(item.name)! } : item)) : baseMemory.cast;
    const repairedMemory = repairedCast.some((item, i) => item !== baseMemory.cast[i]) ? { ...baseMemory, cast: repairedCast, revision: baseMemory.revision + 1 } : baseMemory;
    const withPeople = planned?.length ? withPlannedCharacters(repairedMemory, planned, () => `cast_${newId("reference", deps.clock)}`) : repairedMemory;
    // The look and the world the treatment wrote, only where the project has nothing written yet.
    // A film's named things keep one look, whoever wrote it: without it each picture invented its own fortress, airship and
    // guard machine, and a red sail named in one shot was grey in the next.
    // A thing a cast member already wears, carries or is built with (a shoulder cannon, a blade) is theirs: its look is
    // their picture and their own words, and a second look line for it contradicted both (the cannon moved shoulders).
    const owned = (name: string) => withPeople.cast.some((item) => item.name.trim().toLowerCase() === name.trim().toLowerCase() || `${item.description} ${item.wardrobe ?? ""}`.toLowerCase().includes(name.trim().toLowerCase()));
    const namedThings = !("error" in reply) ? (reply.things ?? []).filter((thing) => !known.resolve(thing.name) && !owned(thing.name)) : [];
    const worldMemory = storyWorld ? withTreatmentWorld(withPeople, storyWorld, { lookAsked }) : namedThings.length ? withTreatmentWorld(withPeople, { places: [], wardrobe: [], props: namedThings }) : withPeople;
    // The film's subject is kept like a prop: one look, the same wherever a shot names it.
    const hasSubject = subject ? (worldMemory.props ?? []).some((prop) => showsSubject(prop.name, subject) || showsSubject(subject, prop.name)) : true;
    const memory = subject && !hasSubject ? { ...worldMemory, props: [...(worldMemory.props ?? []), { name: subject, look: `one ${subject}, the same one in every shot it appears in`, by: "plan" as const }], revision: worldMemory.revision + 1 } : worldMemory;
    const now = iso(deps.clock.now());
    const ready: Shot[] = [];
    const notes: Record<string, string> = {};
    // Which scene or paragraph of the person's text each shot came from, so the script stays beside its own shots.
    const madeFrom: Record<string, number> = {};
    let lastScene: number | null = null;
    // Each shot is set in its scene's place, named or not: the plan's own places, else the project's.
    const knownPlaces = [...planPlaces.map((row) => ({ name: row.name, setting: row.setting, lighting: row.lighting })), ...(memory.places ?? []).filter((row) => !planPlaces.some((own) => own.name.toLowerCase() === row.name.toLowerCase())).map((row) => ({ name: row.name, setting: "", lighting: "" }))];
    const placed = isIdea ? shotPlaces(plannedShots, knownPlaces) : plannedShots.map(() => null);
    // A kind that starts from a picture (Photo to life) moves the person's own photo: the first new shots that take a picture
    // start from the pictures brought for it, as a person picking a start picture does, so no picture is made for them. The
    // kind's own setting says whether and how many; a kind that does not start from a picture ignores any sent.
    const startKind = planTemplate(payload.format);
    const startAssets: string[] = [];
    if (startKind && !payload.baseShots?.length && !payload.replanIndices?.length) {
      for (const use of startPictures(startKind.media, payload.starts ?? [])) {
        const asset = await pictureAsset(deps.repository, job.ownerId, use.source);
        if (asset) startAssets.push(asset.id);
      }
    }
    // The shots each scene planned again has, which its new ones take the place of in order.
    const standing = new Map([...(again ?? [])].map((scene) => [scene, existing.filter((shot) => sceneAt.get(shot.id) === scene)]));
    // Where a kind may carry on from shot to shot, only so many in a row do. An alternative keeps its plan's joins.
    const placePictures = staysInOnePlace(format) ? undefined : picturedPlaces(plannedShots, sceneSet, planPlaces);
    const rested = craft && carriesOver(craft) && !payload.baseShots?.length ? restedCuts(plannedShots) : plannedShots;
    /** Whether a shot shows people its cast does not list, or more than one of somebody in it. Whoever is only spoken of is in neither. */
    const besides = (shot: PlannedShot, lines: ReadonlyArray<{ line: string }>, castIds: readonly string[]) => {
      const shown = [shot.prompt, shot.openState ?? "", ...(shot.angles ?? []).map((angle) => angle.action)].map((text) => withoutSpokenLines(text, lines)).join("\n");
      const here = memory.cast.filter((item) => item.kind !== "product" && castIds.includes(item.id)).map(knownAs);
      return bringsOthers(shown, here) || showsCopies(shown, memory.cast.filter((item) => item.kind !== "product").map(knownAs));
    };
    for (const [i, planned] of plannedShots.entries()) {
      const own = payload.baseShots?.length ? keepValidLinks(planned.references, valid) : [];
      // Each shot is set in one scene picture, or none, and may show a place in it or leave the landmark out.
      const at = sceneForShot(withoutSpokenLines(planned.prompt, planned.dialogue), planned, sceneSet, lastScene, placePictures);
      const place = at.index === null && planned.location ? planPlaces.find((row) => row.name.toLowerCase() === planned.location!.toLowerCase()) : undefined;
      if (at.index !== null) lastScene = at.index;
      const castUses = payload.baseShots?.length ? (own.length ? own : keepValidLinks(payload.references, valid)) : inFrameUses(planned, castForShot(planned.prompt, planned, cast), cast);
      const uses = at.index === null ? castUses : mergeReferences(castUses, [sceneSet[at.index]!.use]);
      // A shot trimmed to a beat ends earlier than its last frame, so a continue from it would start from a frame the cut never shows.
      const from = shared[i];
      const sourceOf = (row: (typeof shared)[number] | undefined) => (written && row ? written.sceneOf[row.at] : undefined), source = sourceOf(from);
      const scene = byScene ? source : i;
      // Where only some scenes are planned again, the shot before one of theirs may be an older one, which ends some other way.
      const afterOlder = Boolean(again && i > 0 && !again.has((byScene ? sourceOf(shared[i - 1]) : i - 1)!));
      const cut = (i === 0 && planned.cut !== "hard") || afterOlder || (planned.cut === "continue" && typeof cuts?.[i - 1]?.trimOutMs === "number") ? "hard" : rested[i]!.cut;
      if (again && (scene === undefined || !again.has(scene))) continue;
      // On a picture of its own a shot learns there every face it shows: a part of a longer one, and a new opening, as well.
      if (craft?.faces && cut === "hard") Object.assign(planned, withFacesLearned(planned));
      const prior = again ? standing.get(scene!)?.shift() : undefined;
      const shotId = prior?.id ?? newId("shot", deps.clock);
      if (again) sceneAt.set(shotId, scene!);
      const index = prior?.index ?? kept + i;
      // Shot 1 and every hard cut take a picture (`takesPicture`); the first of them take the brought pictures, in order.
      const startAsset = index === 0 || cut === "hard" ? startAssets.shift() ?? null : null;
      // A "static" pick next to words that move the camera asked for both; the words win and the pick is cleared.
      // The words then choose the pick they name (a push in), or carry a move no pick has; a shot with still words and no pick is still.
      // A run of angles, planned now or carried over from the plan an alternative is made from: its camera is in its angles.
      const run = Boolean((planned.angles ?? alternative?.[i]?.base?.spec?.angles)?.length);
      const cameraPicked = run ? null : planned.cameraPreset === "static" && planned.cameraMotion && !STILL_CAMERA.test(planned.cameraMotion) ? cameraPresetForWords(planned.cameraMotion, cameras) : planned.cameraPreset ?? cameraPresetForWords(planned.cameraMotion ?? "", cameras);
      // A film of flat artwork keeps to flat camera moves, whatever the planner picked.
      const cameraPreset = styleCamera(latest.world.memory?.look.stylePackId, cameraPicked);
      if (cameraPreset !== cameraPicked) planned.cameraMotion = cameraPhrase(cameraPreset) ?? "static";
      if (run) planned.cameraMotion = "with the action";
      // Spoken lines are the plan's own, else the quoted lines in the shot's words, kept exactly as written.
      const dialogue = planned.dialogue?.length ? planned.dialogue : extractDialogue(planned.prompt).map((row) => ({ who: (row.who && known.resolve(row.who)) || row.who || "Speaker", line: row.line }));
      // Who is in the first frame: the people the shot lists who are not in it come into frame during the shot, so its
      // start picture is made without them. Two people the opening puts on one spot are told apart.
      const listedHere = shotSubjects(memory, uses, { ...planned, dialogue });
      const peopleHere = listedHere.filter((row) => memory.cast.find((item) => item.id === row.castId)?.kind !== "product");
      // A run's first frame is where the video model learns what everyone looks like, so everyone in the run is in it.
      const inFirstFrame = run ? null : openingCast(planned, peopleHere.map((row) => row.label));
      // Who looks different here than in their own picture, and whose looks change while it runs, as the plan names them.
      const named = (name: string) => (row: { label: string }) => samePerson(name, row.label) || known.resolve(name) === row.label;
      const lookingOther = peopleHere.length ? listedHere.map((row) => { const look = planned.changed?.find((one) => named(one.name)(row))?.look, turn = planned.turns?.find((one) => named(one.name)(row)); return peopleHere.includes(row) && (look || turn) ? { ...row, ...(look ? { changed: look } : {}), ...(turn ? { turns: turn.look || true } : {}) } : row; }) : listedHere;
      // One that carries on opens on them as the shot before left them, said here or not.
      const lookingNow = cut === "continue" ? carriedLooks(lookingOther, ready.at(-1)?.spec?.subjects) : lookingOther;
      const subjects = inFirstFrame === null ? lookingNow : lookingNow.map((row, k) => (peopleHere.includes(listedHere[k]!) && !inFirstFrame.includes(row.label) ? { ...row, enters: true } : row));
      if (planned.openState) planned.openState = withSpotsApart(planned.openState, inFirstFrame ?? peopleHere.map((row) => row.label), Boolean(craft?.firstFrame.inDepth));
      // A first frame the plan lists nobody for shows nobody: any clause of the opening that still puts figures in it goes.
      if (planned.openState && inFirstFrame !== null && !inFirstFrame.length && peopleHere.length) planned.openState = withoutFigures(planned.openState);
      // Each action line speaks of its subject with the pronouns that person's own look gives.
      if (planned.beats?.length) { const looks = peopleHere.map((row) => ({ name: row.label, look: memory.cast.find((item) => item.id === row.castId)?.description ?? "" })); planned.beats = planned.beats.map((beat) => agreeBeatPronouns(beat, looks, planned.prompt)); if (planned.angles) planned.angles = planned.angles.map((angle, k) => ({ ...angle, action: planned.beats![k] ?? angle.action })); }
      // A scene whose length the script itself gives keeps it; one it leaves open is sized like any other shot.
      const asked = fromScript && source !== undefined ? scenes?.[source]?.durationSec ?? null : null;
      // A shot an alternative takes over as it is has its angles in its words, timed already. Only a new length is held to what they need.
      const cutBefore = alternative?.[i]?.base?.spec?.angles;
      const madeSec = cuts?.[i]?.durationSec ?? (cutBefore?.length
        ? (payload.variant?.setting === "length" ? madeLength(Math.max(planned.durationSec, anglesNeed(withLinesPlaced(cutBefore, dialogue), inAngles))) : planned.durationSec)
        : spokenLength({ ...planned, dialogue }, limits ?? variantLimits, { written: Boolean(written), timed: asked !== null, ...lineTiming }));
      const sceneNote = !fromScript || !from?.first ? null
        // The review may have given a scene more to do before its line than it was timed for: the note says the time it has now.
        : asked !== null && madeSec > planned.durationSec && fromScript.sceneOf.filter((at) => at === source).length === 1 ? lineTimeNote(asked, madeSec) : fromScript.notes[from.at];
      // The angles fill the time the shot is made at, whatever it was planned at.
      const onBeats = craft?.wholeSeconds ? undefined : cuts?.[i]?.angles;
      if (planned.angles?.length) planned.angles = onBeats ? withLinesPlaced(planned.angles, dialogue).map((angle, k) => ({ ...angle, sec: onBeats[k] ?? angle.sec })) : timedAngles(withLinesPlaced(planned.angles, dialogue), madeSec, inAngles);
      const note = [sceneNote, run ? null : crowdedNote(planned.beats, madeSec, beatSec)].filter(Boolean).join(" ");
      if (note) notes[shotId] = note;
      if (source !== undefined) madeFrom[shotId] = source;
      ready.push({
        id: shotId,
        projectId: payload.projectId,
        index,
        title: `Shot ${index + 1}`,
        // The cast sentence takes its own line so a shot's "Ends with:" line, which the next shot continues from, stays clean.
        prompt: [[withDirections({ ...planned, dialogue }, fieldSizes.motion, { craft, pace: inAngles.pace }), payload.baseShots?.length ? "" : castSentence(planned.prompt, castUses, cast, run, run && besides(planned, dialogue, peopleHere.map((row) => row.castId)))].filter(Boolean).join("\n"), run ? arenaLine(sceneSet, at) : settingLine(sceneSet, at), run && at.index !== null ? arenaLight(planned.location, planPlaces) : ""].filter(Boolean).join(" "),
        // A shot with lines lasts at least as long as they take to say, at a length the model makes.
        durationSec: madeSec,
        cameraPresetId: cameraPreset,
        stylePresetId: alternative?.[i]?.base?.stylePresetId ?? payload.baseShots?.[0]?.stylePresetId ?? latest.world.defaults?.stylePresetId ?? null,
        startFrom: startAsset ? "image" : "blank",
        startImageAssetId: startAsset,
        mood: planned.mood,
        lighting: planned.lighting,
        framing: planned.framing ?? "",
        // A shot carried from the plan an alternative was made from keeps what that plan says of it.
        spec: alternative?.[i]?.base?.spec ?? { ...plannedChecks(planned), ...(craft && planned.angles?.length ? { craft: craft.id } : {}), ...(planned.purpose ? { purpose: planned.purpose } : {}), subjects, camera: { motion: planned.cameraMotion ?? "static", lens: planned.lens, viewpoint: planned.viewpoint, ...(cameraPreset ? { presetId: cameraPreset } : {}) }, ...(dialogue.length || planned.sound ? { sound: { ...(dialogue.length ? { dialogue } : {}), ...(planned.sound ? { sfx: [planned.sound] } : {}) } } : {}), ...(place ? { setting: settingWithPlace(place.setting, place), ...(place.lighting ? { light: place.lighting } : {}) } : at.index === null && placed[i] ? { setting: settingWithPlace(placed[i]!.setting, placed[i]!) } : at.index === null && planned.location?.trim() ? { setting: planned.location.trim() } : {}) },
        cut,
        references: uses,
        latestGenerationId: null,
        trimInMs: 0,
        trimOutMs: cuts?.[i]?.trimOutMs ?? null,
        createdAt: now,
        updatedAt: now,
      });
    }

    // A scene that takes fewer shots than it had loses the ones left over. Their pictures and clips stay in Assets.
    const going = [...leaving, ...[...standing.values()].flat()];
    // The order the film plays in. What stays keeps its place, a shot more than its scene had goes right after the scene's last
    // one, or after the scene before where it has none left, and the shots of a whole new plan go to the end.
    const order = existing.map((shot) => shot.id);
    for (const shot of ready) {
      if (order.includes(shot.id)) continue;
      const scene = sceneAt.get(shot.id);
      const lastOf = (is: (at: number) => boolean) => order.findLastIndex((id) => { const at = sceneAt.get(id); return at !== undefined && is(at); });
      const own = scene === undefined ? -1 : lastOf((at) => at === scene);
      order.splice(scene === undefined ? order.length : (own >= 0 ? own : lastOf((at) => at < scene)) + 1, 0, shot.id);
    }
    const plays = order.filter((id) => !going.some((shot) => shot.id === id));
    // What the film knew of the shots this plan does not write stays where only some scenes are planned again.
    const staying = <T>(rows: Record<string, T> | undefined): Record<string, T> => (again ? Object.fromEntries(Object.entries(rows ?? {}).filter(([id]) => plays.includes(id) && !ready.some((shot) => shot.id === id))) : {});

    // With no scene picture and no scene chosen yet, the place the planner settled on is kept and sent with every shot.
    const settled = !latest.world.scene && !sceneSet.length && planPlaces.length < 2 && "scene" in parsed && parsed.scene ? parsed.scene : null;
    const keepNotes = Object.keys(sceneNotes).length > 0;
    // One memory carries every change at once: the people the plan invented, the place it settled on and the scene notes.
    // Writing each change from the memory as it was loaded dropped the invented people whenever a place was settled too.
    const savedMemory = memory !== baseMemory || settled || keepNotes
      ? { ...memory, scene: settled ?? latest.world.memory?.scene ?? memory.scene ?? (keepNotes && "scene" in parsed ? parsed.scene ?? null : null), ...(settled ? { sceneBy: "plan" as const } : {}), ...(keepNotes ? { sceneNotes } : {}) }
      : null;
    // Everything the plan needs is in hand, so the film changes in one go. Until here nothing of it was touched, so a plan that
    // failed leaves the film as it was. The new shots are written beside the ones there are, and only then do those that leave go:
    // a shot that cannot be written takes the new ones back with it and gives the changed ones their words again, so none is lost.
    await beat();
    const added: string[] = [];
    const rewritten: Shot[] = [];
    const named = (shot: Shot): Shot => ({ ...shot, index: order.indexOf(shot.id), title: `Shot ${plays.indexOf(shot.id) + 1}` });
    try {
      const fresh = ready.filter((shot) => !existing.some((row) => row.id === shot.id)).map(named).sort((a, b) => a.index - b.index);
      for (const shot of fresh) { await deps.repository.insertShot(shot); added.push(shot.id); }
      for (const was of existing) {
        const shot = ready.find((row) => row.id === was.id);
        if (!shot) continue;
        rewritten.push(was);
        // The end picture was made for the words the shot had before.
        await deps.repository.updateShot(was.id, { ...named(shot), endImageAssetId: null });
      }
    } catch (error) {
      for (const id of added) await deps.repository.deleteShot(id).catch(() => undefined);
      for (const was of rewritten) await deps.repository.updateShot(was.id, was).catch(() => undefined);
      throw error;
    }
    for (const shot of going) await deps.repository.deleteShot(shot.id);
    await deps.repository.saveProject({
      ...latest,
      world: {
        ...latest.world,
        logline: payload.short,
        story: payload.variant ? latest.world.story : parsed.story || (payload.newIdea ? "" : latest.world.story),
        ...(payload.newIdea ? { keptJoins: [] } : {}),
        format: payload.format,
        // A variant keeps the project's genre; a new plan saves the one chosen, or clears it so the planner picks again.
        ...(payload.baseShots?.length ? {} : { genre: payload.genre ?? undefined }),
        ...(settled ? { scene: settled } : {}),
        ...(keepNotes ? { sceneNotes } : {}),
        ...(savedMemory ? { memory: savedMemory } : {}),
        ...(scenes && read.kind === "script" ? { script: { text: payload.short, scriptSec: read.scriptSec, notes: { ...staying(latest.world.script?.notes), ...notes }, madeFrom: { ...staying(Object.fromEntries(sceneAt)), ...madeFrom } } }
          : blocks ? { script: { text: payload.short, scriptSec: null, notes: { ...staying(latest.world.script?.notes), ...notes }, madeFrom: { ...staying(Object.fromEntries(sceneAt)), ...madeFrom } } } : { script: undefined }),
        shots: plannedShots,
      },
      updatedAt: now,
    });

    // Every speaker gets words for how they sound, saved once, so a model that makes the speech is told the same voice
    // in every shot. Words already written are kept.
    try {
      const planned = await deps.repository.getProject(payload.projectId);
      const memory = planned?.world.memory;
      if (planned && memory) {
        const said = (await allShots(deps.repository, payload.projectId)).flatMap((shot) => shot.spec?.sound?.dialogue ?? []);
        const speakers = said.map((row) => row.who);
        // What the script says of a voice is the writer's. Planning a few shots again never changes one halfway through a film.
        const next = withVoiceWords(memory, speakers, said, read.kind === "script" && !payload.replanIndices?.length ? writtenVoices(read.note) : []);
        if (next !== memory) await deps.repository.saveProject({ ...planned, world: { ...planned.world, memory: next }, updatedAt: iso(deps.clock.now()) });
        // A Library person who already has a voice keeps its words here too: one description in every plan and project.
        if (deps.voices) await syncVoiceWords({ ownerId: job.ownerId, repository: deps.repository, voices: deps.voices, clock: deps.clock, project: (await deps.repository.getProject(payload.projectId)) ?? planned, speakers });
      }
    } catch { /* the plan stands; each line still carries the pick for its speaker's name */ }

    // Every speaker gets their voice with the plan: from the speech model's own list, else its named set, never the same
    // twice. A plan with no speech model set up is still a plan, so a failure here is left for the voices step to say.
    try {
      const planned = await deps.repository.getProject(payload.projectId);
      if (planned) await ensureProjectVoices({ project: planned, shots: await allShots(deps.repository, payload.projectId), repository: deps.repository, settings: deps.settings, secrets: deps.secrets, clock: deps.clock });
    } catch { /* the voices step names what is missing */ }

    // Each shot's route is saved with the plan, so the model it goes to is on the shot before pictures or clips are made.
    try { await refreshShotRoutes({ settings: deps.settings, secrets: deps.secrets, repository: deps.repository, storage: deps.storage, dataDir: deps.dataDir, ownerId: job.ownerId, projectId: payload.projectId, clock: deps.clock, settleJoins: true }); } catch { /* the plan stands; the route is made again when the plan is read */ }

    // One speech route for the whole film, decided from the model its talking shots go to.
    try {
      const planned = await deps.repository.getProject(payload.projectId);
      if (planned) await decideFilmSpeech({ project: planned, shots: await allShots(deps.repository, payload.projectId), settings: deps.settings, repository: deps.repository, clock: deps.clock });
    } catch { /* decided when the plan is read or first rendered */ }

    await beat({ progress: { fraction: 1, label: "Planning", etaSec: null } });
    const out: PlanJobResult = {
      shotCount: plannedShots.length,
      story: parsed.story,
      artifactSha256: art.sha256,
      costMicroUsd: spent || (lastPaid?.costMicroUsd ?? 0),
      costSource: lastPaid?.costSource ?? "not_reported",
      providerJobId: lastPaid?.predictionId ?? "",
      ...(ran.length ? { passes: [...new Set(ran)] } : {}),
      ...(review ? { review } : {}),
      ...(directed ? { directed } : {}),
      ...(passNote ? { passNote } : {}),
    };
    return out;
  };
}
