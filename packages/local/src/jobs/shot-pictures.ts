import { framedLines } from "./framed-lines.js";
import { framesOnlyShots } from "./end-pictures.js";
import { shotAsWritten, styleProfile, changedIn, turnedIn, turnsIn, type Changed, assertRosterAllows, overrideRoleValue, parseFilmModels, cameraStays, comesInPartway, endPictureWait, endPicturesDue, endStateOf, firstFrameOf, type LastFrames, CAST_LINE, NOBODY_YET_LINE, formatMoves, plannedFormat, withEmptyOpening, headCountLine, PEOPLE_APART_LINE, LOOK_LOCK_LINE, openingCastLine, type ReferenceUse, selfFilmedFormat, SELF_FILMED_STILL_LINES, END_FRAME_KEYS, inputProps, loadRoleModel, FIRST_MOMENT, showsCopies, knownAs, anglesAsWritten, facesIn, facesPictured, openingOf, shotCraft, stillWords, withoutSpokenLines, anglePhrase, parseCameraAngle, parseRolePick, picksForTier, conflict, framedInputs, invalidInput, iso, systemClock, emptyMemory, newId, isBlockedShot, blockedNeedsPicture, hasSetPicture, layoutCastLooks, SET_EDIT_LINE, NO_TEXT_LINE, ONE_FRAME, FRAME_LINE, withoutShownWords, inPicture, renamed, placeOnly, pictureRuleLines, headCount, remakeLine, BACK_PERSON, OUT_PERSON, OBJECT_APART_LINE, OBJECT_STRUCTURE_LINE, DISPLAY_LINE, NO_BRAND_LINE, type PictureFault, type CastItem, type Clock, type HashFactory, type JobQueue, type ModelRoster, type Repository, type Shot, rosterPicks } from "@riff/core";
import { withPlannedCharacters } from "../worker/handlers/plan.js";
import type { SecretBox } from "../secrets/secrets.js";
import type { SettingsStore } from "../settings/settings-store.js";
import { enqueueImageJob } from "./image-api.js";
import { assertFilmApproved, ensurePlannerProject, sequenceForShot, shotWithContext } from "./plan-api.js";
import { attachProjectCast, projectInputs } from "./project-inputs.js";
import { projectShots } from "./sequence-api.js";
import { castWithoutPictures, enqueueCastSheets } from "./cast-sheets.js";
import { clientForRole } from "../provider/for-role.js";

type PictureOpts = {
  ownerId: string;
  groupId: string;
  queue: JobQueue;
  settings: SettingsStore;
  secrets: SecretBox;
  repository: Repository;
  hash: HashFactory;
  clock?: Clock;
};

/** Shot 1 and every hard cut start from their own picture; a continue shot starts from the end of the shot before it. */
export function takesPicture(shot: Pick<Shot, "index" | "cut">): boolean {
  return shot.index === 0 || shot.cut === "hard";
}

export const SWITCH_TO_HARD_CUT = "Use as a hard cut? This shot will start from this picture instead of continuing.";

async function ownedShot(repository: Repository, ownerId: string, shotId: string) {
  const shot = await repository.getShot(shotId);
  const project = shot ? await repository.getProject(shot.projectId) : null;
  if (!shot || !project || project.ownerId !== ownerId) throw invalidInput("That shot was not found.", "Reload the page.");
  return { shot, project, shots: await projectShots(repository, project.id) };
}

/** One new picture take for a hard cut. The first one becomes the start picture; later ones wait for Use this picture. */
export const SAME_PEOPLE = "Keep the same people as in the attached picture: same faces, hair, skin tone and clothes. Follow this shot's framing, action and place.";

/** Said when a picture is made from an earlier picture of the same place, so a scene reads as one place from shot to shot. */
export const SAME_PLACE = "Keep the place shown in the attached picture: the same room or street, light, colours and time of day, seen from this shot's own framing and angle.";

export { ONE_FRAME, FRAME_LINE };

/** Said on a close shot, which is sent no picture of the place: the place is still behind the person. */
export const CLOSE_BACKGROUND = "The background is the place itself, out of focus behind the person, never a plain or white backdrop.";
/** The same where somebody films themselves: a phone keeps the room behind them sharp, and the picture is told so (`SELF_FILMED_STILL_LINES`). */
export const CLOSE_BACKGROUND_SHARP = "The background is the place itself, never a plain or white backdrop.";

/** An angle near enough to be of one thing. */
const NEAR_VIEW: ReadonlySet<string | undefined> = new Set(["close", "extreme-close"]);
const SET_IN_A_ROW = /\b(?:side by side|shoulder to shoulder|in (?:a|one|the same) (?:row|line)|lined up|abreast|arm in arm|hand in hand|in formation)\b/i;
const CLOSE_PICTURE = new Set(["close", "extreme-close", "medium-close"]);
const isClosePicture = (shot: Shot) => CLOSE_PICTURE.has(shot.spec?.shotType ?? "") || ["close-up", "extreme-close-up"].includes(shot.framing);

type OwnedProject = Awaited<ReturnType<typeof ownedShot>>["project"];

const PEOPLE = new Set<CastItem["kind"]>(["person", "creature"]);

/**
 * A shot's words for a picture: its place and light, no spoken lines, and nothing written to be shown. A name painted on a
 * truck came out as the label of that person's picture, because names are swapped for picture labels before a prompt is sent.
 * The scene lines say the place only: a scene that places a cast member asked for them in every picture of it.
 */
function pictureWords(shot: Shot, project: OwnedProject): string {
  const names = (project.world.memory?.cast ?? []).filter((item) => PEOPLE.has(item.kind)).map((item) => item.name);
  const scene = project.world.scene ? { ...project.world.scene, setting: placeOnly(project.world.scene.setting, names), props: placeOnly(project.world.scene.props, names) } : undefined;
  return stillWords(withoutSpokenLines(withoutShownWords(shotWithContext(shot, sequenceForShot(shot, undefined, scene, project.world.memory?.look.stylePackId), project.world.format)), shot.spec?.sound?.dialogue));
}

/** Whether the people in a shot film themselves: by the film's format, or by what the shot was planned as. */
const selfFilmed = (shot: Shot, project: OwnedProject): boolean => selfFilmedFormat(plannedFormat(project.world.format, shot.spec));

const THING_RULES = new Set([OBJECT_APART_LINE, OBJECT_STRUCTURE_LINE, DISPLAY_LINE, NO_BRAND_LINE]);

/** Told to a picture that sends no spec of its own, so nobody who has changed is described as they usually look. By name alone: their pictures are sent, or not, as the picture says. */
const looksSpec = (changed: readonly Changed[]) => (changed.length ? { spec: { subjects: changed.map(({ label, look }) => ({ label, action: "", changed: look })) } } : {});

export type PictureBrief = {
  /** The shot's words for the picture, with anyone who is not in it in full no longer called by name. */
  words: string;
  /** The rule lines for this picture, most important first. */
  rules: string[];
  /** The shot's spec with only the cast who are in the picture in full, so only their pictures and look lines are sent. */
  spec: Record<string, unknown>;
  /** How many people the picture holds, when it can be counted. */
  people: number | null;
  /** The shot's own attachments, less the pictures of people who are not in its first frame. */
  uses: ReferenceUse[];
  /** Those in it who do not look as their own picture has them. */
  changed: Changed[];
  /** Its words ask for more than one of somebody in the cast. */
  copies: boolean;
  /** Nobody's face can be made out in it. */
  faceless: boolean;
  /** Only a part of somebody is in it: a hand, a boot. */
  part: boolean;
};
/** What the look at a finished picture is told of it. */
const checkOf = (brief: Pick<PictureBrief, "people" | "changed" | "copies" | "faceless" | "part">) => ({ kind: "shot" as const, people: brief.people, ...(brief.changed.length ? { changed: brief.changed } : {}), ...(brief.copies ? { copies: true as const } : {}), ...(brief.faceless ? { faceless: true as const } : {}), ...(brief.part ? { part: true as const } : {}) });

/**
 * What one shot picture is asked for. Each cast member is in it in full, seen only from behind, or not in it; only the first
 * kind send their picture and their look line. A person a look is aimed at, or one seen over a shoulder, was sent as a whole
 * person and the picture model drew them whole, a second time.
 */
export function pictureBrief(shot: Shot, project: OwnedProject): PictureBrief {
  shot = shotAsWritten(shot);
  const cast = project.world.memory?.cast ?? [];
  const listed = new Set((shot.spec?.subjects ?? []).flatMap((subject) => (subject.castId ? [subject.castId] : [])));
  // A plan made before openings were cleaned keeps its figures clause: when nobody is in the first frame it goes here too.
  const lateIds = new Set((shot.spec?.subjects ?? []).flatMap((subject) => (subject.enters && subject.castId ? [subject.castId] : [])));
  const peopleListed = cast.filter((item) => PEOPLE.has(item.kind) && listed.has(item.id));
  // A shot cut between angles opens in the middle of something, with everyone in it: its picture is told that and nothing that comes later.
  const run = shot.spec?.angles?.length ? anglesAsWritten(shot.prompt, shot.spec.angles, shot.spec.sound?.dialogue, peopleListed.map((item) => item.name)) : null, craft = shotCraft(shot.spec);
  // A clip that is one near view with nobody's face in it starts on that view: a hand, a boot, a blade, and nobody whole.
  const detail = run?.length === 1 && run[0]!.faces?.length === 0 && NEAR_VIEW.has(run[0]!.size);
  if (run) shot = { ...shot, prompt: openingOf(shot.prompt, run[0], { wide: !detail && (craft?.firstFrame.wide ?? true), people: !detail && peopleListed.length > 0, near: Boolean(craft?.fast) }) };
  if (peopleListed.length && peopleListed.every((item) => lateIds.has(item.id))) shot = { ...shot, prompt: withEmptyOpening(shot.prompt) };
  const said = stillWords(withoutSpokenLines(withoutShownWords(shot.prompt), shot.spec?.sound?.dialogue));
  let words = pictureWords(shot, project);
  if (craft) words = words.replace(FIRST_MOMENT, (!peopleListed.length && craft.firstFrame.nobody) || craft.firstFrame.picture);
  const backs: string[] = [];
  const gone = new Set<string>();
  let full = 0;
  // People who come into frame during the shot are not in the picture it starts from: no picture of them is sent, their
  // look line stays out, and the cast line names only who is there at the first moment (or says nobody is yet).
  const entering = new Set((shot.spec?.subjects ?? []).flatMap((subject) => (subject.enters && subject.castId ? [subject.castId] : [])));
  const late = cast.filter((item) => PEOPLE.has(item.kind) && entering.has(item.id));
  const theirs = (use: ReferenceUse) => late.some((item) => (use.source.type === "avatar" && use.source.id === item.sourceId) || item.references.some((ref) => ref.source.type === use.source.type && ref.source.id === use.source.id));
  const uses = late.length ? shot.references.filter((use) => !theirs(use)) : [...shot.references];
  if (late.length) {
    const inFrame = cast.filter((item) => PEOPLE.has(item.kind) && listed.has(item.id) && !entering.has(item.id)).map((item) => item.name);
    const hadCastLine = CAST_LINE.test(words);
    words = words.split("\n").map((row) => (CAST_LINE.test(row) ? row.replace(/^[^.]*\.(?:\s|$)/, `${openingCastLine(inFrame)} `).trim() : row)).join("\n");
    if (!hadCastLine && !inFrame.length) words = `${words}\n${NOBODY_YET_LINE}`;
  }
  let identity = uses.some((use) => use.role === "identity" || use.source.type === "avatar");
  const everyone = cast.map((item) => item.name);
  for (const item of cast) {
    if (!PEOPLE.has(item.kind)) continue;
    if (entering.has(item.id)) { gone.add(item.id); continue; }
    // The clip meets its people in this one frame, so a back turned to the camera in a run is still a whole person in it.
    const part = run && listed.has(item.id) ? "full" : inPicture(said, item.name, listed.has(item.id), everyone);
    if (part === "full") { full += 1; identity = identity || item.references.length > 0; continue; }
    if (!part) continue;
    gone.add(item.id);
    words = renamed(words, item.name, part === "back" ? BACK_PERSON : OUT_PERSON, everyone);
    if (part === "back") backs.push(item.description);
  }
  const products = cast.filter((item) => item.kind === "product" && item.references.length > 0 && (listed.has(item.id) || new RegExp(`(?<![\\p{L}])${item.name.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}])`, "iu").test(said)));
  const object = products.length > 0 || shot.references.some((use) => use.role === "object");
  const subjects = (shot.spec?.subjects ?? []).filter((subject) => !subject.castId || !gone.has(subject.castId)), changed = changedIn({ subjects });
  // "Four tortoises, exactly alike" is what the words ask for: told that nobody is there twice, the picture lost three of them.
  const known = cast.filter((item) => PEOPLE.has(item.kind) && !gone.has(item.id) && (listed.has(item.id) || inPicture(said, item.name, false, everyone) === "full")).map(knownAs);
  // Read in the shot's own words: a place may be described with somebody of the cast in it.
  const copies = showsCopies(said.split("\n").filter((row) => !CAST_LINE.test(row)).join("\n"), cast.filter((item) => PEOPLE.has(item.kind)).map(knownAs));
  // Whose faces the clip will show, which it can only learn here; or that it shows none, so nobody is turned round to be known.
  const faces = facesPictured(run ?? undefined, full);
  // A style that is seen flat, from one side, has no nearer and further, and people whose words stand them in a row stand in one.
  const inDepth = craft?.firstFrame.inDepth && styleProfile(shot.stylePresetId ?? project.world.memory?.look.stylePackId).medium !== "flat" && !SET_IN_A_ROW.test(words);
  return {
    words,
    // A self-filmed format's still reads as footage: a visible background, plain light, a lived-in place, a person mid-sentence.
    rules: [...pictureRuleLines({ words, full, backs, object, identity, changed, cast: known, ...(faces ? { faces: { line: faces, none: !facesIn(run!)!.length } } : {}), ...(inDepth ? { inDepth: true } : {}), ...(detail ? { uncounted: true } : {}), ...(copies ? { copies } : {}) }), ...(selfFilmed(shot, project) && full > 0 && !shot.spec?.blocking ? SELF_FILMED_STILL_LINES : [])],
    spec: { ...shot.spec, subjects, durationSec: shot.durationSec, aspect: project.aspectRatio },
    // A picture whose people all arrive later is checked for showing nobody.
    people: detail || copies ? null : full + backs.length > 0 ? headCount(words, full, backs.length, known) : late.length ? 0 : null,
    uses,
    changed,
    copies,
    faceless: Boolean(faces) && !facesIn(run!)!.length,
    part: detail,
  };
}

/** Which place a shot is set in: its own setting, else the scene its Setting line names, else the short's one place (""). */
export function placeOf(shot: Shot): string {
  const own = shotAsWritten(shot).spec?.setting?.trim().toLowerCase();
  if (own) return own;
  return /Setting: ([^.\n(:]+)/.exec(shot.prompt)?.[1]?.trim().toLowerCase() ?? "";
}

/**
 * Whether a film's shots with no named place are each their own place. It depends on the kind of film, never one rule for
 * all: a film with one scene set stays in it; a film planned from a pasted script moves (the writer's scene break is a
 * change of place or time unless the plan names a place two scenes share); otherwise its format says (`formatMoves`: a
 * short story or a music video moves, a UGC ad or a product demo stays in one room), or what its shots were planned as. A
 * shot list with neither reads as one place, as it always did.
 */
export function scenesApart(project: { world: { scene?: { setting?: string } | null; memory?: { scene?: unknown } | null; script?: { text: string } | null; format?: string | null } }, shots: ReadonlyArray<Pick<Shot, "spec">> = []): boolean {
  if (project.world.scene?.setting?.trim() || project.world.memory?.scene) return false;
  return Boolean(project.world.script?.text?.trim()) || formatMoves(plannedFormat(project.world.format, shots.find((shot) => shot.spec?.craft)?.spec));
}

const DAY_PART: Record<string, string> = { dawn: "dawn", sunrise: "dawn", daybreak: "dawn", morning: "day", noon: "day", midday: "day", afternoon: "day", daylight: "day", dusk: "dusk", sunset: "dusk", twilight: "dusk", evening: "dusk", night: "night", midnight: "night" };
const DAY_WORD = new RegExp(String.raw`\b(${Object.keys(DAY_PART).join("|")})\b`, "i");

/** The time of day a shot's own words give (not its spoken lines), or null when they give none. */
export function dayPartOf(shot: Shot): string | null {
  const words = shot.prompt.replace(/["“][^"”\n]*["”]/g, " ");
  const hit = DAY_WORD.exec(words);
  return hit ? DAY_PART[hit[1]!.toLowerCase()]! : null;
}

/**
 * An earlier picture of the same place, for a shot with no scene picture of its own: the nearest earlier pictured shot set
 * there, else the nearest later one. The shot's own picture is never its place anchor, so making it again is a fresh take.
 *
 * `apart` says the film's scenes are each their own place unless the plan names a shared one (`scenesApart`): then a shot
 * whose place nobody named keeps no other shot's place. Without it, every scene of a script that moves was told to keep
 * the place of whichever picture was made first: a vault drawn on an open deck in a storm, a corridor's drones hanging in
 * the next room. Two shots whose own words give different times of day are not one picture's place either (a hull at
 * night, then at dawn).
 *
 * A picture of the place stands for all of this where a shot is a single view. One that is cut between angles is a whole scene, and
 * is made beside an earlier picture as well: drawn from the place's picture alone, each scene in one place found its own sky.
 */
export function placeAnchor(shot: Shot, shots: readonly Shot[], apart = false): string | null {
  if (!shot.spec?.angles?.length && shot.references.some((use) => use.role === "scene")) return null;
  // A detail (hands, an object) shows almost none of the place; a wide picture of it pulled the frame back out to the room.
  if (["extreme-close-up", "insert", "product"].includes(shot.framing) || shot.spec?.shotType === "extreme-close") return null;
  const place = placeOf(shot);
  if (!place && apart) return null;
  // The same place at another time of day is another picture: the line that goes with it keeps the light and the hour.
  const hour = dayPartOf(shot);
  const sameHour = (row: Shot) => { const other = dayPartOf(row); return !hour || !other || other === hour; };
  const same = shots.filter((row) => row.id !== shot.id && takesPicture(row) && row.startImageAssetId && placeOf(row) === place && sameHour(row));
  const earlier = [...same].reverse().find((row) => row.index < shot.index);
  return (earlier ?? same.find((row) => row.index > shot.index))?.startImageAssetId ?? null;
}

/** A person's own picture. A product picture says nothing about faces, so it never turns the people anchor off. */
const SUBJECT_ROLES = new Set(["identity", "outfit"]);

/**
 * The picture whose people a new picture keeps when nothing else says who they are: the shot's own current picture, else the
 * nearest earlier pictured shot, else the nearest later one. Null when the shot or the project cast already sends a subject picture.
 */
/** Whether a shot's picture is sent a person's own picture (its attachments or the project cast), so nobody in it is invented. */
async function sendsPersonPicture(repository: Repository, ownerId: string, shot: Shot, projectId: string): Promise<boolean> {
  if (shot.references.some(use => SUBJECT_ROLES.has(use.role) || use.source.type === "avatar")) return true;
  const data = await projectInputs({ repository, ownerId, projectId, text: shot.prompt, references: [] });
  const castIds = (shot.spec?.subjects ?? []).flatMap(subject => subject.castId ? [subject.castId] : []);
  return attachProjectCast(data.memory, shot.prompt, [], Number.MAX_SAFE_INTEGER, castIds).references.some(use => SUBJECT_ROLES.has(use.role));
}

export async function pictureAnchor(repository: Repository, ownerId: string, shot: Shot, shots: readonly Shot[], projectId: string): Promise<string | null> {
  if (await sendsPersonPicture(repository, ownerId, shot, projectId)) return null;
  if (shot.startImageAssetId) return shot.startImageAssetId;
  const pictured = shots.filter(row => row.id !== shot.id && takesPicture(row) && row.startImageAssetId);
  const earlier = [...pictured].reverse().find(row => row.index < shot.index);
  return (earlier ?? pictured.find(row => row.index > shot.index))?.startImageAssetId ?? null;
}

/** A shot Make pictures still has to picture: a hard cut with words and no picture, or a blocked shot without its set picture. */
export function needsShotPicture(shot: Shot): boolean {
  return takesPicture(shot) && Boolean(shot.prompt.trim()) && (!shot.startImageAssetId || blockedNeedsPicture(shot));
}

/**
 * A blocked shot's set picture: the empty place its layout is set in, with nobody in it, so the clip takes who from the cast
 * pictures, where, light and look from this, and its camera, positions and poses from the layout alone. It is made as an edit
 * of the shot's composed picture with everyone taken out: written from the shot's words, a picture model drew the people
 * anyway. Without a composed picture yet, that is made first, and the set picture follows it (`continueToSetPicture`).
 */
async function setPictureJob(opts: PictureOpts & { modelOverride?: { provider: string; id: string }; placeLead?: boolean; /** The shots a picture run was asked for, when not every shot. */ setShots?: readonly string[] }, shot: Shot, project: OwnedProject, shots: readonly Shot[]) {
  const composed = shot.startImageAssetId && !hasSetPicture(shot) ? shot.startImageAssetId : null;
  if (!composed) {
    const anchor = await pictureAnchor(opts.repository, opts.ownerId, shot, shots, project.id);
    return shotPictureJob({ ...opts, shotId: shot.id }, shot, project, anchor, null);
  }
  const inputs = framedInputs([{ source: { type: "asset" as const, id: composed }, role: "scene" as const, strength: 1 }], null, (shot.stylePresetId ?? project.world.memory?.look.stylePackId ?? null));
  return enqueueImageJob({
    ownerId: opts.ownerId,
    body: {
      prompt: SET_EDIT_LINE,
      check: { kind: "set", people: 0 },
      useAs: "edit",
      shotPicture: "set",
      n: 1,
      aspectRatio: project.aspectRatio,
      ...(project.aspectSource === "user" ? { strictOutput: true } : {}),
      projectId: project.id,
      shotId: shot.id,
      references: inputs.references,
      stylePresetId: inputs.stylePresetId,
      retry: true,
      ...(opts.modelOverride ? { modelOverride: opts.modelOverride } : {}),
      groupId: opts.groupId,
    },
    queue: opts.queue, settings: opts.settings, secrets: opts.secrets, repository: opts.repository, hash: opts.hash, clock: opts.clock,
  });
}

/**
 * A shot picture with a fault is made once more, with the fault named, and the better of the two stays on the shot: a
 * picture that came back as two panels (the free pixel check) or one the picture check found a fault in. Once only: a
 * picture made in place of another is never made again. Nor is one the person improved: made from the shot's words it would
 * lose their change, and it is one they did not ask for.
 */
export async function remakeFaultyPicture(opts: PictureOpts & { job: import("@riff/core").Job }): Promise<boolean> {
  const payload = opts.job.payload as import("@riff/core").ImagePayload;
  const result = opts.job.result as import("@riff/core").ImageResult | null | undefined;
  const faults: PictureFault[] = result?.check?.faults?.length ? result.check.faults : result?.split ? [{ id: "split", what: "" }] : [];
  if (opts.job.kind !== "image" || opts.job.status !== "succeeded" || payload.shotPicture !== "first" || !payload.shotId || payload.replaces || payload.editSource || !faults.length) return false;
  const made = result!.assetIds[0];
  const shot = await opts.repository.getShot(payload.shotId);
  if (!made || !shot || shot.startImageAssetId !== made || isBlockedShot(shot)) return false;
  try { await enqueueShotPicture({ ...opts, groupId: opts.job.groupId || opts.groupId, shotId: shot.id, replaces: made, priorFaults: faults }); return true; } catch { return false; }
}
/** The name this had while it remade only split pictures. */
export const remakeSplitPicture = remakeFaultyPicture;

/** After a blocked shot's composed picture lands, its set picture is made from it. */
export async function continueToSetPicture(opts: PictureOpts & { job: import("@riff/core").Job }): Promise<boolean> {
  const payload = opts.job.payload as import("@riff/core").ImagePayload;
  if (opts.job.kind !== "image" || opts.job.status !== "succeeded" || payload.shotPicture !== "first" || !payload.shotId) return false;
  const shot = await opts.repository.getShot(payload.shotId);
  if (!shot || !isBlockedShot(shot) || !blockedNeedsPicture(shot) || !shot.startImageAssetId) return false;
  try { await enqueueShotPicture({ ...opts, groupId: opts.job.groupId || opts.groupId, shotId: shot.id }); return true; } catch { return false; }
}

/**
 * The people a blocked shot's layout puts on screen join the project cast (an existing cast member of that name is kept), so
 * they get cast pictures and every clip that names them carries the same look. Returns their cast ids.
 */
async function castForLayouts(opts: PictureOpts, project: OwnedProject, shots: readonly Shot[]): Promise<{ ids: string[]; project: typeof project }> {
  // No sentence becomes a look: a picture model writes it into the sheet as text. A planned character keeps its own look.
  // The look the layout draft gave each person; never a sentence from the shot (a picture model wrote it into the sheet).
  const people = shots.filter(isBlockedShot).flatMap((shot) => layoutCastLooks(shot));
  if (!people.length) return { ids: [], project };
  // Cast added from a layout before this rule carried the shot's words as its look ("Kemi, as in: ..."): cleared, with its
  // sheet, so the sheet is made again without them.
  const base = project.world.memory ?? emptyMemory();
  const stale = (item: { name: string; description: string }) => item.description.startsWith(`${item.name}, as in: `);
  const memory = base.cast.some(stale) ? { ...base, cast: base.cast.map((item) => (stale(item) ? { ...item, description: "", sheetAssetId: null, viewAssetIds: [], references: [] } : item)), revision: base.revision + 1 } : base;
  const clock = opts.clock ?? systemClock;
  const next = withPlannedCharacters(memory, people, () => `cast_${newId("reference", clock)}`);
  let saved = project;
  if (next !== base) {
    saved = { ...project, world: { ...project.world, memory: next }, updatedAt: iso(clock.now()) };
    await opts.repository.saveProject(saved);
  }
  const names = new Set(people.map((p) => p.name.toLowerCase()));
  return { ids: next.cast.filter((item) => names.has(item.name.trim().toLowerCase())).map((item) => item.id), project: saved };
}

export async function enqueueShotPicture(opts: PictureOpts & { shotId: string; modelOverride?: { provider: string; id: string }; placeLead?: boolean; /** The shots a picture run was asked for, when not every shot. */ setShots?: readonly string[]; /** The faulty picture this one is made in place of: it is never used as a guide. */ replaces?: string; /** What was wrong with it, said in the new picture's words. */ priorFaults?: PictureFault[] }) {
  const owned = await ownedShot(opts.repository, opts.ownerId, opts.shotId);
  const { project, shots } = owned;
  const shot = opts.replaces && owned.shot.startImageAssetId === opts.replaces ? { ...owned.shot, startImageAssetId: null } : owned.shot;
  if (!takesPicture(shot)) throw invalidInput(`Shot ${shot.index + 1} continues from shot ${shot.index}.`, "Make a preview, or switch it to a hard cut.");
  if (!shot.prompt.trim()) throw invalidInput("This shot needs a prompt.", "");
  // A blocked shot is pictured as its empty place; its people come from cast pictures, its pose and camera from the layout.
  if (isBlockedShot(shot)) return setPictureJob(opts, shot, project, shots);
  // A product shot with nobody in it is an edit of the product's own photo, so its shape, colours and markings stay exact.
  if (isProductHero(shot, project.world.memory?.cast ?? []) && !opts.modelOverride) {
    try { return await productHeroJob(opts, shot, project); } catch (error) {
      if (!(error instanceof Error && /words only|accepts \d+ reference|Add a reference/.test(error.message))) throw error;
    }
  }
  // Without a cast picture, a new picture keeps the people already pictured in this plan instead of inventing new faces, and
  // a shot set where another is already pictured keeps that place, so a scene's shots look like one room, light and time.
  const anchor = await pictureAnchor(opts.repository, opts.ownerId, shot, shots, project.id);
  const place = placeAnchor(shot, shots, scenesApart(project, shots));
  const tries: Array<[string | null, string | null]> = [[anchor, place], [anchor, null], [null, null]];
  const seen = new Set<string>();
  for (const [people, where] of tries) {
    const key = `${people}|${where}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (!people && !where) break;
    try { return await shotPictureJob(opts, shot, project, people, where); } catch (error) {
      // A model that takes words only, or too few pictures, is asked again with fewer pictures, down to the words alone.
      if (!(error instanceof Error && /words only|accepts \d+ reference/.test(error.message))) throw error;
    }
  }
  return shotPictureJob(opts, shot, project, null, null);
}

/** The product is in the shot and no person is. */
export function isProductHero(shot: Shot, cast: readonly import("@riff/core").CastItem[]): boolean {
  const ids = new Set((shot.spec?.subjects ?? []).flatMap((subject) => (subject.castId ? [subject.castId] : [])));
  const here = cast.filter((item) => ids.has(item.id));
  return here.some((item) => item.kind === "product" && item.references.length > 0) && !here.some((item) => item.kind === "person" || item.kind === "creature") && !shot.references.some((use) => use.role === "identity" || use.source.type === "avatar");
}

export const PRODUCT_HERO_LINE = "Keep the product from the attached picture exactly as it is: the same shape, colours, buttons and markings, at its real size. Change only the setting, light and camera angle around it.";

async function productHeroJob(opts: PictureOpts & { shotId: string; replaces?: string; priorFaults?: PictureFault[] }, shot: Shot, project: OwnedProject) {
  const brief = pictureBrief(shot, project);
  return enqueueImageJob({
    ownerId: opts.ownerId,
    body: {
      prompt: `${brief.words} ${PRODUCT_HERO_LINE} ${NO_TEXT_LINE}`,
      rules: [...(opts.priorFaults?.length ? [remakeLine(opts.priorFaults, brief.changed.length > 0)] : []), ...brief.rules],
      check: checkOf(brief),
      ...(opts.replaces ? { replaces: opts.replaces } : {}),
      ...(opts.priorFaults?.length ? { priorFaults: opts.priorFaults } : {}),
      useAs: "edit", shotPicture: "first", n: 1, aspectRatio: project.aspectRatio,
      spec: brief.spec,
      ...(project.aspectSource === "user" ? { strictOutput: true } : {}),
      projectId: project.id, shotId: shot.id, references: [], retry: true, groupId: opts.groupId,
    },
    queue: opts.queue, settings: opts.settings, secrets: opts.secrets, repository: opts.repository, hash: opts.hash, clock: opts.clock,
  });
}

async function shotPictureJob(opts: PictureOpts & { shotId: string; modelOverride?: { provider: string; id: string }; placeLead?: boolean; /** The shots a picture run was asked for, when not every shot. */ setShots?: readonly string[]; replaces?: string; priorFaults?: PictureFault[] }, shot: Shot, project: OwnedProject, anchor: string | null, place: string | null = null) {
  // A shot with avatars is pictured from the avatars alone, so the picture, and the clip that starts from it, look like them.
  const where = place && place !== anchor ? place : null;
  const brief = pictureBrief(shot, project);
  const uses = [...brief.uses, ...(anchor ? [{ source: { type: "asset" as const, id: anchor }, role: "identity" as const, strength: 1 }] : []), ...(where ? [{ source: { type: "asset" as const, id: where }, role: "scene" as const, strength: 0.7 }] : [])];
  const inputs = framedInputs(uses, null, (shot.stylePresetId ?? project.world.memory?.look.stylePackId ?? null));
  return enqueueImageJob({
    ownerId: opts.ownerId,
    body: {
      prompt: [brief.words, ...(anchor ? [SAME_PEOPLE] : []), ...(place ? [SAME_PLACE] : []), ...(isClosePicture(shot) ? [selfFilmed(shot, project) ? CLOSE_BACKGROUND_SHARP : CLOSE_BACKGROUND] : []), uses.length ? ONE_FRAME : FRAME_LINE, ...(await framedLines(opts.repository, uses, null, (shot.stylePresetId ?? project.world.memory?.look.stylePackId ?? null))), NO_TEXT_LINE].join(" "),
      // What went wrong last time comes first, then this picture's own rules.
      rules: [...(opts.priorFaults?.length ? [remakeLine(opts.priorFaults, brief.changed.length > 0)] : []), ...brief.rules],
      check: checkOf(brief),
      ...(opts.priorFaults?.length ? { priorFaults: opts.priorFaults } : {}),
      useAs: "first",
      shotPicture: "first",
      spec: brief.spec,
      n: 1,
      aspectRatio: project.aspectRatio,
      ...(project.aspectSource === "user" ? { strictOutput: true } : {}),
      projectId: project.id,
      shotId: shot.id,
      references: inputs.references,
      stylePresetId: inputs.stylePresetId,
      retry: true,
      ...(opts.modelOverride ? { modelOverride: opts.modelOverride } : {}),
      ...(opts.placeLead ? { placeLead: { projectId: project.id, ...(opts.setShots?.length ? { shotIds: [...opts.setShots] } : {}) } } : {}),
      ...(opts.replaces ? { replaces: opts.replaces } : {}),
      groupId: opts.groupId,
    },
    queue: opts.queue, settings: opts.settings, secrets: opts.secrets, repository: opts.repository, hash: opts.hash, clock: opts.clock,
  });
}

/** Another angle on a place already pictured: made from the nearest earlier picture with a camera angle, and the shot's words say the angle too. */
export async function enqueueShotAngle(opts: PictureOpts & { shotId: string; angle: unknown }) {
  const angle = parseCameraAngle(opts.angle);
  if (!angle) throw invalidInput("Choose an angle first.", "");
  const { shot, project, shots } = await ownedShot(opts.repository, opts.ownerId, opts.shotId);
  if (!takesPicture(shot)) throw invalidInput(`Shot ${shot.index + 1} continues from shot ${shot.index}.`, "Switch it to a hard cut first.");
  if (!shot.prompt.trim()) throw invalidInput("This shot needs a prompt.", "");
  const earlier = [...shots].reverse().find((row) => row.index < shot.index && row.startImageAssetId);
  if (!earlier?.startImageAssetId) throw invalidInput("No earlier shot has a picture to start from.", "Make a picture for an earlier shot first.");
  const phrase = anglePhrase(angle);
  const prompt = shot.prompt.includes(phrase) ? shot.prompt : `${shot.prompt.trim()} ${phrase}`;
  if (prompt !== shot.prompt) await opts.repository.updateShot(shot.id, { prompt, updatedAt: iso((opts.clock ?? systemClock).now()) });
  const angleBrief = pictureBrief({ ...shot, prompt }, project);
  const inputs = framedInputs([{ source: { type: "asset", id: earlier.startImageAssetId }, role: "scene", strength: 1 }, ...shot.references], earlier.startImageAssetId, (shot.stylePresetId ?? project.world.memory?.look.stylePackId ?? null));
  return enqueueImageJob({
    ownerId: opts.ownerId,
    body: {
      prompt: `${angleBrief.words} The same place as the attached picture. ${NO_TEXT_LINE}`,
      rules: angleBrief.rules, check: checkOf(angleBrief), ...looksSpec(angleBrief.changed),
      useAs: "edit", shotPicture: "first", n: 1, aspectRatio: project.aspectRatio, projectId: project.id, shotId: shot.id,
      references: inputs.references, stylePresetId: inputs.stylePresetId, retry: true, groupId: opts.groupId,
    },
    queue: opts.queue, settings: opts.settings, secrets: opts.secrets, repository: opts.repository, hash: opts.hash, clock: opts.clock,
  });
}

/**
 * The image model that would not be used by default, for Try 2 models: another on the service's own list where it has one,
 * else one taken from the quality tiers.
 */
export function alternateImagePick(current: string | undefined, roster: ModelRoster | null = null): string | null {
  const id = (value: string | undefined) => (value ? parseRolePick(value)?.id : undefined);
  const offered = rosterPicks(roster, "image");
  if (offered) return offered.find((pick) => id(pick) !== id(current)) ?? null;
  for (const tier of ["low", "medium", "high"] as const) {
    const pick = picksForTier(tier).image;
    if (pick && id(pick) !== id(current)) return pick;
  }
  return null;
}

/** Two pictures for one hard cut, each from a different image model, so the person can pick. Both are takes; neither is used until chosen. */
export async function enqueueShotPictureModels(opts: PictureOpts & { shotId: string }) {
  const film = (await ownedShot(opts.repository, opts.ownerId, opts.shotId)).project.world.models?.pictures;
  const current = film ? overrideRoleValue(film) : opts.settings.getModelRoles().image ?? picksForTier("medium").image;
  const other = alternateImagePick(current, opts.settings.getModelRoster());
  const first = current ? parseRolePick(current) : null;
  const second = other ? parseRolePick(other) : null;
  if (!first || !second) throw invalidInput("No second image model is available.", opts.settings.deployment.secrets === "saved" ? "Connect another provider in Settings." : "Make another picture instead.");
  const jobs = [];
  for (const pick of [first, second]) jobs.push(await enqueueShotPicture({ ...opts, modelOverride: { provider: pick.provider, id: pick.id } }));
  return jobs;
}

/** A look ahead for a continue shot, made from the previous shot's picture. It is never sent as a start frame. */
export async function enqueueShotPreview(opts: PictureOpts & { shotId: string }) {
  const { shot, project, shots } = await ownedShot(opts.repository, opts.ownerId, opts.shotId);
  if (takesPicture(shot)) throw invalidInput("This shot starts from its own picture.", "Make a picture instead.");
  if (!shot.prompt.trim()) throw invalidInput("This shot needs a prompt.", "");
  const prev = shots[shot.index - 1];
  const from = prev?.startImageAssetId ?? prev?.previewAssetId ?? null;
  if (!prev || !from) throw invalidInput(`Shot ${shot.index} has no picture yet.`, `Make a picture for shot ${shot.index} first.`);
  const previewBrief = pictureBrief(shot, project);
  return enqueueImageJob({
    ownerId: opts.ownerId,
    body: {
      prompt: `${previewBrief.words} This continues straight on from the attached frame. ${NO_TEXT_LINE}`,
      rules: previewBrief.rules,
      check: checkOf(previewBrief),
      useAs: "edit",
      shotPicture: "preview",
      spec: previewBrief.spec,
      n: 1,
      aspectRatio: project.aspectRatio,
      projectId: project.id,
      shotId: shot.id,
      // Edited from the frame before, which already carries any avatar's look.
      ...(() => { const inputs = framedInputs([{ source: { type: "asset", id: from }, role: "scene", strength: 1 }, ...shot.references], from, (shot.stylePresetId ?? project.world.memory?.look.stylePackId ?? null)); return { references: inputs.references, stylePresetId: inputs.stylePresetId }; })(),
      retry: true,
      groupId: opts.groupId,
    },
    queue: opts.queue, settings: opts.settings, secrets: opts.secrets, repository: opts.repository, hash: opts.hash, clock: opts.clock,
  });
}

/**
 * Picks the picture a shot starts from, or clears it with `assetId: null`. On a continue shot a picture is a hard cut,
 * so it asks first and only switches the cut once confirmed.
 */
export async function useShotPicture(opts: { ownerId: string; shotId: string; assetId: string | null; confirmHardCut?: boolean; repository: Repository; clock?: Clock }) {
  const { shot } = await ownedShot(opts.repository, opts.ownerId, opts.shotId);
  const now = iso((opts.clock ?? systemClock).now());
  if (opts.assetId === null) return opts.repository.updateShot(shot.id, { startFrom: takesPicture(shot) ? "blank" : "previous", startImageAssetId: null, updatedAt: now });
  const asset = await opts.repository.getAsset(opts.assetId);
  if (!asset || asset.ownerId !== opts.ownerId || asset.kind !== "image") throw invalidInput("That picture was not found.", "Pick another picture.");
  if (!takesPicture(shot) && !opts.confirmHardCut) throw conflict(SWITCH_TO_HARD_CUT, "Confirm to switch it to a hard cut.");
  return opts.repository.updateShot(shot.id, { cut: shot.index === 0 ? shot.cut : "hard", startFrom: "image", startImageAssetId: asset.id, updatedAt: now });
}

/**
 * Use one of a shot's clip versions: the take it was made with, a reshoot, or an improvement. The cut, continue shots and
 * HD all follow the take the shot uses. Only a finished take of this shot can be used.
 */
export async function useShotClip(opts: { ownerId: string; shotId: string; jobId: string; queue: import("@riff/core").JobQueue; repository: Repository; clock?: Clock }) {
  const { shot } = await ownedShot(opts.repository, opts.ownerId, opts.shotId);
  const job = await opts.queue.get(opts.jobId);
  const payload = (job?.payload ?? {}) as { shotId?: string | null; take?: { shotId?: string | null } };
  const ofShot = job?.kind === "video" ? payload.shotId === shot.id : job?.kind === "edit" ? payload.take?.shotId === shot.id : false;
  const generationId = (job?.result as { generationId?: string } | null)?.generationId;
  if (!job || job.ownerId !== opts.ownerId || !ofShot || job.status !== "succeeded" || !generationId) throw invalidInput("That version was not found.", "Choose a finished version of this shot.");
  return opts.repository.updateShot(shot.id, { latestGenerationId: generationId, updatedAt: iso((opts.clock ?? systemClock).now()) });
}

/**
 * One picture for every hard cut that has none yet, or for the chosen shots only (`shotIds`), which holds for the pictures
 * that follow too. When a person in those shots has no picture, their cast picture is made first and the shot pictures
 * follow when it is done, so every shot shows the same face and clothes.
 */
export async function enqueueMissingPictures(opts: PictureOpts & { projectId?: string; shotIds?: readonly string[]; castFirst?: boolean; placesFirst?: boolean; /** The draft video model takes a last frame. */ endsTakeLastFrame?: boolean }) {
  const project = await ensurePlannerProject({ ownerId: opts.ownerId, projectId: opts.projectId, repository: opts.repository, clock: opts.clock });
  const shots = await projectShots(opts.repository, project.id);
  assertFilmApproved(project, shots);
  // A shot whose picture is already being made is not asked for again.
  const going = new Set((await opts.queue.list({ ownerId: opts.ownerId, kind: ["image"], status: ["queued", "running"] }, { limit: 200 })).items.map((row) => (row.payload as import("@riff/core").ImagePayload).shotId).filter(Boolean));
  const only = opts.shotIds?.length ? new Set(opts.shotIds) : null;
  if (only && [...only].some((id) => !shots.some((shot) => shot.id === id))) throw invalidInput("A chosen shot was not found.", "Reload the page.");
  const chosen = (shot: Shot) => !only || only.has(shot.id);
  const missing = shots.filter((shot) => chosen(shot) && needsShotPicture(shot) && !going.has(shot.id));
  // With end pictures on, once every start picture is made, the shots that land on a pose get theirs.
  if (!missing.length && project.world.endPictures !== false && opts.endsTakeLastFrame) {
    const lastFrames = Object.assign({}, ...await Promise.all(shots.filter(comesInPartway).map((shot) => lastFrameBefore(opts.repository, shot, shots)))) as LastFrames;
    const ends = endPicturesDue(shots, { framesOnly: await framesOnlyShots(opts, shots, project.world), lastFrames }).filter((shot) => chosen(shot) && !going.has(shot.id));
    if (ends.length) { const jobs = []; for (const shot of ends) jobs.push(await enqueueEndPicture({ ...opts, shotId: shot.id })); return jobs; }
  }
  if (!missing.length) throw invalidInput(only ? "Every chosen shot has its picture." : "Every hard cut has a picture.", "");
  if (opts.castFirst !== false) {
    // Blocked shots picture no people, so everyone their layouts put on screen gets a cast picture first.
    const layouts = await castForLayouts(opts, project, missing);
    const wanted = new Set([...missing.flatMap((shot) => (shot.spec?.subjects ?? []).flatMap((subject) => (subject.castId ? [subject.castId] : []))), ...layouts.ids]);
    const people = castWithoutPictures(layouts.project.world.memory?.cast ?? []).filter((item) => wanted.has(item.id));
    if (people.length) return enqueueCastSheets({ ...opts, projectId: project.id, castIds: people.map((item) => item.id), thenPictures: true, shotIds: opts.shotIds });
  }
  // The first shot of each place that has no picture goes first; the rest of that place follow once those are done
  // (continueAfterPlaceLeads), so they are made from the same picture of the place and the scene holds together.
  // A shot whose place another shot already pictures goes now, made from that picture: it is waiting for nothing (it was
  // never started before, so Make pictures did nothing and said nothing).
  // A script's scenes with no named place are each their own place, so none of them waits for another's picture.
  const apart = scenesApart(project, shots);
  const at = (shot: Shot) => placeOf(shot) || (apart ? `scene:${shot.id}` : "");
  const pictured = (shot: Shot) => shots.some((row) => row.id !== shot.id && takesPicture(row) && row.startImageAssetId && !missing.some((m) => m.id === row.id) && at(row) === at(shot));
  const leads = opts.placesFirst === false ? missing : missing.filter((shot, i) => pictured(shot) || !missing.slice(0, i).some((row) => at(row) === at(shot) && !pictured(row)));
  // People with no picture of their own are invented by the first picture made and copied by every later one (the people
  // anchor). First pictures of several places made at the same time each invented their own: one presenter became three.
  // So while the plan has no picture yet, only the first such shot goes now and the others follow from it.
  let first = leads;
  if (opts.placesFirst !== false && leads.length > 1 && !shots.some((row) => takesPicture(row) && row.startImageAssetId)) {
    const loose: Shot[] = [];
    for (const shot of leads) if (!isBlockedShot(shot) && !(await sendsPersonPicture(opts.repository, opts.ownerId, shot, project.id))) loose.push(shot);
    if (loose.length > 1) first = leads.filter((shot) => !loose.includes(shot) || shot === loose[0]);
  }
  const waiting = first.length < missing.length;
  const jobs = [];
  for (const shot of first) jobs.push(await enqueueShotPicture({ ...opts, shotId: shot.id, ...(waiting ? { placeLead: true, setShots: opts.shotIds } : {}) }));
  return jobs;
}

/** After the first pictures of each place are done (made or not), the other shots are pictured from them. */
export async function continueAfterPlaceLeads(opts: PictureOpts & { job: import("@riff/core").Job }): Promise<boolean> {
  const tag = (opts.job.payload as import("@riff/core").ImagePayload).placeLead;
  if (opts.job.kind !== "image" || !tag || !["succeeded", "failed", "cancelled"].includes(opts.job.status)) return false;
  const active = await opts.queue.list({ ownerId: opts.ownerId, kind: ["image"], status: ["queued", "running"] }, { limit: 200 });
  if (active.items.some((row) => (row.payload as import("@riff/core").ImagePayload).placeLead?.projectId === tag.projectId)) return false;
  try {
    await enqueueMissingPictures({ ...opts, groupId: opts.job.groupId || opts.groupId, projectId: tag.projectId, shotIds: tag.shotIds, castFirst: false, placesFirst: false });
    return true;
  } catch { return false; }
}

/**
 * After the last cast picture of a Make pictures set finishes (made or not), the shot pictures start. A person whose
 * picture failed is pictured from words and the nearest shot picture, so the set never stops.
 */
/** Projects whose shot pictures are being started after their cast sheets: two sheets finishing together start them once. */
const continuing = new Set<string>();
export async function continueAfterCastSheets(opts: PictureOpts & { job: import("@riff/core").Job }): Promise<boolean> {
  const tag = (opts.job.payload as import("@riff/core").ImagePayload).castSheet;
  if (opts.job.kind !== "image" || !tag || tag.then !== "pictures" || !["succeeded", "failed", "cancelled"].includes(opts.job.status)) return false;
  if (continuing.has(tag.projectId)) return false;
  continuing.add(tag.projectId);
  try {
    const active = await opts.queue.list({ ownerId: opts.ownerId, kind: ["image"], status: ["queued", "running"] }, { limit: 200 });
    if (active.items.some((row) => (row.payload as import("@riff/core").ImagePayload).castSheet?.projectId === tag.projectId)) return false;
    await enqueueMissingPictures({ ...opts, groupId: opts.job.groupId || opts.groupId, projectId: tag.projectId, shotIds: tag.shotIds, castFirst: false });
    return true;
  } catch { return false; } finally { continuing.delete(tag.projectId); }
}

export const END_PICTURE_LINE = "Keep every person, the place, the light and the camera exactly as in the picture; change only their pose and positions to how the shot ends.";
/** The same for an end picture someone asks for on a shot whose camera moves. */
const endAfterMove = (motion: string) => `Keep every person, the place and the light exactly as in the picture; change their pose and positions to how the shot ends, seen from where the camera has come to by then${motion ? ` (${motion})` : ""}.`;

/** The last frame of the clip a shot carries on from, once that clip is made. */
async function lastFrameBefore(repository: Repository, shot: Shot, shots: readonly Shot[]): Promise<LastFrames> {
  const before = takesPicture(shot) ? undefined : shots.find((row) => row.index === shot.index - 1);
  const made = before?.latestGenerationId ? await repository.getGeneration(before.latestGenerationId) : null;
  const last = (made?.params as { lastAssetId?: unknown } | undefined)?.lastAssetId;
  return before && typeof last === "string" && last ? { [before.id]: last } : {};
}

/** An end picture made from the frame the shot opens on: the same moment, at its end. It is only ever used as a last frame. */
export async function enqueueEndPicture(opts: PictureOpts & { shotId: string }) {
  const { shot, project, shots } = await ownedShot(opts.repository, opts.ownerId, opts.shotId);
  const lastFrames = await lastFrameBefore(opts.repository, shot, shots);
  const wait = endPictureWait(shot, shots, lastFrames);
  const first = firstFrameOf(shot, shots, lastFrames);
  if (wait || !("assetId" in first)) throw invalidInput(wait ?? "Make the shot's picture first.", shot.spec?.blocking ? "Turn blocking off to give it an end picture." : "The end picture is made from the frame the shot opens on.");
  const end = endStateOf(shot);
  // People who come into frame during the shot are not in the picture this one is made from, so it is sent their own
  // pictures: made from the start picture alone, the end of a shot three people drop into had three strangers in it,
  // and its clip had nothing that said who arrives or how many (it drew a fourth figure, and one person twice).
  const cast = project.world.memory?.cast ?? [];
  const entering = new Set((shot.spec?.subjects ?? []).flatMap((subject) => (subject.enters && subject.castId ? [subject.castId] : [])));
  const late = cast.filter((item) => PEOPLE.has(item.kind) && entering.has(item.id));
  const arrived = late.length ? shot.references.filter((use) => late.some((item) => (use.source.type === "avatar" && use.source.id === item.sourceId) || item.references.some((ref) => ref.source.type === use.source.type && ref.source.id === use.source.id))) : [];
  const names = late.map((item) => item.name);
  const arrivedLine = late.length ? ` By the end ${names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)} have` : `${names[0]} has`} come into frame: draw each exactly as in their attached picture, once and whole. The attached picture of the place is this shot's own first frame: keep its camera position, framing and distance exactly, and draw them inside it at the size that distance gives.` : "";
  // By the end of a shot people come into, everyone it lists is there unless its ending says someone is off screen, so
  // they can be counted: uncounted, an end picture with a fourth figure nobody had asked for passed its check.
  const listedHere = new Set((shot.spec?.subjects ?? []).flatMap((subject) => (subject.castId ? [subject.castId] : [])));
  const there = late.length ? cast.filter((item) => PEOPLE.has(item.kind) && listedHere.has(item.id) && inPicture(end, item.name, true, cast.map((row) => row.name)) === "full").length : 0;
  // "the others", "the three" and "the rest" speak of the cast here, not of people the cast does not list.
  const people = late.length ? headCount(end.replace(/\bthe (?:others?|other (?:two|three|four|five)|two|three|four|five|rest)\b/gi, "them"), there, 0, cast.filter((item) => PEOPLE.has(item.kind) && listedHere.has(item.id)).map(knownAs)) : null;
  // Whoever has changed by the end is no longer as the picture this one is made from has them, or as their own picture does.
  const turned = turnedIn(shot.spec), byThen = [...changedIn(shot.spec).filter((row) => !turned.some((one) => one.label === row.label)), ...turned];
  const looksLine = `${turned.map(({ label, look }) => ` Only ${label} has changed by then, all but the face: ${look}.`).join("")}${byThen.filter((row) => !turned.includes(row)).map(({ label, look }) => ` ${label}: ${look}.`).join("")}`;
  return enqueueImageJob({
    ownerId: opts.ownerId,
    body: {
      prompt: `The same shot at its end: ${end}. ${cameraStays(shot.cameraPresetId, shotAsWritten(shot).spec?.camera?.motion) ? END_PICTURE_LINE : endAfterMove(shotAsWritten(shot).spec?.camera?.motion ?? "")}${arrivedLine}${looksLine} ${NO_TEXT_LINE}`,
      // How many people there are can change by the end of a shot, so only the rules about things are said; people who
      // arrive are each drawn once, apart, as their pictures show them.
      rules: [...(late.length ? [headCountLine(people), ...(there > 1 ? [PEOPLE_APART_LINE] : []), ...(turnsIn(shot.spec) || changedIn(shot.spec).length ? [] : [LOOK_LOCK_LINE])] : []), ...pictureBrief(shot, project).rules.filter((line) => THING_RULES.has(line))], check: { kind: "shot", people, ...(byThen.length ? { changed: byThen } : {}) }, ...looksSpec(byThen),
      useAs: "edit", shotPicture: "end", n: 1, aspectRatio: project.aspectRatio,
      ...(project.aspectSource === "user" ? { strictOutput: true } : {}),
      projectId: project.id, shotId: shot.id, references: [{ source: { type: "asset", id: first.assetId }, role: "scene", strength: 1 }, ...arrived], retry: true, groupId: opts.groupId,
    },
    queue: opts.queue, settings: opts.settings, secrets: opts.secrets, repository: opts.repository, hash: opts.hash, clock: opts.clock,
  });
}

/** The draft video model's schema has a last-frame field, so an end picture can be sent. False when it cannot be read. */
export async function draftTakesLastFrame(opts: { settings: SettingsStore; secrets: SecretBox; /** The model the shots are routed to (`provider:id`), when known: it is the one that gets the end picture. */ model?: string | null }): Promise<boolean> {
  try {
    const roles = opts.model ? { ...opts.settings.getModelRoles(), videoPreview: opts.model } : opts.settings.getModelRoles();
    const { client, pick } = clientForRole({ roles, role: "videoPreview", getKey: (kind) => opts.secrets.getText(kind) });
    const props = inputProps((await loadRoleModel(client, pick)).schema);
    return END_FRAME_KEYS.some((key) => key in props);
  } catch {
    return false;
  }
}

/**
 * The models a film is made on, chosen beside Let it rip; null follows the person's default again. Only a model offered here for
 * that work is kept. `everyShot` also takes back the models single shots were given, so the whole film is on this one.
 */
export async function setFilmModels(opts: { ownerId: string; projectId?: string; models: unknown; everyShot?: boolean; settings: SettingsStore; repository: Repository; clock?: Clock }) {
  const project = await ensurePlannerProject({ ownerId: opts.ownerId, projectId: opts.projectId, repository: opts.repository, clock: opts.clock });
  const models = parseFilmModels(opts.models);
  const roster = opts.settings.getOfferedRoster();
  if (models?.clips) assertRosterAllows(roster, "videoPreview", overrideRoleValue(models.clips));
  if (models?.pictures) assertRosterAllows(roster, "image", overrideRoleValue(models.pictures));
  const now = iso((opts.clock ?? systemClock).now());
  if (opts.everyShot) for (const shot of await projectShots(opts.repository, project.id)) if (shot.spec?.model) await opts.repository.updateShot(shot.id, { specPart: { model: null }, updatedAt: now });
  const { models: _was, ...rest } = project.world;
  return opts.repository.saveProject({ ...project, world: { ...rest, ...(models ? { models } : {}) }, updatedAt: now });
}

/** End pictures on or off for the short, switched where their price is shown. On unless turned off. */
export async function setEndPictures(opts: { ownerId: string; projectId?: string; on: unknown; repository: Repository; clock?: Clock }) {
  const project = await ensurePlannerProject({ ownerId: opts.ownerId, projectId: opts.projectId, repository: opts.repository, clock: opts.clock });
  const { endPictures: _was, ...rest } = project.world;
  return opts.repository.saveProject({ ...project, world: { ...rest, ...(opts.on === false ? { endPictures: false as const } : {}) }, updatedAt: iso((opts.clock ?? systemClock).now()) });
}
