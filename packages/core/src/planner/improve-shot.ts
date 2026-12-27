import { shotAsWritten } from "./as-written.js";
import { CAMERA_PRESETS } from "../cameras/presets.js";
import { extractDialogue, withoutSpokenLines } from "../harness/dialogue.js";
import { FRAMING_TO_TYPE } from "../harness/spec.js";
import { directionLine } from "../jobs/clip-fit.js";
import { styleProfile } from "../styles/profile.js";
import type { Shot } from "../types.js";
import { shotAngles } from "./carry.js";
import { cameraStays, shotIncoherence } from "./coherence.js";
import { directShots, type DirectionContext } from "./direct.js";
import type { PlannedShot } from "./parse.js";
import { ownOutfitSaid } from "./outfit.js";
import { changedIn, turnedIn } from "./changed.js";
import { samePerson } from "./people.js";
import { sidesAgainst } from "./spatial.js";
import { shotCraft, type Craft } from "./craft.js";
import { describedLine, describedOrder, runMaking, SHOT_MAKING } from "./storyboard.js";
import { readForName } from "./everyday-names.js";
import { plainHyphens } from "./words.js";

/**
 * Improve for a shot of a storyboard. Its words are one part of several: the first frame, the actions, the camera, the last
 * frame and the lines are written beside them, and all of it is sent together. A rewrite that knew only the words, and was
 * asked for motion alone, took out the place and the people the shot's picture is drawn from, asked for a second camera and
 * could bring in anyone from the film. So the words are written again by the rules the storyboard was written by, with
 * everything the shot already says in view, and are then held to the checks every planned shot goes through.
 */
export type ImprovableShot = Pick<Shot, "prompt" | "durationSec" | "cameraPresetId" | "framing" | "mood" | "lighting" | "cut" | "spec">;

/** How the request opens. */
export const IMPROVE_SHOT_OPENING = "You are the director of a short film, writing the words of one shot of its storyboard again so that its picture and its clip come out better.";

/** One labelled part of a shot's words ("Ends with: ..."), without its label or its last stop. */
const part = (prompt: string, label: string) => directionLine(prompt, label)?.slice(label.length + 1).trim().replace(/[.\s]+$/, "") ?? "";
const sizeOf = (shot: ImprovableShot) => shot.spec?.shotType ?? FRAMING_TO_TYPE[shot.framing];
const stop = (text: string) => (/[.!?]["”]?$/.test(text) ? text : `${text}.`);

/** What the storyboard already says about a shot, a line to a fact. Its new words agree with all of it and repeat none of it. */
export function shotFacts(shot: ImprovableShot, stylePackId?: string | null): string[] {
  shot = shotAsWritten(shot);
  const { spec } = shot;
  const size = sizeOf(shot), view = spec?.camera?.viewpoint?.trim();
  const holds = Math.max(1, Math.floor(shot.durationSec / styleProfile(stylePackId).beatSec));
  const camera = spec?.camera?.open && !shot.cameraPresetId ? "" : cameraStays(shot.cameraPresetId, spec?.camera?.motion) ? "still" : spec?.camera?.motion?.trim() || CAMERA_PRESETS.find((row) => row.id === shot.cameraPresetId)?.phrase || "still";
  const comingIn = (spec?.subjects ?? []).filter((row) => row.enters).map((row) => row.label);
  const other = [...changedIn(spec).map(({ label, look }) => `${label} does not look as usual in it: ${look}`), ...turnedIn(spec).map(({ label, look }) => `${label} changes while it runs, and by its end looks like this: ${look}`)];
  const said = (spec?.sound?.dialogue ?? []).map((row) => `${row.who}: "${row.line}"`);
  const run = shotAngles(shot).length, noun = shotCraft(spec)?.noun[0];
  const [opens, acts, blocking, ends] = ["Opens with", "Motion", "Blocking", "Ends with"].map((label) => part(shot.prompt, label)) as [string, string, string, string];
  return [
    size && !run ? `Size: ${size}${view ? `, ${view}` : ""}` : "",
    run ? `Length: ${shot.durationSec} second${shot.durationSec === 1 ? "" : "s"}, a ${noun} in ${run} angle${run === 1 ? "" : "s"}` : `Length: ${shot.durationSec} second${shot.durationSec === 1 ? "" : "s"}, time for ${holds} action${holds === 1 ? "" : "s"}`,
    run || !camera ? "" : `Camera: ${camera}`,
    opens ? `First frame: ${opens}` : "",
    comingIn.length ? `Not there yet in the first frame, and comes in during the shot: ${comingIn.join(", ")}` : "",
    acts ? `${run ? "Its angles, in order, each with its own camera" : "What happens, in order"}: ${acts}` : "",
    blocking ? `Where everyone stands: ${blocking}` : "",
    ends ? `Last frame: ${ends}` : "",
    ownOutfitSaid(shot.prompt)?.line ?? "",
    ...other,
    said.length ? `Said in it, by a voice of its own: ${said.join(" ")}` : "",
    shot.mood ? `Mood: ${shot.mood}` : "",
    shot.lighting ? `Light: ${shot.lighting.replace(/-/g, " ")}` : "",
    spec?.purpose?.trim() ? `Why it is in the film: ${spec.purpose.trim()}` : "",
  ].filter(Boolean).map(stop);
}

/** What Improve is told for a shot of a storyboard, before the shot's own words. */
export function improveShotSystem(opts: { /** What the film's pictures are held to (`shownRules`). */ film: readonly string[]; facts: readonly string[]; /** Who and what is in the shot, and its place. */ context?: string; modelId: string | null; maxChars?: number | null; /** How a kind with a way of its own is shot, when this shot was planned by it (`shotCraftOn`). */ craft?: Craft | null }): string {
  const limit = typeof opts.maxChars === "number" && opts.maxChars > 0 ? ` Keep it under ${opts.maxChars} characters.` : "";
  return [
    IMPROVE_SHOT_OPENING,
    opts.craft ? runMaking(opts.craft) : SHOT_MAKING,
    ...(opts.film.length ? [`THIS FILM\n${opts.film.map((rule) => `- ${rule}`).join("\n")}`] : []),
    `THIS SHOT, as the storyboard has it. All of it stays as it is and is sent beside your words, so agree with it and do not repeat it.\n${opts.facts.map((fact) => `- ${fact}`).join("\n")}`,
    ...(opts.context?.trim() ? [`WHO AND WHAT IS IN IT. The app adds this after your words too: use the names, and do not write these looks out again.\n${opts.context.trim()}`] : []),
    [
      "WHAT TO RETURN",
      'JSON only, with nothing before or after it: {"prompt":""}.',
      opts.craft
        ? `- prompt: ${opts.craft.improve}${limit}`
        : `- prompt: ${describedLine(describedOrder(opts.modelId))}${limit}`,
      "- Make it clearer and easier to picture: the thing worth looking at first, plain and exact words, and what sets this place, this light and this moment apart. Say the same thing happening to the same people in the same places. Add no person, action, camera move or cut, and no brand, artist or words to be read.",
      "- Anything already in quotation marks stays word for word and where it is. What is said has a voice of its own: never write a spoken line into the words, only what is seen while it is said.",
      "- If the words already do all of this, return them unchanged.",
    ].join("\n"),
  ].join("\n\n");
}

/** A saved shot with these words, in the shape the plan's checks read. */
function asPlanned(shot: ImprovableShot, words: string, people: readonly string[]): PlannedShot {
  const { spec } = shot, size = sizeOf(shot), angles = shotAngles(shot);
  const text = (key: "openState" | "motion" | "blocking" | "endState", label: string) => { const found = part(shot.prompt, label); return found ? { [key]: stop(found) } : {}; };
  return {
    prompt: words, durationSec: shot.durationSec, cameraPreset: shot.cameraPresetId, cameraMotion: spec?.camera?.motion ?? "static", mood: shot.mood, lighting: shot.lighting, cut: shot.cut, references: [], cast: [...people],
    ...(size ? { shotType: size } : {}), ...(shot.framing ? { framing: shot.framing } : {}), ...(spec?.camera?.viewpoint ? { viewpoint: spec.camera.viewpoint } : {}),
    ...text("openState", "Opens with"), ...text("motion", "Motion"), ...text("blocking", "Blocking"), ...text("endState", "Ends with"),
    ...(spec?.sound?.dialogue?.length ? { dialogue: spec.sound.dialogue } : {}),
    ...(angles.length ? { angles, beats: angles.map((angle) => angle.action) } : {}),
    // Whoever has changed is described in the words themselves, and that is no stray outfit to take out.
    changed: changedIn(spec).map(({ label, look }) => ({ name: label, look })), turns: (spec?.subjects ?? []).filter((row) => row.turns).map((row) => ({ name: row.label, look: typeof row.turns === "string" ? row.turns : "" })),
  };
}

const plain = (text: string) => plainHyphens(text).replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, " ").toLowerCase();

/**
 * An improved shot's words, corrected the way a plan's are, and what is still wrong with them, said so the model can act on
 * it. Only what the new words brought in counts: a fault the shot already had is not theirs. `people` are who is in the shot;
 * the context's `people` are everyone in the film.
 */
export function heldToShot(shot: ImprovableShot, before: string, after: string, people: readonly string[], ctx: DirectionContext): { words: string; faults: string[] } {
  // The person asked for these words to be written again, a script's included, so they are corrected like any planned shot's.
  const own = { ...ctx, keepWords: false, keepLengths: true };
  // A line the shot says by a voice of its own, written into its words as well, would be said twice, or once without its voice.
  const has = (text: string, line: string) => plain(text).includes(plain(line).replace(/[.,!?…\s]+$/, ""));
  const voiced = (shot.spec?.sound?.dialogue ?? []).filter((row) => row.line.trim() && !has(before, row.line));
  const told = /["“]/.test(before) || !voiced.some((row) => has(after, row.line)) ? plainHyphens(after) : withoutSpokenLines(plainHyphens(after), voiced);
  const words = directShots([asPlanned(shot, told, people)], own).shots[0]?.prompt ?? told;
  const names = (ctx.people ?? []).map((row) => row.name);
  const says = (text: string, name: string) => new RegExp(`(?<![\\p{L}])${name.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}])`, "iu").test(readForName(text, name, names));
  // The lines the old words carry, set in quotation marks or, as a script sets them, after a name.
  const lines = [...extractDialogue(before), ...(shot.spec?.sound?.dialogue ?? [])].map((row) => row.line.trim()).filter((line) => line && plain(before).includes(plain(line)));
  const had = new Set(shotIncoherence([asPlanned(shot, before, people)], own).map((row) => row.invariant));
  const faults = [
    ...lines.filter((line) => !plain(words).includes(plain(line))).map((line) => `The words lost or changed a line that stays word for word: "${line}"`),
    ...voiced.filter((row) => has(words, row.line)).map((row) => `"${row.line}" is said by a voice of its own: leave it out of the words.`),
    ...names.filter((name) => says(words, name) && !says(before, name) && !people.some((row) => samePerson(row, name))).map((name) => `${name} is not in this shot.`),
    ...names.filter((name) => says(before, name) && !says(words, name)).map((name) => `The words no longer name ${name}.`),
    ...sidesAgainst(asPlanned(shot, before, people), words, names),
    ...shotIncoherence([asPlanned(shot, words, people)], own).filter((row) => !had.has(row.invariant)).map((row) => row.problem),
  ];
  return { words, faults: [...new Set(faults)] };
}
