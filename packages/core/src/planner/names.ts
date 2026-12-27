import type { ReferenceUse } from "../types.js";
import { scriptedLine, withoutSpokenLines } from "../harness/dialogue.js";
import { stylePhrase } from "../styles/packs.js";
import { readForName, wordsIn } from "./everyday-names.js";
import { PICTURED_LOOK_RULE } from "./people.js";

export type NameLookup = {
  avatars: Array<{ id: string; name: string }>;
  references: Array<{ id: string; name: string }>;
};

const TOKEN = /@([A-Za-z][\w-]*)/g;

export function resolveAtNames(prompt: string, lookup: NameLookup): { prompt: string; references: ReferenceUse[] } {
  const avatars = indexByName(lookup.avatars);
  const refs = indexByName(lookup.references);
  const seen = new Set<string>();
  const references: ReferenceUse[] = [];
  for (const match of prompt.matchAll(TOKEN)) {
    const name = match[1]!;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    const avatar = avatars.get(key);
    if (avatar) {
      seen.add(key);
      references.push({ source: { type: "avatar", id: avatar.id }, role: "identity", strength: 1 });
      continue;
    }
    const ref = refs.get(key);
    if (ref) {
      seen.add(key);
      references.push({ source: { type: "reference", id: ref.id }, role: "identity", strength: 1 });
    }
  }
  return { prompt, references };
}

function indexByName(rows: Array<{ id: string; name: string }>): Map<string, { id: string; name: string }> {
  const out = new Map<string, { id: string; name: string }>();
  for (const row of rows) {
    const key = row.name.trim().toLowerCase();
    if (!key || out.has(key)) continue;
    out.set(key, row);
  }
  return out;
}

export function mergeReferences(base: ReferenceUse[], extra: ReferenceUse[]): ReferenceUse[] {
  const out = [...base];
  const seen = new Set(base.map((row) => `${row.source.type}:${row.source.id}`));
  for (const row of extra) {
    const key = `${row.source.type}:${row.source.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(row);
  }
  return out;
}

export const usesAvatar = (uses: readonly ReferenceUse[]) => uses.some((use) => use.source.type === "avatar");

export function keepValidLinks(
  uses: ReferenceUse[],
  valid: { avatars: Set<string>; references: Set<string>; assets: Set<string> },
): ReferenceUse[] {
  return uses.filter((row) => {
    if (row.source.type === "avatar") return valid.avatars.has(row.source.id);
    if (row.source.type === "reference") return valid.references.has(row.source.id);
    return valid.assets.has(row.source.id);
  });
}

/** One attached item as the planner sees it: its label, plus every name a shot's text may use for it. */
export type CastEntry = { label: string; use: ReferenceUse; names: string[] };

/** Labels attached items by name (avatar, Library or character name), else by position: `Image 1`, `Image 2`. */
export function castEntries(attached: readonly { use: ReferenceUse; name: string | null }[]): CastEntry[] {
  return attached.map(({ use, name }, i) => {
    const position = `Image ${i + 1}`;
    const names = [name, use.character ?? null, position].filter((row): row is string => !!row && !!row.trim()).map((row) => row.trim());
    return { label: names[0] ?? position, use, names: [...new Set(names)] };
  });
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const mentions = (text: string, name: string, cast: readonly CastEntry[]) => new RegExp(`(?:^|[^\\w])@?${escape(name)}(?![\\w])`, "i").test(readForName(text, name, cast.map((entry) => entry.label)));

/** The cast line the planner sees. Nothing outside the attached list is offered. */
export function castLine(cast: readonly CastEntry[]): string {
  if (!cast.length) return "";
  // People by their names only: a picture's place ("Image 1") is a handle for a model, and a plan that used it as a name
  // sent it on as who speaks, so no voice or cast entry matched.
  const rows = cast.map((entry) => `${entry.label} (${entry.use.source.type === "avatar" ? "avatar" : "from a picture"})`);
  return `Cast (only these may appear, and no one else, even when the text names someone else such as a famous character: treat every named person as one of these, in the order they appear. Call each one exactly by the name written here: in the words, in each shot's cast array and as who says each line): ${rows.join("; ")}. ${PICTURED_LOOK_RULE}`;
}

const COUNT = ["no one", "one person", "two people", "three people", "four people"];

/**
 * One sentence for a shot that carries cast pictures: who may be in frame, and that nobody else is, whatever the text calls them.
 * It limits people and never requires them, so an empty landscape stays empty. Without it a video model draws the names it
 * knows (a famous character) and fills the frame with extra people.
 */
export function castSentence(text: string, uses: readonly ReferenceUse[], cast: readonly CastEntry[], /** A run of action: its shadows, clones and after-images are part of it, so nobody is counted. */ run = false, /** Its words show people besides them, or more than one of somebody. */ more = false): string {
  const here = cast.filter((entry) => uses.some((use) => use.source.type === entry.use.source.type && use.source.id === entry.use.source.id));
  if (!here.length) return "";
  const labels = here.map((entry) => entry.label);
  const list = labels.length > 1 ? `${labels.slice(0, -1).join(", ")} and ${labels.at(-1)}` : labels[0]!;
  const most = `at most ${COUNT[here.length] ?? `${here.length} people`}`;
  const named = here.every((entry) => entry.names.some((name) => mentions(text, name, cast)));
  if (run) return `People in frame are limited to ${list}${more ? ` ${OTHERS_TOO}` : ""}, each the same person in every angle.`;
  // Said as what is in frame, not as "no one else": a video model reads "no one" next to "people" and often draws more of them.
  // The extra people go in the negative field instead (CAST_AVOID), where the model has one.
  return named
    ? `People in frame are limited to ${list} (${most}).`
    : `People in frame are limited to ${list} from the attached pictures (${most}), whatever the text calls them, each with the look in their picture rather than a known character's.`;
}

/** Said in it of whoever is not in the cast, where the words show somebody else. */
export const OTHERS_TOO = "and whoever else the words show";
/** The cast line as written now, and as earlier plans wrote it into their shots. */
export const CAST_LINE = /^(?:People in frame are limited to|Any people shown are only)\b/m;
/** What the cast line keeps out, for a model with a negative field. */
export const CAST_AVOID = ["extra people", "crowd", "bystanders"];

/**
 * A shot's references come from the attached cast only: whoever its text names (`@Name`, the plain name, or `Image N`),
 * plus any label or attached id the planner listed. A shot that names nobody gets the whole project cast. Invented ids are dropped.
 */
const GROUP_WORDS: ReadonlyArray<[RegExp, number]> = [[/\b(?:the two|both of them|the pair|the duo|all two)\b/i, 2], [/\b(?:the three|all three|the trio|three of them)\b/i, 3], [/\b(?:the four|all four|the quartet|four of them)\b/i, 4], [/\b(?:the five|all five|five of them)\b/i, 5]];
/** How many people the words name as one group, or null. */
function groupOf(text: string): number | null {
  const plain = text.replace(/"[^"]*"|“[^”]*”/g, " ");
  return GROUP_WORDS.find(([re]) => re.test(plain))?.[1] ?? null;
}

export function castForShot(text: string, planned: { cast?: readonly string[]; references?: readonly ReferenceUse[]; dialogue?: ReadonlyArray<{ who: string; line: string }> }, cast: readonly CastEntry[]): ReferenceUse[] {
  // Where the plan lists who is in the shot, somebody a line only speaks of ("the hare got the pool") is not: their picture went
  // with it, and they were drawn beside whoever spoke of them.
  const lines = planned.dialogue ?? [], shown = Array.isArray(planned.cast) && lines.length ? withoutSpokenLines(text, lines) : text;
  const picked = cast.filter((entry) =>
    entry.names.some((name) => mentions(shown, name, cast) || (shown !== text && lines.some((row) => row.who.trim().toLowerCase() === name.toLowerCase())))
    || (planned.cast ?? []).some((label) => entry.names.some((name) => name.toLowerCase() === label.trim().toLowerCase()))
    || (planned.references ?? []).some((use) => use.source.type === entry.use.source.type && use.source.id === entry.use.source.id));
  // Words that name the whole group by its number ("the three leap", "all three", "the trio") mean everyone in the cast when
  // the cast is that many people: naming one of them as well ("Marella dives") does not leave the others out.
  const people = cast.filter((entry) => entry.use.role === "identity");
  if (people.length > 1 && groupOf(text) === people.length) return cast.filter((entry) => people.includes(entry) || picked.includes(entry)).map((entry) => ({ ...entry.use }));
  // A planner that listed an empty cast said nobody appears (a landscape, an explosion): that shot gets no one, not the whole cast.
  const nobody = Array.isArray(planned.cast) && planned.cast.length === 0;
  return (picked.length ? picked : nobody ? [] : cast).map((entry) => ({ ...entry.use }));
}

/**
 * What a Planner clip or picture may send. Avatars keep their own look, so nothing restyles them.
 * A clip that starts from a frame (a shot picture, or the shot before's last frame) uses the frame: the frame already
 * carries the avatar's look, so the avatars stay out. A shot with avatars and no frame sends the avatars with its setting,
 * objects and other people, but no style picture or style preset.
 */
export function framedInputs<S>(uses: readonly ReferenceUse[], start: string | null | undefined, style: S | null): { references: ReferenceUse[]; stylePresetId: S | null } {
  if (!usesAvatar(uses)) return { references: [...uses], stylePresetId: style };
  if (start) return { references: uses.filter((use) => use.source.type !== "avatar"), stylePresetId: style };
  return { references: uses.filter((use) => use.source.type === "avatar" ? use.role === "identity" : use.role !== "style" && use.role !== "colour"), stylePresetId: null };
}

/** Said on a clip that starts from a frame while its avatars stay out, so the model keeps the look and does not fall back on a known character. */
export const HOLD_LOOK = "Keep every person exactly as in the first frame: the same face, hair, outfit and colours from start to end.";
/** Said in place of it when nobody is in the first frame: everyone comes into the shot from their own picture. */
export const ARRIVE_LOOK = "Everyone who comes into frame looks exactly as in their attached picture: the same face, hair, outfit and colours, from the moment they appear to the end. Each comes in once and stays one figure: nobody has a double, and nobody else is in the shot.";
/** Added to it when some of the shot's people come into frame after the first frame. */
export const LATER_LOOK = "Anyone who comes into frame later looks exactly as in their attached picture, comes in once and stays one figure.";

/**
 * The same two lines for a clip that is sent its frames and no pictures of people (a model that takes none, or takes none beside
 * a last frame): nothing is attached, and the last frame is what shows who came in. Any other words stay as they are.
 */
export function lookFromLastFrame(text: string): string {
  return [ARRIVE_LOOK, LATER_LOOK].reduce((said, line) => said.replaceAll(line, line.replace("in their attached picture", "in the last frame")), text);
}

/** The line that keeps a product as it is, for the same clip: with no picture of it attached, what it has to match is in the first frame. */
export function productFromFirstFrame(text: string): string {
  return text.replace(/\bexactly as in its picture\b/g, "exactly as in the first frame").replaceAll("in its attached picture exactly as it looks", "exactly as it looks in the first frame");
}

/** Said in place of it for a clip cut between angles, whose first frame is where the model learns everyone's look and never a pose to keep. */
export const HOLD_LOOK_IN_ANGLES = "The first frame shows what everyone looks like: each keeps the same face, hair, outfit and colours in every angle, from start to end.";

/** Whether a shot's people are in its first frame: all of them arrive during it, some do, or none (null). */
export function arrivingOf(subjects: ReadonlyArray<{ enters?: boolean }> | undefined): "all" | "some" | null {
  const late = (subjects ?? []).filter((row) => row.enters).length;
  return !late ? null : late === (subjects ?? []).length ? "all" : "some";
}

/** Said in place of any of them where somebody's looks change while the clip runs: held to the first frame, nobody could turn into anything. */
export const HOLD_FACE = "Everyone keeps the same face from start to end, and looks as in the first frame until the words say how they change.";

/** The wording earlier takes used, still found in saved shots. */
export const HOLD_LOOK_BEFORE = "Keep every person exactly as in the first frame: same outfit, hair and colours; add no cloak, mask or new clothing.";
/** What holding the look keeps out, for a model with a negative field. */
export const HOLD_AVOID = ["costume change", "new clothing", "added accessories"];

/**
 * Prompt lines for what `framedInputs` leaves out. A clip that starts from a frame loses its avatars, so it is told to hold the look;
 * a shot that sends avatars alone loses its style preset, so the style's own phrase goes in the prompt instead.
 */
export function framedNotes(uses: readonly ReferenceUse[], start: string | null | undefined, style: string | null, arriving: "all" | "some" | "in-angles" | null = null, turns = false): string[] {
  if (!usesAvatar(uses)) return [];
  if (start && turns) return arriving === "all" || arriving === "some" ? [HOLD_FACE, LATER_LOOK] : [HOLD_FACE];
  if (start && arriving === "in-angles") return [HOLD_LOOK_IN_ANGLES];
  // People who come into frame during the shot are not in its first frame, so "as in the first frame" says nothing of them.
  if (start) return arriving === "all" ? [ARRIVE_LOOK] : arriving === "some" ? [HOLD_LOOK, LATER_LOOK] : [HOLD_LOOK];
  const phrase = stylePhrase(style);
  return phrase ? [phrase.replace(/[\s]+$/, "")] : [];
}

const ORDINAL = ["first", "second", "third", "fourth", "fifth", "sixth"];

/** A first word that only says which one is meant: nobody calls Black Bess "Black", and "a young woman" is not Young Emil. */
const ONLY_WHICH = /^(?:black|white|red|blue|green|gr[ae]y|gold(?:en)?|silver|dark|young(?:er|est)?|old(?:er|est)?|eld(?:er|est|erly)|little|big|small|tiny|giant|great|baby|evil|future|past|real|true|fake|other|another|first|second|third|last|poor|late)$/i;
/**
 * A name as people write it: the whole name, and the first word of a longer one when that is long enough to stand for them. The last
 * word is told apart in `lastNames`.
 */
function spellings(name: string): string[] {
  const whole = name.trim().replace(/\s+/g, " ");
  const first = whole.split(" ")[0] ?? "";
  return [...new Set([whole, ...(whole.includes(" ") && first.length >= 4 && !ONLY_WHICH.test(first) ? [first] : [])])].filter(Boolean);
}

/** The last word of each longer name, by that name: "Bess" of "Black Bess". Left out where it is short, or two of the cast share it. */
function lastNames(names: readonly string[]): Map<string, string> {
  const last = new Map([...new Set(names.map((name) => name.trim().replace(/\s+/g, " ")))].flatMap((name) => {
    const word = name.split(" ").at(-1)!;
    return name.includes(" ") && word.length >= 4 && /^\p{Lu}/u.test(word) ? [[name, word] as const] : [];
  }));
  const all = [...last.values()].map((word) => word.toLowerCase());
  return new Map([...last].filter(([, word]) => all.filter((other) => other === word.toLowerCase()).length === 1));
}

/**
 * What a name can stand after and "the red-haired woman" cannot: "another Mara", "a third Mara", "the real Mara", "young Mara". There
 * the look goes in without its article, or a copy in a fight is "a second the red-haired woman". "For a second Mara freezes" and
 * "the second Mara lands" are moments, and read as a copy they would put another one of her in the picture.
 */
const BEFORE_A_COPY = new RegExp(String.raw`(?:^|[^\p{L}])(?:(?:the|an?|another|each|every|no) (?:(?:real|true|actual|same|other|original|third|fourth|fifth|sixth|new|different|false|fake|identical|young(?:er)?|old(?:er)?|little|\p{L}{2,}(?:ing|ed)) )?|(?<!\b(?:for|in|within|after|half|about|only|just) )a second )$`, "iu");
/**
 * What a writer says of somebody just before their name: "a long-legged HARE", "four small round tortoises", and the look a cast
 * keeps, "grey heron, slate-grey wings". Those words are their look, told once and in their place: the look goes in without its
 * article and without what the writer has said already.
 */
const DESCRIBED = /(?:\p{L}[\p{L}-]*,? ){0,2}\p{L}[\p{L}-]* $/u;
/** What anybody or anything may be before the word for what they are. Only such words are read so: "the camera follows Hare" describes no hare. */
const PLAIN_LOOKS = /^(?:old|older|young|younger|little|big|bigger|small|smaller|tiny|huge|giant|great|tall|short|long|fat|thin|lean|round|fast|slow|quick|lazy|clever|wise|foolish|silly|proud|vain|brave|timid|shy|sly|cunning|hungry|greedy|sleepy|angry|happy|sad|gentle|kind|cruel|wicked|stern|grumpy|lonely|poor|rich|wild|tame|noble|humble|handsome|beautiful|ugly|scruffy|shaggy|furry|feathered|wet|dry|dusty|muddy|dirty|clean|frozen|broken|white|black|grey|gray|red|brown|blue|green|yellow|golden|silver|dark|pale|spotted|striped|single|lone|last|first|same|other|\p{L}{3,}(?:ing|ed))$/iu;
/** What sets others of a kind apart from the one in the cast. */
const OF_THE_KIND = /(?:^|[^\p{L}])(?:baby|infant|newborn|young|tiny|little|other|wild|stone|wooden|clay|paper|toy|painted|dead) $/iu;
const BEFORE_A_CALLED = /(?:^|[^\p{L}])(?:(?<!\bhow )(?:[Yy]oung|[Oo]ld|[Ll]ittle|[Pp]oor)|Black|White|Dark|Evil|Captain|King|Queen|Prince|Princess|Lord|Lady|Master|Doctor|Agent|Officer) $/u;

/** Quotation marks round someone's words or lettering. An inch mark after a number opens nothing. */
const QUOTED = /(?<![\p{L}\p{N}])["“](?=\S)[^"”\n]*["”]/gu;
/** Where a prompt holds words that are said or shown exactly as they are: whatever is quoted, and the lines a script sets without quotation marks. */
function literalSpans(text: string, lines: readonly string[]): Array<[number, number]> {
  const spans = [...text.matchAll(QUOTED)].map((found): [number, number] => [found.index, found.index + found[0].length]);
  for (const line of lines) {
    const set = scriptedLine(text, line);
    // The speaker's name before the line is still a name.
    if (set) { const from = text.lastIndexOf(line.trim(), set.at + set.length); spans.push([from, from + line.trim().length]); }
  }
  return spans;
}

/**
 * Takes a person's name out of a prompt for the video or image model. A name with a picture in this request becomes that
 * picture's own label (`Image 1`, `<<<image_1>>>`); any other name becomes "the first character", "the second character".
 * Models refuse or redraw names they know (a famous character), and the picture already says who it is.
 * Words someone says, or that are written in the picture, are never changed: a model that makes sound reads them out, and said
 * "the first character ran out of flour". Anything in quotation marks is such words, and so is each of the shot's own lines
 * (`lines`) where a script sets it without them.
 * Nothing changes for text that names no one, and a prompt already cleaned stays as it is.
 */
export function hideCastNames(text: string, handles: ReadonlyMap<string, string>, otherNames: readonly string[] = [], lines: readonly string[] = [], /** What someone without a picture here is called instead, by name in small letters (`seenLabels`). */ labels: ReadonlyMap<string, string> = new Map()): string {
  const target = new Map<string, string>(), everyone = [...handles.keys(), ...otherNames];
  /** How the cast writes each spelling: a word in small letters is only the name where the cast has it so. */
  const written = new Map(everyone.flatMap((name) => spellings(name).map((word) => [word.toLowerCase(), word] as const)));
  for (const [name, handle] of handles) for (const word of spellings(name)) target.set(word.toLowerCase(), handle);
  let n = 0;
  for (const name of otherNames) {
    const words = spellings(name);
    if (!words.length || words.some((word) => target.has(word.toLowerCase()))) continue;
    const label = labels.get(name.trim().toLowerCase()) ?? `the ${ORDINAL[n++] ?? `${n}th`} character`;
    for (const word of words) target.set(word.toLowerCase(), label);
  }
  // Only with its capital: "Old Man" is not every man.
  const last = new Set<string>();
  for (const [name, word] of lastNames(everyone)) {
    const said = target.get(name.toLowerCase());
    if (said && !target.has(word.toLowerCase())) { target.set(word.toLowerCase(), said); last.add(word.toLowerCase()); }
  }
  if (!target.size) return text;
  const pattern = [...target.keys()].sort((a, b) => b.length - a.length).map(escape).join("|");
  // What someone is seen as reads on in the sentence the name stood in: "Mara runs" is "The red-haired woman runs".
  const inPlace = (said: string, at: number, word: string, plural = "") => {
    if (!said.startsWith("the ")) return plural ? `copies of ${said}` : said;
    // Only the words just before it: a long prompt is not read again from its start for every name in it.
    const before = text.slice(Math.max(0, at - 80), at);
    // "The Driver" stood after its own "the": it is "the first character", and never "the the first character".
    if (!labels.size) return plural ? `copies of ${said}` : BEFORE_A_COPY.test(before) ? said.slice(4) : said;
    const look = said.slice(4).split(" "), noun = look.at(-1)!.toLowerCase() === word.toLowerCase();
    // "Baby tortoises" and "the other herons" are more of a kind, and look like themselves.
    if (plural && noun && OF_THE_KIND.test(before)) return `${word}${plural}`;
    const words: string[] = DESCRIBED.exec(before)?.[0].toLowerCase().match(/[\p{L}-]+/gu) ?? [];
    const looks = look.slice(0, -1).map((row) => row.toLowerCase());
    const told = words.slice(words.findLastIndex((one) => !looks.includes(one) && !(noun && PLAIN_LOOKS.test(one))) + 1);
    if (told.length) return `${look.filter((row, i) => i === look.length - 1 || !told.includes(row.toLowerCase())).join(" ")}${noun ? plural : ""}`;
    // "A dozen Maras" are copies of the one person. A dozen herons are only herons.
    const opens = /(?:^|[.!?:]["”]?\s+|\n\s*)$/.test(before), started = (words: string) => (opens ? `${words[0]!.toUpperCase()}${words.slice(1)}` : words);
    if (plural) return started(noun ? `${look.join(" ")}${plural}` : `copies of ${said}`);
    if (BEFORE_A_COPY.test(before) || BEFORE_A_CALLED.test(before)) return said.slice(4);
    return started(said);
  };
  // More than one of somebody still holds the name.
  const many = labels.size ? "(s(?![\\w]))?" : "()";
  const kept = literalSpans(text, lines), onlyAWord = wordsIn(text, everyone);
  return text.replace(new RegExp(`(?<![\\w])@?(${pattern})${many}(?![\\w])`, "gi"), (all: string, word: string, plural: string | undefined, at: number) => {
    if (kept.some(([from, to]) => at >= from && at < to)) return all;
    if (last.has(word.toLowerCase()) && word === word.toLowerCase()) return all;
    // "Mark leaves a mark", "winces in pain": the word, and not whoever is called by it.
    if (!all.startsWith("@") && onlyAWord(at, word, written.get(word.toLowerCase()) ?? word)) return all;
    const said = target.get(word.toLowerCase()) ?? word;
    return inPlace(said, at, word, plural);
  });
}
