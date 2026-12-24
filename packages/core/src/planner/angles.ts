import { scriptedLine } from "../harness/dialogue.js";
import { spokenWords } from "../harness/spoken.js";
import type { ShotAngle, ShotType } from "../harness/spec.js";
import { CLIP_VOICE_PACE } from "./line-time.js";
import type { PlannedShot } from "./parse.js";

/**
 * A shot cut between several camera angles inside its one clip, as an action scene is edited. The plan lists the angles; here
 * they are timed to the clip, every spoken line is given its place in one of them, and the list is written the way a video
 * model that follows one reads it: "[0-1.3s] Wide shot, low, whipping right with her: she vaults the wall."
 */

type Line = { who: string; line: string };
const norm = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const tenth = (n: number) => Math.round(n * 10) / 10;

/** How the angles of a film are timed: the shortest one, and how many words a second its lines are said at. */
export type AngleTiming = { leastSec: number; pace?: number | null };

/** Seconds a line takes to say, with the smallest breath: it is said over what happens, so nothing waits for it. */
export function saySeconds(lines: readonly string[], pace?: number | null): number {
  const words = lines.reduce((n, line) => n + spokenWords(line), 0);
  return words ? words / (pace && pace > 0 ? pace : CLIP_VOICE_PACE) + 0.2 : 0;
}
/**
 * What the last line of a clip is given over the others, so the clip never ends inside it. In finished clips a line starts
 * between a quarter of a second and two seconds after the angle it is written in, most of them within one.
 */
const LAST_BREATH_SEC = 0.8;

/**
 * Every line of the shot in one angle, once and in order. A line the plan put in an angle stays there; one it left out goes in
 * the angle where the line before it is said, or the first; words in `says` that nobody has as a line are not one, and go.
 */
export function withLinesPlaced(angles: readonly ShotAngle[], dialogue: readonly Line[] = []): ShotAngle[] {
  const at = dialogue.map((row) => angles.findIndex((angle) => angle.says?.some((said) => norm(said) === norm(row.line))));
  let last = 0;
  const placed = at.map((i) => { last = i >= last ? i : last; return last; });
  return angles.map(({ says: _says, ...angle }, i) => { const says = dialogue.filter((_row, n) => placed[n] === i).map((row) => row.line); return { ...angle, ...(says.length ? { says } : {}) }; });
}

/**
 * The angles in stretches, each from the angle a line starts in to the one before the next line. A line runs on over the
 * silent angles after its own, as a film cuts away from whoever speaks, so a stretch needs the time its line takes or the
 * least its angles can be cut in, whichever is longer. Given a line's whole time in its own angle, a scene of talk was cut
 * once a line and outran the time its writer gave it.
 */
function stretches(angles: readonly ShotAngle[], { leastSec, pace }: AngleTiming): Array<{ at: number[]; need: number }> {
  const rows: number[][] = [];
  angles.forEach((angle, i) => { if (!rows.length || angle.says?.length) rows.push([i]); else rows[rows.length - 1]!.push(i); });
  return rows.map((at, n) => { const say = saySeconds(angles[at[0]!]!.says ?? [], pace); return { at, need: Math.max(at.length * leastSec, say && n === rows.length - 1 ? say + LAST_BREATH_SEC : say) }; });
}

/** The least time a shot's angles can be cut in with every line heard to its end, in whole seconds. */
export const anglesNeed = (angles: readonly ShotAngle[], timing: AngleTiming): number => Math.ceil(stretches(angles, timing).reduce((sum, row) => sum + row.need, 0) - 0.05);

/** A time shared out as it was asked for, with no part under its least. Where there is no room for that, all give way alike. */
function share(total: number, asked: readonly number[], least: readonly number[]): number[] {
  const floor = least.reduce((a, b) => a + b, 0);
  if (floor >= total) return least.map((sec) => (sec * total) / floor);
  // The parts that would fall under their least keep it, and the others share what is left.
  const held = new Set<number>();
  for (;;) {
    const left = total - [...held].reduce((sum, i) => sum + least[i]!, 0);
    const rest = asked.reduce((sum, sec, i) => sum + (held.has(i) ? 0 : sec), 0) || 1;
    const secs = asked.map((sec, i) => (held.has(i) ? least[i]! : (sec * left) / rest));
    const short = secs.findIndex((sec, i) => !held.has(i) && sec < least[i]! - 1e-6);
    if (short < 0) return secs;
    held.add(short);
  }
}

/**
 * How fast an angle's words go by on screen when every move in them is seen: in a fight made well, a run of three blows told in
 * twenty words takes a second and a half, and four in thirty take two.
 */
const SEEN_WORDS_A_SEC = 15;

/** An angle near enough to show one thing: an eye, a grip, the place a blow lands. However much is told of it, it is seen at once. */
const DETAIL: ReadonlySet<string | undefined> = new Set(["close", "extreme-close"]);

/** The time an angle asks for: the plan's own, or what the moves told in it take to be seen, whichever is longer. */
const wanted = (angle: ShotAngle): number => DETAIL.has(angle.size) ? angle.sec : Math.max(angle.sec, (angle.action.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? []).length / SEEN_WORDS_A_SEC);

/**
 * The angles timed to fill the clip exactly, each by what the plan asked for it and what happens in it: a plan gives a look and
 * an exchange of four blows about the same time, and the blows go by unseen. None is shorter than an angle may be, and every
 * line is over before the next one starts and before the clip ends, unless the clip has no room for that.
 */
export function timedAngles(angles: readonly ShotAngle[], durationSec: number, timing: AngleTiming): ShotAngle[] {
  if (!angles.length) return [];
  const rows = stretches(angles, timing);
  const asked = (at: readonly number[]) => at.map((i) => wanted(angles[i]!));
  const times = share(durationSec, rows.map((row) => asked(row.at).reduce((a, b) => a + b, 0)), rows.map((row) => row.need));
  const secs = rows.flatMap((row, n) => share(times[n]!, asked(row.at), row.at.map(() => timing.leastSec)));
  // Whole tenths that still end where the clip does.
  let from = 0, used = 0;
  return angles.map((angle, i) => { from += secs[i]!; const end = i === angles.length - 1 ? durationSec : tenth(from); const sec = tenth(end - used); used = tenth(used + sec); return { ...angle, sec }; });
}

/**
 * How an angle's size is said to the video model. A model takes "wide shot" for a view of the place: whole exchanges and throws
 * came back as two specks on a plain. Whoever is in a wide angle of a run is what it is of, so it is told as a full shot.
 */
const SIZE_SAID: Record<ShotType, string> = { "extreme-wide": "Wide shot", wide: "Full shot, whole bodies filling the height of the frame", medium: "Medium shot", "medium-close": "Medium close-up", close: "Close-up", "extreme-close": "Extreme close-up" };
const plain = (text: string) => text.trim().replace(/[.;,\s]+$/, "");
const clock = (n: number) => String(tenth(n));

/** The line as its writer set it ("MARA (quietly): ..."), else as a script sets one, so whoever sends it knows it for a line. */
const asSaid = (words: string, row: Line): string => { const set = scriptedLine(words, row.line); return set ? words.slice(set.at, set.at + set.length).replace(/\s+/g, " ").trim() : `${row.who.trim().toUpperCase()}: "${row.line}"`; };

/** Told after a line that is longer than its angle, so nobody hurries it or stops at the cut. */
function runsOn(angles: readonly ShotAngle[], i: number, pace?: number | null): string {
  let left = saySeconds(angles[i]!.says ?? [], pace) - angles[i]!.sec - 0.2, over = 0;
  while (left > 0 && angles[i + over + 1] && !angles[i + over + 1]!.says?.length) { over += 1; left -= angles[i + over]!.sec; }
  return over ? `The voice carries on over the next ${over > 1 ? `${over} angles` : "angle"}.` : "";
}

/**
 * What the clip is told happens, as a list of its angles with the second each starts and ends. One angle is told without a
 * clock. `words` are the shot's own, from which a line keeps the form its writer gave it.
 */
export function angleWords(angles: readonly ShotAngle[], dialogue: readonly Line[] = [], words = "", pace?: number | null): string {
  let at = 0;
  return angles.map((angle, i) => {
    const from = at; at = tenth(at + angle.sec);
    // The clip begins on its first picture, which is wide enough for everyone: a run that opens on an eye gets there from it.
    const near = i === 0 && angles.length > 1 && angle.size && ["medium-close", "close", "extreme-close"].includes(angle.size);
    const view = [near ? `From the first frame into ${angle.size === "extreme-close" ? "an" : "a"} ${SIZE_SAID[angle.size!].toLowerCase()}` : angle.size ? SIZE_SAID[angle.size] : "", angle.camera ? plain(angle.camera) : ""].filter(Boolean).join(", ");
    const lines = (angle.says ?? []).flatMap((line) => { const row = dialogue.find((said) => said.line === line); return row ? [asSaid(words, row)] : []; });
    const told = `${view ? `${view[0]!.toUpperCase()}${view.slice(1)}: ` : ""}${plain(angle.action)}.`;
    return [angles.length > 1 ? `[${clock(from)}-${clock(at)}s]` : "", told, ...lines, lines.length ? runsOn(angles, i, pace) : ""].filter(Boolean).join(" ");
  }).join(" ");
}

const CLOCK = /\[(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)s\]/g;
/**
 * A shot's words with its angles' seconds stretched or drawn in to the length it is made at. A shot can be made longer or
 * shorter after it was planned (by hand, by a voice, in an alternative), and a person may have rewritten its angles: only the
 * clock is changed, never a word. Words without a list of angles come back as they are.
 */
export function clockedTo(words: string, durationSec: number): string {
  const ends = [...words.matchAll(CLOCK)].map((found) => Number(found[2]));
  const last = Math.max(0, ...ends);
  if (!last || Math.abs(last - durationSec) < 0.05) return words;
  return words.replace(CLOCK, (_all, from: string, to: string) => `[${clock((Number(from) * durationSec) / last)}-${clock((Number(to) * durationSec) / last)}s]`);
}

/**
 * The angles a shot is made with, as its words list them now. A person may have rewritten the list since it was planned: the
 * clip is made from the words, so it is judged by them too. An angle left as it was planned keeps its size and its camera.
 */
export function anglesAsWritten(words: string, planned: readonly ShotAngle[], dialogue: readonly Line[] = []): ShotAngle[] {
  const marks = [...words.matchAll(CLOCK)];
  if (!marks.length) return [...planned];
  return marks.map((mark, i) => {
    const from = mark.index + mark[0].length, next = marks[i + 1]?.index ?? words.length;
    const text = words.slice(from, next).split("\n")[0]!, sec = tenth(Number(mark[2]) - Number(mark[1]));
    const known = planned.find((angle) => text.includes(plain(angle.action)));
    const says = dialogue.filter((row) => text.includes(row.line)).map((row) => row.line);
    if (known) { const { says: _says, ...rest } = known; return { ...rest, sec, ...(says.length ? { says } : {}) }; }
    return { sec, action: plain(withoutPlacedLines(text, dialogue).replace(/\s*The voice carries on over the next (?:\d+ )?angles?\./, "")), ...(says.length ? { says } : {}) };
  }).filter((angle) => angle.action);
}

/** The words of a shot without the lines its angles already carry, so nobody says one twice. */
export function withoutPlacedLines(words: string, dialogue: readonly Line[]): string {
  let out = words;
  for (const row of dialogue) { const set = scriptedLine(out, row.line); if (set) out = `${out.slice(0, set.at)}${out.slice(set.at + set.length)}`; }
  return out.replace(/[ \t]{2,}/g, " ").replace(/[ \t]*\n(?:[ \t]*\n)+/g, "\n").trim();
}

/** Whether a shot is cut between angles inside its clip, or is one angle of a film that is shot that way. */
export const hasAngles = (shot: Pick<PlannedShot, "angles">): boolean => Boolean(shot.angles?.length);

/** The angles with what the checks left in the shot's actions, which they read and may correct. */
export function withCheckedActions<T extends Pick<PlannedShot, "angles" | "beats">>(shot: T): T {
  if (!shot.angles?.length || shot.beats?.length !== shot.angles.length) return shot;
  return { ...shot, angles: shot.angles.map((angle, i) => ({ ...angle, action: shot.beats![i]! })) };
}

const OPENING = /\bOpens with:\s/;
/** Said of a run's first picture in place of the calm moment before an action (`FIRST_MOMENT`). */
export const MID_MOVE = "Caught in the middle of the move, at full speed: every body off balance and driving somewhere, cloth and hair streaming, nobody standing or posed. Nobody has an arm or a hand more than their own picture shows, and what they hold is in one of them.";

/**
 * A run of action's words with only what its first picture needs: how wide it is, how it opens, then who is in it, the place and
 * the light. What the writer says happens, and the angles it happens in, come later in the clip: a first frame drawn from all of
 * it showed the whole scene at once. Everyone is in that frame with a face to be learned by, so it is never closer than a
 * medium wide shot, nor so wide that they are specks.
 */
export function openingOf(words: string, first?: ShotAngle): string {
  const at = words.search(OPENING);
  if (at < 0) return words;
  return words.slice(at).replace(/[ \t]*\bMotion:\s[^\n]*/, "").replace(OPENING, `Opens with: ${first?.size === "medium" ? "Medium wide shot" : "Wide shot"}. `);
}

/**
 * A run of action as its clip is told it, at the length it is made at. Its words hold the same events twice: as the writer put
 * them, and angle by angle, each at its second. Each is called what it is, or a model may play the first on top of the second.
 */
export function runToSend(words: string, durationSec: number): string {
  const timed = clockedTo(words, durationSec), at = timed.search(OPENING);
  const told = at > 0 ? `What happens, in short: ${timed.slice(0, at).replace(/\s+/g, " ").trim()} ${timed.slice(at)}` : timed;
  return told.replace(/\bMotion:\s(?=\[)/, "It is cut between these camera angles, each at its second: ");
}
