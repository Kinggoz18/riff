import { clipShots } from "../harness/shot-list.js";
import type { ShotAngle } from "../harness/spec.js";
import { anglesAsWritten, clockedTo, saySeconds } from "./angles.js";
import { facesIn, knownFromTheSide, NO_FACE, withFacesFirst } from "./faces.js";
import { fitDurationToModel } from "./fit.js";

/**
 * A shot that is longer than any clip its model makes, as the shots it takes. A film planned on a model with long clips keeps whole
 * scenes in one shot; put on a model with shorter ones, such a shot cannot be made as it is. It is parted where the camera cuts
 * already, and never while somebody is still speaking, so nothing is lost and nobody is cut off.
 */

type Said = { who: string; line: string; delivery?: string };
/** One of them: its words as a shot of its own, its time, and which angles and lines it holds. */
export type ShotPart = { prompt: string; durationSec: number; angles: ShotAngle[]; dialogue: Said[] };

const tenth = (n: number) => Math.round(n * 10) / 10;
const plain = (text: string) => text.trim().replace(/[.;,\s]+$/, "");
const clock = (n: number) => String(tenth(n));

/** An angle's words without the ones that hide every face in it. */
const withoutNoFace = (text: string) => text.replace(new RegExp(`(?:,\\s*${NO_FACE}(?=\\s*:)|^${NO_FACE}\\s*:\\s*)`, "i"), "").replace(/^\p{Ll}/u, (letter) => letter.toUpperCase());
/**
 * A planned shot that carried on and now starts on a picture of its own: the faces its clip shows are learned from that picture, so
 * how it opens, and its first angle, show them. Null where they do already, or where its plan does not say.
 */
export function openedAnew(shot: { prompt: string; angles?: readonly ShotAngle[] | undefined; dialogue?: readonly Said[] | undefined }, everyone: readonly string[]): { prompt: string; angles: ShotAngle[] } | null {
  const now = shot.angles?.length ? anglesAsWritten(shot.prompt, shot.angles, shot.dialogue ?? [], everyone) : [], all = facesIn(now);
  if (!all?.length) return null;
  const hidden = !now[0]!.faces?.length;
  const prompt = shot.prompt
    .replace(/(\bOpens with:\s)([^\n]*?)(?=\s+Motion:\s|\s*\n|$)/, (_all, label: string, opens: string) => `${label}${knownFromTheSide(opens, all, everyone)}`)
    .replace(/(\bMotion:\s(?:\[[^\]\n]*\]\s)?)([^\n]*?)(?=\s\[\d|\n|$)/, (_all, label: string, first: string) => `${label}${hidden ? withoutNoFace(first) : first}`);
  return prompt === shot.prompt ? null : { prompt, angles: withFacesFirst(now) };
}

/** Angles that belong together: one a line starts in, with the ones after it that the line runs on over. */
function heldTogether(angles: readonly ShotAngle[], pace: number | null | undefined): number[][] {
  const units: number[][] = [];
  let left = 0;
  angles.forEach((angle, i) => {
    if (units.length && left > 0.2 && !angle.says?.length) units[units.length - 1]!.push(i); else { units.push([i]); left = 0; }
    left = Math.max(left, 0) + (angle.says?.length ? saySeconds(angle.says, pace) : 0) - angle.sec;
  });
  return units;
}

/** The fewest runs of units that each fit, and of those the most even. Null when one unit alone does not fit. */
function evenly(secs: readonly number[], maxSec: number): number[][] | null {
  if (secs.some((sec) => sec > maxSec + 0.05)) return null;
  type Way = { parts: number[][]; cost: number };
  const best: Way[] = [{ parts: [], cost: 0 }];
  for (let end = 1; end <= secs.length; end++) {
    let sum = 0, found: Way | null = null;
    for (let from = end - 1; from >= 0; from--) {
      sum += secs[from]!;
      if (sum > maxSec + 0.05) break;
      const way: Way = { parts: [...best[from]!.parts, Array.from({ length: end - from }, (_, i) => from + i)], cost: best[from]!.cost + sum * sum };
      if (!found || way.parts.length < found.parts.length || (way.parts.length === found.parts.length && way.cost < found.cost)) found = way;
    }
    best.push(found!);
  }
  return best[secs.length]!.parts;
}

/**
 * The shots a shot is parted into for a model with these lengths, or null where it fits, where it is one view with no cut in it, or
 * where one angle, or one line and what it runs on over, is longer than a clip by itself. A first part opens as the shot did. Each one
 * after it opens on what its first angle shows, and all of them keep what the shot is told of its people, its place and its light.
 */
export function shotInParts(
  shot: { prompt: string; durationSec: number; angles?: readonly ShotAngle[] | undefined; dialogue?: readonly Said[] | undefined },
  limits: { min: number | null; max: number | null; durations: readonly number[] },
  pace?: number | null,
): ShotPart[] | null {
  const maxSec = limits.max ?? (limits.durations.length ? Math.max(...limits.durations) : null), dialogue = shot.dialogue ?? [];
  if (!maxSec || shot.durationSec <= maxSec || !shot.angles?.length) return null;
  const words = clockedTo(shot.prompt, shot.durationSec), list = clipShots(words);
  const angles = anglesAsWritten(words, shot.angles, dialogue);
  if (!list || list.shots.length !== angles.length) return null;
  const units = heldTogether(angles, pace), parts = evenly(units.map((unit) => unit.reduce((sum, i) => sum + angles[i]!.sec, 0)), maxSec);
  if (!parts || parts.length < 2) return null;
  // The same words said twice are two lines: each is taken once, in order.
  const unsaid = [...dialogue];
  return parts.map((part, n) => {
    // Each part starts on a picture of its own, which is where its clip learns the faces it shows.
    const at = part.flatMap((unit) => units[unit]!), own = withFacesFirst(at.map((i) => angles[i]!)), shown = Boolean(own[0]!.faces?.length && !angles[at[0]!]!.faces?.length), told = own.reduce((sum, angle) => sum + angle.sec, 0);
    const durationSec = fitDurationToModel(Math.max(1, Math.ceil(told - 0.05)), limits);
    let from = 0;
    const text = (i: number, k: number) => (shown && k === 0 ? withoutNoFace(list.shots[i]!.text) : list.shots[i]!.text);
    const listed = at.map((i, k) => { const start = from; from = tenth(from + angles[i]!.sec); return at.length > 1 ? `[${clock(start)}-${clock(from)}s] ${text(i, k)}` : text(i, k); }).join(" ");
    const opens = `${plain(own[0]!.action)}.`, before = n === 0 ? list.before : `${opens} Opens with: ${opens} Motion:`;
    const lines = own.flatMap((angle) => angle.says ?? []).flatMap((line) => { const found = unsaid.findIndex((row) => row.line === line); return found < 0 ? [] : unsaid.splice(found, 1); });
    const prompt = clockedTo([`${before} ${listed}`.trim(), list.after].filter(Boolean).join("\n"), durationSec);
    return { prompt, durationSec, angles: anglesAsWritten(prompt, own, lines), dialogue: lines };
  });
}
