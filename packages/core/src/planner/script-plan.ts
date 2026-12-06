import { PLANNER_MAX_SHOTS, plannerCameraIds, plannerSystem, type PlannedShot } from "./parse.js";
import type { PlanFieldRoom } from "./room.js";
import { fitDurationToModel } from "./fit.js";
import type { ScriptScene } from "./script.js";

export type DurationLimits = { min: number | null; max: number | null; durations: readonly number[] };

const list = (values: readonly number[]) => new Intl.ListFormat("en-GB", { type: "disjunction" }).format(values.map(String));

/** Said after what the script asked and what the model makes: the scene was changed so it can be made, and the person may leave it or change it. */
const patched = (sec: number) => ` Set to ${sec} s so it can be made. Carry on, or change the scene yourself.`;

/**
 * Fits a written duration to what the video model can make (the model the shot is routed to). The scene is changed so the
 * short can be generated as it is, and the note says what the script asked, what the model makes, what the scene was set
 * to, and that the choice is still the person's.
 */
export function fitDuration(sec: number, limits: DurationLimits | null): { durationSec: number; note: string | null } {
  if (!limits) return { durationSec: sec, note: null };
  if (limits.durations.length) {
    if (limits.durations.includes(sec)) return { durationSec: sec, note: null };
    const nearest = [...limits.durations].sort((a, b) => Math.abs(a - sec) - Math.abs(b - sec) || b - a)[0]!;
    return { durationSec: nearest, note: `Script asks ${sec} s. This model makes ${list(limits.durations)} s.${patched(nearest)}` };
  }
  if (limits.min !== null && sec < limits.min) return { durationSec: limits.min, note: `Script asks ${sec} s. This model makes ${limits.min} s or more.${patched(limits.min)}` };
  if (limits.max !== null && sec > limits.max) return { durationSec: limits.max, note: `Script asks ${sec} s. This model makes up to ${limits.max} s.${patched(limits.max)}` };
  return { durationSec: sec, note: null };
}

function sceneList(scenes: readonly ScriptScene[]): string {
  return JSON.stringify(scenes.map((scene, i) => ({
    scene: i + 1,
    text: scene.text,
    ...(scene.durationSec !== null ? { durationSec: scene.durationSec } : {}),
    ...(scene.camera ? { camera: scene.camera } : {}),
    ...(scene.endState ? { endState: scene.endState } : {}),
    ...(scene.cut ? { cut: scene.cut } : {}),
  })));
}

/** The script is already split: the model only fills the fields a scene leaves blank. */
export function scriptPlanPrompt(scenes: readonly ScriptScene[], extras: readonly string[], cameraIds: readonly string[] = plannerCameraIds(), repair = false, sizes?: PlanFieldRoom): string {
  const count = Math.min(scenes.length, PLANNER_MAX_SHOTS);
  return [
    plannerSystem(cameraIds, undefined, sizes),
    ...(repair ? ["Previous output was unreadable. Return JSON only."] : []),
    "",
    `This is a script already split into ${count} scenes. Return exactly ${count} shots in the same order, one per scene.`,
    'Do not copy the scene text: set each prompt to just the scene number ("1", "2", ...). The app keeps the original text. Keep any durationSec, endState and cut a scene gives.',
    "Fill only what a scene leaves out: cameraPreset (from its camera note when it has one), mood, lighting, framing, lens, cut, and durationSec when none is given. Always set motion: one short sentence on what moves and how, in order, from the opening pose to the end, using only what the scene says or clearly implies.",
    "Always set beats: every separate action the scene describes, in the order it happens, one subject doing one thing per beat, in the scene's own terms. Always set openState: the first frame of the scene before any of those actions has happened: the place and its light as the scene gives them, who is in frame and where, and each one's starting pose; nothing that happens later. Always set openPeople with it: the names of who is in that first frame, an empty array when nobody is in frame yet (people who drop in, walk in or are revealed during the scene are not in it; then openState shows no person, figure or silhouette at all, however small or far). When a scene gives no durationSec, allow about 1.5 seconds for each beat.",
    "Always fill places, even when the script never moves: each distinct place it is set in, once, with a short name, one setting phrase a camera can see and its light, and set location on every shot to one of those names (never leave location empty). Two scenes set in the same room share one place name; a scene somewhere new, or in the same room at another time of day, gets its own.",
    'Also return "things":[{"name":"","look":""}]: every object, vehicle, building, machine or creature the scenes name that is not one of the cast, nor something a cast member wears, carries or is built with, and that the action turns on or that is seen in more than one scene. name is the shortest name the scenes call it by (one or two words); look is one line a camera can see (its size, shape, material and colour, and what sets it apart from the cast and from the other things), the same for the whole film. Leave it empty when there is none.',
    `Scenes: ${sceneList(scenes.slice(0, count))}`,
    ...extras,
  ].join("\n");
}

/**
 * One shot per scene. The scene's text, timing, end state and written cut always win; the reply only fills blanks.
 * A reply that changed the prompt is ignored for the prompt, and a missing reply still gives one shot per scene.
 */
export function mergeScriptPlan(scenes: readonly ScriptScene[], reply: readonly PlannedShot[], limits: DurationLimits | null): { shots: PlannedShot[]; notes: (string | null)[]; truncated: boolean } {
  const kept = scenes.slice(0, PLANNER_MAX_SHOTS);
  const notes: (string | null)[] = [];
  const shots = kept.map((scene, i): PlannedShot => {
    const model = reply[i];
    const written = scene.durationSec;
    // A length the scene does not give is the model's guess, made at a length the video model takes.
    const guess = model?.durationSec ?? 4;
    const fit = written !== null ? fitDuration(written, limits) : { durationSec: limits ? fitDurationToModel(guess, limits) : guess, note: null };
    notes.push(fit.note);
    const endState = scene.endState || model?.endState || "";
    return {
      prompt: scene.text,
      durationSec: fit.durationSec,
      cameraPreset: model?.cameraPreset ?? null,
      mood: model?.mood ?? "",
      lighting: model?.lighting ?? "",
      // With no answer for a scene the join is a hard cut: a continue starts from the last frame of the scene before, which only
      // works when the camera carries straight on, and nothing says it does.
      cut: scene.cut ?? model?.cut ?? "hard",
      references: model?.references ?? [],
      ...(model?.framing ? { framing: model.framing } : {}),
      ...(model?.shotType ? { shotType: model.shotType } : {}),
      ...(model?.lens ? { lens: model.lens } : {}),
      ...(model?.blocking ? { blocking: model.blocking } : {}),
      ...(model?.motion ? { motion: model.motion } : {}),
      ...(endState ? { endState } : {}),
      ...(model?.openState ? { openState: model.openState } : {}),
      ...(model?.openPeople ? { openPeople: model.openPeople } : {}),
      ...(model?.beats?.length ? { beats: model.beats } : {}),
      ...(model?.cast?.length ? { cast: model.cast } : {}),
      ...(model?.scene !== undefined ? { scene: model.scene } : {}),
      ...(model?.place ? { place: model.place } : {}),
      // Which of the plan's places the scene is set in, so only scenes of one place are pictured as one place.
      ...(model?.location ? { location: model.location } : {}),
    };
  });
  return { shots, notes, truncated: scenes.length > PLANNER_MAX_SHOTS };
}

/** `0:12`, for the Idea summary. */
export function clockLabel(sec: number): string {
  const whole = Math.round(sec);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

const BLOCK_PROMPT_MAX = 1500;

/** Long writing with no markers: the model only says where each shot starts. The app keeps the wording. */
export function textPlanPrompt(blocks: readonly string[], extras: readonly string[], cameraIds: readonly string[] = plannerCameraIds(), repair = false): string {
  return [
    plannerSystem(cameraIds),
    ...(repair ? ["Previous output was unreadable. Return JSON only."] : []),
    "",
    `This text is already split into ${blocks.length} numbered paragraphs. Group them, in order, into shots: at most ${PLANNER_MAX_SHOTS}, and fewer when paragraphs belong together.`,
    'For each shot set paragraph to the number of the first paragraph it covers (the first shot starts at 1, numbers only go up) and prompt to just the shot number ("1", "2", ...). Do not copy any text. Fill the other fields from what the paragraphs say, including motion: what moves and how, in order, from the opening pose to the end.',
    "Also set visual for each shot: one or two sentences a camera can film, in the present tense, saying who is seen, what they do and where. Turn thoughts, memories and feelings into what a face, a body or a place shows; use only what the paragraphs say or clearly imply.",
    ...blocks.map((block, i) => `[${i + 1}] ${block.length > BLOCK_PROMPT_MAX ? `${block.slice(0, BLOCK_PROMPT_MAX)}…` : block}`),
    ...extras,
  ].join("\n");
}

/**
 * Shots built from the writer's own paragraphs. Each shot takes its paragraph and every one up to the next shot's start, word for word.
 * An unusable reply (no starts, starts that go backwards or past the end) groups the paragraphs evenly instead.
 */
export function mergeTextPlan(blocks: readonly string[], reply: readonly PlannedShot[]): { shots: PlannedShot[]; truncated: boolean; evenSplit: boolean } {
  const n = blocks.length;
  const starts = reply.map((shot) => shot.paragraph);
  const ok = reply.length > 0 && starts[0] === 1 && starts.every((value, i) => typeof value === "number" && value <= n && (i === 0 || value > (starts[i - 1] as number)));
  const count = ok ? Math.min(reply.length, PLANNER_MAX_SHOTS) : Math.min(n, PLANNER_MAX_SHOTS);
  const from = ok ? (starts.slice(0, count) as number[]) : Array.from({ length: count }, (_, i) => Math.floor((i * n) / count) + 1);
  const shots = from.map((first, i): PlannedShot => {
    const last = i + 1 < from.length ? from[i + 1]! - 1 : n;
    const model = ok ? reply[i] : undefined;
    // Prose says what someone remembers or feels; a video model needs what is seen. The filmable line goes first, and the
    // writer's own paragraphs follow word for word, so nothing they wrote is lost.
    const words = blocks.slice(first - 1, last).join("\n\n");
    return {
      prompt: model?.visual ? `${model.visual}\n${words}` : words,
      durationSec: model?.durationSec ?? 4,
      cameraPreset: model?.cameraPreset ?? null,
      mood: model?.mood ?? "",
      lighting: model?.lighting ?? "",
      cut: model?.cut ?? "hard",
      references: [],
      ...(model?.framing ? { framing: model.framing } : {}),
      ...(model?.shotType ? { shotType: model.shotType } : {}),
      ...(model?.lens ? { lens: model.lens } : {}),
      ...(model?.blocking ? { blocking: model.blocking } : {}),
      ...(model?.motion ? { motion: model.motion } : {}),
      ...(model?.endState ? { endState: model.endState } : {}),
      ...(model?.cast?.length ? { cast: model.cast } : {}),
      ...(model?.scene !== undefined ? { scene: model.scene } : {}),
      ...(model?.place ? { place: model.place } : {}),
    };
  });
  return { shots, truncated: !ok && n > PLANNER_MAX_SHOTS || ok && reply.length > PLANNER_MAX_SHOTS, evenSplit: !ok };
}
