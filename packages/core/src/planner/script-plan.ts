import { samePerson } from "./people.js";
import { fewerAngles, anglesNeed, saySeconds, timedAngles, withLinesPlaced, type AngleTiming } from "./angles.js";
import { carriesOver, angleTiming, craftOfPlan, inViews } from "./craft.js";
import { plannerCameraIds, type PlanLimits, type PlannedShot, type PlanStyle } from "./parse.js";
import { planFieldRoom, type PlanFieldRoom } from "./room.js";
import { fitDurationToModel } from "./fit.js";
import { scriptLineSeconds, type LineTiming } from "./line-time.js";
import { usualLengthLine } from "./film-length.js";
import { partsText, scriptLines, scriptParts, type ScriptPart, type ScriptScene } from "./script.js";
import { filled as numbersIn, storyboardSystem } from "./storyboard.js";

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

/** The shortest clip the video model makes, or null when it lists none. */
const shortestShot = (limits: DurationLimits | null): number | null => (limits?.durations.length ? Math.min(...limits.durations) : limits?.min ?? null);

/** The most shots a scene can be: one where the writer made it one, as many as its written time holds, else as many as it takes. */
function mostShots(scene: ScriptScene, limits: DurationLimits | null): number {
  if (scene.single) return 1;
  const shortest = shortestShot(limits);
  return scene.durationSec !== null && shortest ? Math.max(1, Math.floor(scene.durationSec / shortest)) : Number.POSITIVE_INFINITY;
}

/** What the planner is told beside the script itself: the film's kind and style, and the video model it is made with. */
export type ScriptAsk = PlanStyle & { limits?: PlanLimits | null; sizes?: PlanFieldRoom; /** What the writer says about the whole film, above its first scene. */ note?: string; /** The pace of the film's own voices, once one is known. */ pace?: number | null };

/** How many angles a timed scene has room for. In a run of movement one is never enough; in a quieter kind it may be. */
const roomFor = (angles: number, fast: boolean): string => (angles > 1 || fast ? `about ${Math.max(1, angles)} angles` : "one angle, or two at most");

/** How many angles after its own a line runs on over, so its speaker is on screen for one angle of it at most: about two seconds, or as long as an angle lasts in a slower kind. */
const runsOver = (say: number, angleSec: number): number => Math.max(0, Math.ceil((say - 0.2) / Math.max(2, angleSec)) - 1);

/**
 * The parts of a text by number. For a film cut between angles, one that is spoken says how long that takes, and over how many
 * angles: told once for the whole film to cut away from whoever speaks, a planner held one view for the whole of a long line.
 */
const numbered = (parts: readonly ScriptPart[], from = 0, timing: AngleTiming | null = null, /** About how long an angle is, where the film is cut between them. */ angleSec: number | null = null) => parts.map((part, i) => {
  const say = timing ? saySeconds(scriptLines(part.text).map((row) => row.line), timing.pace) : 0, over = angleSec ? runsOver(say, angleSec) : 0;
  return `  [${from + i + 1}] ${say ? `(${say.toFixed(1)} s to say${over ? `: starts in one angle and runs on over the next ${over > 1 ? over : "one"}` : ""}) ` : ""}${part.text}`;
}).join("\n");

function sceneBlock(scene: ScriptScene, i: number, limits: DurationLimits | null, timing: AngleTiming | null, /** About how long an angle is, where a scene is one run of them. */ angleSec: number | null = null, /** Its film's shots may carry on from one another. */ carry = false): string {
  const most = mostShots(scene, limits);
  const rules = [
    angleSec ? "" : most === 1 ? "one shot, as the writer made it: one view that holds all of it, as close as that allows" : Number.isFinite(most) ? `at most ${most} shots` : "",
    angleSec && scene.view && !timing?.fast ? "one angle for all of it, as its writer made it one shot" : "",
    scene.durationSec !== null ? `${scene.durationSec} seconds in all${angleSec ? (scene.view && !timing?.fast ? "" : `, room for ${roomFor(Math.round(scene.durationSec / angleSec), timing?.fast === true)}`) : most === 1 ? "" : ", which its shots add up to"}` : "",
    carry && scene.goesOn ? "runs straight on from the scene before, with no time between" : scene.cut ? "starts on a hard cut" : "",
  ].filter(Boolean);
  return [`Scene ${i + 1}${scene.part ? `, the ${scene.part}` : ""}${rules.length ? ` (${rules.join("; ")})` : ""}`, numbered(scriptParts(scene.text), 0, timing, angleSec), scene.endState ? `  Its last shot ends with: ${scene.endState}` : ""].filter(Boolean).join("\n");
}

/** Said where the writer quotes a line and names nobody beside it, as people do in a script for their own video. */
const WHO_SAYS = "Some quoted lines have no name beside them. In dialogue, give each one that is spoken to whoever says it.";
const namesNobody = (text: string): boolean => scriptLines(text).some((row) => !row.who);

const REPAIR = ["Previous output was unreadable. Return JSON only."];

/**
 * A pasted script: its words and its order are the writer's, and how it is filmed is the planner's. Each scene is given in
 * numbered parts, and each shot says which of them it shows, so a shot never copies a word of the script and nothing the
 * writer wrote is lost.
 */
export function scriptPlanPrompt(scenes: readonly ScriptScene[], extras: readonly string[], cameraIds: readonly string[] = plannerCameraIds(), repair = false, ask: ScriptAsk = {}): string {
  const limits = ask.limits ? { min: ask.limits.min, max: ask.limits.max, durations: ask.limits.durations ?? [] } : null;
  const one = scenes.every((scene) => mostShots(scene, limits) === 1);
  const asViews = scenes.every((scene) => scene.view), kind = craftOfPlan(ask, ask.limits);
  const craft = kind && asViews ? inViews(kind) : kind;
  return [
    storyboardSystem({ ...ask, source: "script", cameras: cameraIds, fields: ask.sizes ?? planFieldRoom(null), limits: ask.limits ?? null, asViews }),
    ...(repair ? REPAIR : []),
    ...extras,
    ...(ask.note?.trim() ? [`WHAT THE WRITER SAYS ABOUT THE FILM\n${ask.note.trim()}`] : []),
    [
      `THE SCRIPT, ${scenes.length} scene${scenes.length === 1 ? "" : "s"}, each in numbered parts`,
      one
        ? "Return one shot for each scene, in order."
        : craft && craft.angles > 1
        ? `Shoot the scenes in order. A scene is one shot, a ${craft.noun[0]} that shows all its parts in their order, one or more to an angle. A scene ${[`longer than about ${craft.runSec} seconds`, ...craft.shot.splitIf.map((when) => numbersIn(when, craft))].join(", ").replace(/, (?=[^,]*$)/, ", or ")}, is two. Show every part. Keep any time, cut and ending a scene gives.`
        : "Shoot the scenes in order. A scene with one moment is one shot. A scene where several things happen, several people act or two people talk is several shots, each with its own part of it. Show every part in at least one shot. Keep any time, cut and ending a scene gives.",
      ...(scenes.some((scene) => namesNobody(scene.text)) ? [WHO_SAYS] : []),
      ...(ask.limits?.film || scenes.some((scene) => scene.durationSec !== null) ? [] : [usualLengthLine(ask.format)].filter(Boolean)),
      ...scenes.map((scene, i) => sceneBlock(scene, i, limits, craft && angleTiming(craft, ask.pace), craft && craft.angles > 1 ? craft.angleSec : null, craft !== null && carriesOver(craft))),
    ].join("\n"),
  ].join("\n\n");
}

/** One shot of a scene: the parts it shows and what the planner wrote for it. */
type Row = { parts: number[]; model?: PlannedShot };

const norm = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** A part that is only someone's line: a shot of it alone still needs a word on what is seen. */
const onlySpoken = (part: ScriptPart | undefined): boolean => {
  if (!part) return false;
  const lines = scriptLines(part.text);
  return lines.length > 0 && norm(lines.reduce((text, row) => text.replace(row.line, " "), part.text)).split(" ").filter(Boolean).length <= Math.max(1, ...lines.map((row) => norm(row.who).split(" ").length));
};

/** Two rows the planner wrote as one shot: it opens as the first does, ends as the last does, and everything between happens. */
function folded(first: Row, second: Row): Row {
  const a = first.model, b = second.model;
  // Whoever turns in either, or is already another way where the second would have opened, turns while the one shot runs, into
  // what the later of the two leaves them as.
  const opened = (b?.changed ?? []).filter((row) => a?.changed?.find((was) => samePerson(was.name, row.name))?.look !== row.look);
  const turns = [...(a?.turns ?? []), ...opened, ...(b?.turns ?? [])].filter((row, i, all) => !all.slice(i + 1).some((later) => samePerson(later.name, row.name)));
  const model = a && b ? {
    ...a, durationSec: a.durationSec + b.durationSec, beats: [...(a.beats ?? []), ...(b.beats ?? [])], ...(a.angles || b.angles ? { angles: [...(a.angles ?? []), ...(b.angles ?? [])] } : {}), cast: [...new Set([...(a.cast ?? []), ...(b.cast ?? [])])],
    ...(b.endState ? { endState: b.endState } : {}), ...(a.dialogue || b.dialogue ? { dialogue: [...(a.dialogue ?? []), ...(b.dialogue ?? [])] } : {}), ...(turns.length ? { turns } : {}),
  } : a ?? b;
  return { parts: [...new Set([...first.parts, ...second.parts])].sort((x, y) => x - y), ...(model ? { model } : {}) };
}

/**
 * The shots of one scene, from what the planner returned for it. Every part of the scene is in at least one of them, in the
 * writer's order, and there are never more than the scene can hold. With nothing returned the scene is one shot.
 */
function sceneRows(scene: ScriptScene, count: number, reply: readonly PlannedShot[], limits: DurationLimits | null): Row[] {
  const all = Array.from({ length: count }, (_v, i) => i + 1);
  let rows: Row[] = reply.map((model) => ({ model, parts: (model.from?.parts ?? []).filter((n) => n <= count) }));
  // A shot that names no part has nothing of the writer's to show, unless it is the scene's only one.
  if (rows.length > 1) rows = rows.filter((row) => row.parts.length);
  while (rows.length > 1 && rows.length > mostShots(scene, limits)) rows = [...rows.slice(0, -2), folded(rows[rows.length - 2]!, rows[rows.length - 1]!)];
  if (rows.length <= 1) return [{ parts: all, ...(rows[0]?.model ?? reply[0] ? { model: rows[0]?.model ?? reply[0]! } : {}) }];
  rows = rows.map((row, i) => ({ row, i })).sort((a, b) => a.row.parts[0]! - b.row.parts[0]! || a.i - b.i).map(({ row }) => row);
  // A part nobody shows goes with the shot that shows what comes just before it.
  for (const n of all) if (!rows.some((row) => row.parts.includes(n))) {
    const at = Math.max(0, rows.reduce((last, row, i) => (row.parts.some((part) => part < n) ? i : last), 0));
    rows[at] = { ...rows[at]!, parts: [...rows[at]!.parts, n].sort((a, b) => a - b) };
  }
  return rows;
}

/** The words of each of a scene's shots, and the lines spoken in it. */
function wordsOf(parts: readonly ScriptPart[], rows: readonly Row[]): Array<{ text: string; lines: Array<{ who: string; line: string }> } | null> {
  const holders = (n: number) => rows.filter((row) => row.parts.includes(n));
  const view = (row: Row) => row.model?.visual?.trim() ?? "";
  // A part several shots share: each shows its own piece of it, in the planner's one sentence, and the writer's whole
  // sentence goes to none of them, or every one would play all of it. Where one has no sentence, it gets the writer's.
  const owner = new Map<number, Row | null>(parts.map((_part, i) => { const held = holders(i + 1); return [i + 1, held.length > 1 ? held.find((row) => !view(row)) ?? null : held[0] ?? null]; }));
  const spoken = new Map<Row, Array<{ who: string; line: string }>>();
  parts.forEach((part, i) => {
    if (owner.get(i + 1) !== null) return;
    // A line inside a shared part is said once: in the shot the planner put it in, else in the last that shows the part.
    for (const row of scriptLines(part.text)) {
      const held = holders(i + 1);
      const by = held.find((shot) => shot.model?.dialogue?.some((said) => norm(said.line) === norm(row.line))) ?? held[held.length - 1];
      if (by) spoken.set(by, [...(spoken.get(by) ?? []), row]);
    }
  });
  return rows.map((row) => {
    const own = row.parts.filter((n) => owner.get(n) === row);
    const words = partsText(parts, own);
    // The planner's sentence stands where the writer's words are only speech, or are shared out: beside the writer's own
    // sentence it would tell the clip the same thing twice.
    const seen = view(row) && own.every((n) => onlySpoken(parts[n - 1])) ? view(row) : "";
    if (!words && !seen) return null;
    return { text: [seen, words].filter(Boolean).join("\n"), lines: [...scriptLines(words), ...(spoken.get(row) ?? [])] };
  });
}

/** One line, or a piece of it: a planner may give a long one back sentence by sentence. */
const samePiece = (a: string, b: string): boolean => { const [x, y] = [norm(a), norm(b)].sort((p, q) => p.length - q.length) as [string, string]; return x === y || (x.includes(" ") && ` ${y} `.includes(` ${x} `)); };

/**
 * The lines of a shot with who says each and how. The words are always the writer's. Where the writer names nobody, as in a
 * creator's own script, it is whoever the planner gave the line to, or a part of it: with no speaker it went to the clip as a
 * bare quotation, in nobody's voice. A line the planner passed over is still said, by whoever else speaks in the shot or is
 * alone in it. Only words quoted inside a sentence that nobody was given (a sign, a title) are not a line.
 */
function spokenBy(lines: ReadonlyArray<{ who: string; line: string }>, model: PlannedShot | undefined, words: string): Array<{ who: string; line: string; delivery?: string }> {
  const speakers = [...new Set((model?.dialogue ?? []).map((row) => row.who.trim()).filter(Boolean))];
  const only = speakers.length === 1 ? speakers[0]! : !speakers.length && model?.cast?.length === 1 ? model.cast[0]! : "";
  const found = lines.map((row) => {
    const said = model?.dialogue?.find((other) => samePiece(other.line, row.line)), given = model?.angles?.some((angle) => angle.says?.some((piece) => samePiece(piece, row.line)));
    const at = words.indexOf(row.line), before = words.slice(0, Math.max(0, at)).replace(/["“]\s*$/, ""), alone = /(?:^|\n|[.!?…:]["”]?)\s*$/.test(before);
    return { who: row.who || said?.who?.trim() || (given || alone ? only : ""), line: row.line, alone, ...(said?.delivery ? { delivery: said.delivery } : {}) };
  });
  // With a speaker for none of them, the lines stay as the writer has them, for the step that reads a shot's own words.
  return found.some((row) => row.who) ? found.flatMap(({ alone, ...row }) => (row.who || alone ? [{ ...row, who: row.who || "Speaker" }] : [])) : [];
}

/** What the planner fills in beside a shot's words, whichever text the words came from. */
function filled(model: PlannedShot | undefined): Partial<PlannedShot> {
  if (!model) return {};
  const { framing, shotType, lens, blocking, motion, openState, openPeople, beats, angles, cast, scene, place, location, cameraMotion, viewpoint, sound, purpose, recipe, changed, turns } = model;
  return {
    ...(framing ? { framing } : {}), ...(shotType ? { shotType } : {}), ...(lens ? { lens } : {}), ...(blocking ? { blocking } : {}), ...(motion ? { motion } : {}),
    ...(openState ? { openState } : {}), ...(openPeople ? { openPeople } : {}), ...(beats?.length ? { beats } : {}), ...(angles?.length ? { angles } : {}), ...(cast?.length ? { cast } : {}),
    ...(scene !== undefined ? { scene } : {}), ...(place ? { place } : {}),
    // Which of the plan's places the scene is set in, so only scenes of one place are pictured as one place.
    ...(location ? { location } : {}),
    ...(cameraMotion ? { cameraMotion } : {}), ...(viewpoint ? { viewpoint } : {}), ...(sound ? { sound } : {}), ...(purpose ? { purpose } : {}), ...(recipe ? { recipe } : {}),
    ...(changed?.length ? { changed } : {}), ...(turns?.length ? { turns } : {}),
  };
}

/** What a script's scene is told when its own time is too short for its words: the line comes first, and the choice stays the writer's. */
export function lineTimeNote(asks: number, madeSec: number): string {
  return `Script asks ${asks} s. Its lines need ${madeSec} s to be heard to the end, so it is set to ${madeSec} s. Carry on, or change the scene yourself.`;
}

/** The next length the video model makes, one step shorter or longer, or the same when it makes none that way. */
function nextLength(sec: number, longer: boolean, limits: DurationLimits | null): number {
  if (limits?.durations.length) return (longer ? [...limits.durations].sort((a, b) => a - b).find((n) => n > sec) : [...limits.durations].sort((a, b) => b - a).find((n) => n < sec)) ?? sec;
  const next = sec + (longer ? 1 : -1);
  return limits ? fitDurationToModel(Math.max(1, next), limits) : Math.max(1, next);
}

/**
 * Lengths for a scene's shots that add up to the time the scene gives, or as near to it as the lengths the video model makes
 * come. A shot where someone speaks is never shorter than its lines need (`least`): the scene's other shots give it the time.
 */
function shareTime(written: number, wanted: readonly number[], limits: DurationLimits | null, least: readonly number[]): number[] {
  const sum = wanted.reduce((n, sec) => n + sec, 0) || 1;
  const out = wanted.map((sec, i) => { const share = Math.max(1, Math.round((sec * written) / sum), least[i]!); return limits ? fitDurationToModel(share, limits) : share; });
  // Rounding, and a model that only makes certain lengths, miss the time: the longest shot gives and the shortest takes, while that brings it nearer.
  for (;;) {
    const off = out.reduce((n, sec) => n + sec, 0) - written;
    const steps = out.map((sec, i) => ({ i, sec, next: nextLength(sec, off < 0, limits) })).filter(({ i, sec, next }) => next !== sec && next >= Math.min(sec, least[i]!) && Math.abs(off - (sec - next)) < Math.abs(off));
    if (!off || !steps.length) return out;
    const { i, next } = steps.sort((a, b) => (off > 0 ? b.sec - a.sec : a.sec - b.sec))[0]!;
    out[i] = next;
  }
}

/**
 * The script as shots. A scene is one shot or several, as the planner split it; its words, timing, end state and written cut
 * always win, and the reply only says which part each shot shows and fills what the script leaves open. A reply that wrote its
 * own words for a part is ignored for them, and a scene with no reply is still one shot. `sceneOf` says which scene each shot
 * came from. The one thing that stretches a written time is a line it would cut off (`scriptLineSeconds`), and the note says so.
 * In a shot cut between angles a line is said over what happens in them, so it asks for no time beside theirs.
 */
export function mergeScriptPlan(scenes: readonly ScriptScene[], reply: readonly PlannedShot[], limits: DurationLimits | null, timing: LineTiming & { /** How its angles are timed, where its kind is cut between them (`angleTiming`). */ angles?: AngleTiming } = {}): { shots: PlannedShot[]; notes: (string | null)[]; sceneOf: number[] } {
  const notes: (string | null)[] = [];
  const sceneOf: number[] = [];
  // A reply that names no scene at all is one shot for each, in order.
  const named = reply.some((shot) => shot.from);
  const shots = scenes.flatMap((scene, at): PlannedShot[] => {
    const parts = scriptParts(scene.text);
    const own = named ? reply.filter((shot) => shot.from?.scene === at + 1) : reply.slice(at, at + 1);
    const rows = sceneRows(scene, parts.length, own, limits);
    const said = rows.length > 1 ? wordsOf(parts, rows) : [{ text: scene.text, lines: scriptLines(scene.text) }];
    const kept = rows.flatMap((row, i) => (said[i] ? [{ row, words: said[i]! }] : []));
    const fit = (sec: number) => (limits ? fitDurationToModel(sec, limits) : sec);
    const made = kept.map(({ row, words }, i): PlannedShot => {
      const model = row.model;
      const last = i === kept.length - 1;
      const endState = (last && scene.endState) || model?.endState || "";
      const dialogue = spokenBy(words.lines, model, scene.text);
      return {
        prompt: words.text,
        // A length the scene does not give is the model's guess, made at a length the video model takes.
        durationSec: model?.durationSec ?? 4,
        cameraPreset: model?.cameraPreset ?? null,
        mood: model?.mood ?? "",
        lighting: model?.lighting ?? "",
        // With no answer for a scene the join is a hard cut: a continue starts from the last frame of the scene before, which only
        // works when the camera carries straight on, and nothing says it does.
        cut: (i === 0 && !(timing.carry && scene.goesOn) ? scene.cut : null) ?? model?.cut ?? "hard",
        references: model?.references ?? [],
        ...filled(model),
        ...(endState && !model?.angles?.length ? { endState } : {}),
        ...(dialogue.length ? { dialogue } : {}),
        ...(model?.angles?.length ? { angles: withLinesPlaced(model.angles, dialogue) } : {}),
      };
    });
    const guess = made.map((shot) => shot.durationSec);
    const inAngles = timing.angles ?? angleTiming(null, timing.pace);
    // The writer's own time for a scene is kept: it is cut into no more than can be seen in it, and only its lines may ask for more.
    if (scene.durationSec !== null && !inAngles.fast) made.forEach((shot) => {
      const time = fit(made.length === 1 ? scene.durationSec! : shot.durationSec);
      if (shot.angles?.length) shot.angles = fewerAngles(shot.angles, Math.floor(time / inAngles.leastSec));
    });
    const lines = made.map((shot) => (shot.angles?.length ? anglesNeed(shot.angles, inAngles) : scriptLineSeconds(shot, timing)));
    const least = lines.map((sec) => (sec ? fit(sec) : 0));
    const written = scene.durationSec;
    const single = written !== null && made.length === 1 ? fitDuration(written, limits) : null;
    const seconds = single ? [Math.max(single.durationSec, least[0]!)] : written !== null ? shareTime(written, guess, limits, least) : guess.map((sec, i) => Math.max(fit(sec), least[i]!));
    const total = seconds.reduce((n, sec) => n + sec, 0);
    // The lines are why a scene runs over only where they alone ask for more than it was given.
    const spoken = written !== null && least.some((sec, i) => sec === seconds[i] && sec > (single ? single.durationSec : fit(1)));
    return made.map((shot, i) => {
      notes.push(i > 0 || written === null ? null : single ? (total > single.durationSec ? lineTimeNote(written, total) : single.note)
        : total === written ? null : `Script asks ${written} s for this scene. Its ${made.length} shots make ${total} s${spoken && total > written ? ", so every line is heard to its end" : ""}.`);
      sceneOf.push(at);
      return { ...shot, durationSec: seconds[i]!, ...(shot.angles?.length ? { angles: timedAngles(shot.angles, seconds[i]!, inAngles) } : {}) };
    });
  });
  return { shots, notes, sceneOf };
}

/** `0:12`, for the Idea summary. */
export function clockLabel(sec: number): string {
  const whole = Math.round(sec);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/** Long writing in numbered pieces: its sentences, with the paragraph breaks kept between them, and where each paragraph starts. */
function textParts(blocks: readonly string[]): { parts: ScriptPart[]; starts: number[] } {
  const parts: ScriptPart[] = [];
  const starts: number[] = [];
  blocks.forEach((block, i) => {
    starts.push(parts.length + 1);
    const own = scriptParts(block);
    parts.push(...own.map((part, k) => (k === own.length - 1 && i < blocks.length - 1 ? { ...part, glue: "\n\n" } : part)));
  });
  return { parts, starts };
}

/** Long writing with no markers: the model only says where each shot starts. The app keeps the wording. */
export function textPlanPrompt(blocks: readonly string[], extras: readonly string[], cameraIds: readonly string[] = plannerCameraIds(), repair = false, ask: ScriptAsk = {}): string {
  const { parts, starts } = textParts(blocks);
  const craft = craftOfPlan(ask, ask.limits);
  return [
    storyboardSystem({ ...ask, source: "text", cameras: cameraIds, fields: ask.sizes ?? planFieldRoom(null), limits: ask.limits ?? null }),
    ...(repair ? REPAIR : []),
    ...extras,
    [
      `THE TEXT, in ${parts.length} numbered parts`,
      craft && craft.angles > 1
        ? `Shoot it in order. The first shot starts at part 1, and the numbers only go up. Keep together the parts that are one ${craft.noun[0]}, up to about ${craft.runSec} seconds of it, and show them in their order in its angles.`
        : "Shoot it in order. The first shot starts at part 1, and the numbers only go up. Give a part its own shot when it is a moment of its own, and keep parts together when they are one.",
      ...(craft && blocks.some(namesNobody) ? [WHO_SAYS] : []),
      ...blocks.map((_block, i) => numbered(parts.slice(starts[i]! - 1, (starts[i + 1] ?? parts.length + 1) - 1), starts[i]! - 1, craft && angleTiming(craft, ask.pace), craft && craft.angles > 1 ? craft.angleSec : null)),
    ].join("\n"),
  ].join("\n\n");
}

/**
 * Shots built from the writer's own text. Each shot takes its part and every one up to the next shot's start, word for word.
 * An unusable reply (no starts, starts that go backwards or past the end) gives each paragraph a shot instead.
 */
export function mergeTextPlan(blocks: readonly string[], reply: readonly PlannedShot[]): { shots: PlannedShot[]; evenSplit: boolean; /** The paragraph each shot starts in, counted from 0. */ sceneOf: number[] } {
  const { parts, starts: paragraphs } = textParts(blocks);
  const n = parts.length;
  const starts = reply.map((shot) => shot.paragraph);
  const ok = reply.length > 0 && starts[0] === 1 && starts.every((value, i) => typeof value === "number" && value <= n && (i === 0 || value > (starts[i - 1] as number)));
  const from = ok ? (starts as number[]) : paragraphs;
  const shots = from.map((first, i): PlannedShot => {
    const end = i + 1 < from.length ? from[i + 1]! - 1 : n;
    const model = ok ? reply[i] : undefined;
    // Prose says what someone remembers or feels; a video model needs what is seen. The filmable line goes first, and the
    // writer's own words follow, so nothing they wrote is lost.
    const words = partsText(parts, Array.from({ length: end - first + 1 }, (_v, k) => first + k));
    // In a shot cut between angles a line is said in one of them, so it has to be known for one.
    const dialogue = model?.angles?.length ? spokenBy(scriptLines(words), model, words) : [];
    return {
      prompt: model?.visual ? `${model.visual}\n${words}` : words,
      durationSec: model?.durationSec ?? 4,
      cameraPreset: model?.cameraPreset ?? null,
      mood: model?.mood ?? "",
      lighting: model?.lighting ?? "",
      cut: model?.cut ?? "hard",
      references: [],
      ...filled(model),
      ...(dialogue.length ? { dialogue } : {}),
      ...(model?.angles?.length ? { angles: withLinesPlaced(model.angles, dialogue) } : {}),
      ...(model?.endState ? { endState: model.endState } : {}),
    };
  });
  return { shots, evenSplit: !ok, sceneOf: from.map((first) => paragraphs.filter((start) => start <= first).length - 1) };
}
