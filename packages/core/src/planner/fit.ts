import { covered, quotedIn } from "../harness/dialogue.js";
import { clipShots } from "../harness/shot-list.js";

const PROTECTED = /^(?:\*\*)?(?:Ends with|Setting|Lens|Any people shown|People in frame|Continues directly|Motion|Blocking)\b/i;
/** Lines that repeat what Camera, Look and Style add anyway, or that only set a mood: shortened or dropped first. */
const SPARE = /^(?:\*\*)?(?:style|look|continuity|avoid|negative|do not|don't|never|mood|lighting|light|audio|sound|sfx|music|score)\b/i;
/** What the shot shows and does: shortened last. */
const KEEP = /^(?:\*\*)?(?:action|motion|movement|beat|dialogue|voice|vo|line)\b/i;
const sentences = (line: string): string[] => line.split(/(?<=[.!?])\s+/).filter(Boolean);

/** 0 is cut first (style, continuity and avoid lists), 1 is the middle (open, camera, unlabelled), 2 is the action. */
function tier(line: string): number {
  const text = line.trim();
  if (SPARE.test(text)) return 0;
  if (KEEP.test(text)) return 2;
  return 1;
}

/** Sentences, with anything said or written in quotation marks kept whole. */
function parts(text: string): string[] {
  const held = covered(text);
  const out: string[] = [];
  let from = 0;
  for (const stop of held.matchAll(/[.!?\u0001]\s+(?=\p{Lu})/gu)) { out.push(text.slice(from, stop.index + 1)); from = stop.index + stop[0].length; }
  return [...out, text.slice(from)].map((row) => row.trim()).filter(Boolean);
}
const RUNS_ON = /^The voice carries on over the next (?:\d+ )?angles?\.$/;
/** What a clip's first picture shows anyway, so its words are told it only where there is room. */
const PICTURED = /^(?:Props|Colours|Mood|Lighting|Scene lighting|Scene camera): /;

/** The fewest characters an angle is left to say what happens in. */
const ANGLE_LEAST = 40;
/** Who or what an angle is about, then something said of it before what it does: "His hand, a navy sleeve at the edge of the frame, stands the lamp ...". What it does begins with a verb ("lands", "stands"). */
const ASIDE = /^((?:[^\s,;]+\s){0,3}[^\s,;]+), (?![\p{L}'’-]+s\s)[^,;]+, (?=[\p{L}'’-]+s\s)/u;
/**
 * An angle's first sentence with one thing less in it: what more is said of the camera once it is placed, then an aside before
 * the verb, then how the action goes on. Null with nothing left to give: what happens is never the part that goes.
 */
function clauseLess(sentence: string): string | null {
  if (quotedIn(sentence).length) return null;
  const at = sentence.indexOf(": "), view = at < 0 ? [] : sentence.slice(0, at).split(", "), action = at < 0 ? sentence : sentence.slice(at + 2), head = at < 0 ? "" : sentence.slice(0, at + 2);
  // "Full shot, whole bodies filling the height of the frame" says its size twice; where the camera is, only once.
  if (view.length > 2) return `${(/^whole bodies\b/.test(view[1]!) ? view.filter((_part, i) => i !== 1) : view.slice(0, -1)).join(", ")}: ${action}`;
  if (ASIDE.test(action)) return `${head}${action.replace(ASIDE, "$1 ")}`;
  const cut = Math.max(action.lastIndexOf(", "), action.lastIndexOf("; "));
  return cut < ANGLE_LEAST ? null : `${head}${action.slice(0, cut)}.`;
}

/** A line without whose voice it is and how it is said, which the voice itself and the words then have to show. */
const plainlySaid = (row: string): string => row.replace(/^([^"“”]{1,80}?)(?: \([^()"“”]*\))? says(?:, [^"“”]*)?: (?=["“])/u, "$1 says: ");

/**
 * The words of several angles, each in its sentences, made shorter until they fit: the longest first, its later sentences, then the
 * last clauses of its first, and only then how its lines are said. What is said is never touched, and no angle goes.
 */
function shorten(angles: Array<{ parts: string[] }>, over: () => boolean): void {
  for (const angle of angles) if (over()) angle.parts = angle.parts.filter((row) => !RUNS_ON.test(row));
  const ways: Array<(own: string[]) => string[] | null> = [
    (own) => { const last = own.findLastIndex((row, i) => i > 0 && !quotedIn(row).length); return last > 0 ? own.filter((_row, i) => i !== last) : null; },
    (own) => { const first = clauseLess(own[0] ?? ""); return first === null ? null : [first, ...own.slice(1)]; },
    (own) => { const at = own.findIndex((row) => plainlySaid(row).length < row.length); return at < 0 ? null : own.map((row, i) => (i === at ? plainlySaid(row) : row)); },
  ];
  for (const way of ways) {
    while (over()) {
      const longest = angles.map((angle) => ({ angle, left: way(angle.parts), size: angle.parts.join(" ").length })).filter((row) => row.left !== null).sort((a, b) => b.size - a.size)[0];
      if (!longest) break;
      longest.angle.parts = longest.left!;
    }
  }
}

/** Angles told apart from each other, in so many characters for all of them. */
export function fitAngles(texts: readonly string[], max: number): string[] {
  const angles = texts.map((text) => ({ parts: parts(text) })), told = () => angles.map((angle) => angle.parts.join(" "));
  if (texts.join("").length <= max) return [...texts];
  shorten(angles, () => told().join("").length > max);
  return told();
}

/**
 * The same for a shot told angle by angle. Each angle counts, and the last is what the others lead to: cut from the end like any
 * other text, a clip lost its payoff. What it says twice goes first: all of it in a few words, a sentence at a time, then the
 * first frame, which the clip starts from and sees. Then what that frame shows anyway, and only then the angles' own words.
 * Null for a shot with no list of angles.
 */
function fitRun(prompt: string, max: number): string | null {
  const listed = clipShots(prompt);
  if (!listed) return null;
  const at = listed.before.search(/\bOpens with:\s/), cut = listed.before.search(/\b(?:It is cut between these camera angles|Motion:)/), intro = cut < 0 ? "" : listed.before.slice(cut);
  const label = "What happens, in short: ", said = listed.before.slice(0, at >= 0 ? at : cut < 0 ? listed.before.length : cut).trim(), short = said.startsWith(label);
  const words = parts(short ? said.slice(label.length) : said), shots = listed.shots.map((shot) => ({ clock: shot.clock, parts: parts(shot.text) })), after = parts(listed.after);
  let opens = at >= 0 ? listed.before.slice(at, cut < 0 ? undefined : cut).trim() : "";
  const all = () => `${[words.length ? `${short ? label : ""}${words.join(" ")}` : "", opens, [intro, ...shots.map((shot) => `${shot.clock} ${shot.parts.join(" ")}`)].filter(Boolean).join(" ")].filter(Boolean).join(" ")}${after.length ? `\n${after.join(" ")}` : ""}`;
  const over = () => all().length > max;
  while (over() && words.length > 1) words.pop();
  if (over()) opens = "";
  if (over()) words.length = 0;
  for (let i = after.length - 1; i >= 0 && over(); i -= 1) if (PICTURED.test(after[i]!)) after.splice(i, 1);
  shorten(shots, over);
  return all();
}

/**
 * Fits a long shot prompt into what a model accepts, without touching the shot itself. A script's scene can run to thousands of
 * characters (style, continuity and avoid lists), and the model's own limit is much lower. Each pass shortens the longest line
 * of the least important kind: its last sentence goes, or a long list is cut at a comma, and a spare line that cannot shrink
 * further is dropped. Action, motion and dialogue lines are shortened only when nothing else is left. The first line, and the
 * lines that carry how the shot ends, its setting, lens, motion and cast, are kept.
 */
export function fitPrompt(prompt: string, max: number): string {
  if (prompt.length <= max) return prompt;
  const run = fitRun(prompt, max);
  if (run !== null && run.length <= max) return run;
  prompt = run ?? prompt;
  const lines = prompt.split("\n");
  const stuck = new Set<number>();
  const total = () => lines.filter((line) => line.length).join("\n").length;
  for (let guard = 0; total() > max && guard < 400; guard++) {
    let at = -1;
    for (let i = 1; i < lines.length; i++) {
      if (!lines[i] || stuck.has(i) || PROTECTED.test(lines[i]!.trim())) continue;
      if (at < 0 || tier(lines[i]!) < tier(lines[at]!) || (tier(lines[i]!) === tier(lines[at]!) && lines[i]!.length > lines[at]!.length)) at = i;
    }
    if (at < 0) break;
    const parts = sentences(lines[at]!);
    if (parts.length > 1) { lines[at] = parts.slice(0, -1).join(" "); continue; }
    const text = lines[at]!;
    const cut = text.lastIndexOf(", ", Math.floor(text.length * 0.6));
    if (text.length > 160 && cut > 40) { lines[at] = `${text.slice(0, cut).replace(/[,.\s]+$/, "")}.`; continue; }
    if (tier(text) === 0) { lines[at] = ""; continue; }
    stuck.add(at);
  }
  const out = lines.filter((line) => line.length).join("\n");
  if (out.length <= max) return out;
  const head = out.slice(0, max);
  const stop = Math.max(head.lastIndexOf(". "), head.lastIndexOf("\n"));
  return (stop > max * 0.5 ? head.slice(0, stop + 1) : head).trimEnd();
}

/**
 * A draft model's lengths, held to the longest clip the film's HD model makes too. A shot longer than that is a draft nobody can
 * finish: its HD would have to leave out how it ends. Lengths stand as they are where the HD model lists no longest, or makes
 * nothing as short as the draft model does.
 */
export function withinHd<L extends { min: number | null; max: number | null; durations: readonly number[] }>(limits: L, hdLongest: number | null | undefined): L {
  const least = limits.min ?? limits.durations[0] ?? 0, longest = limits.max ?? (limits.durations.length ? Math.max(...limits.durations) : null);
  if (typeof hdLongest !== "number" || !(hdLongest > 0) || hdLongest < least || (longest !== null && longest <= hdLongest)) return limits;
  return { ...limits, max: hdLongest, durations: limits.durations.filter((sec) => sec <= hdLongest) };
}

/**
 * The length a model will make for a wanted length: not under its floor, not over its ceiling, and on a listed value when it lists them
 * (the next one up, else the longest). With no limits listed the wanted length stands.
 */
export function fitDurationToModel(wanted: number, limits: { min: number | null; max: number | null; durations: readonly number[] }): number {
  let out = wanted;
  if (limits.min !== null && out < limits.min) out = limits.min;
  if (limits.max !== null && out > limits.max) out = limits.max;
  if (limits.durations.length && !limits.durations.includes(out)) {
    out = limits.durations.find((value) => value >= out) ?? limits.durations[limits.durations.length - 1]!;
  }
  return out;
}
