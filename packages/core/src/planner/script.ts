import type { ShotCut } from "./world.js";
import { extractDialogue, NOT_A_SPEAKER } from "../harness/dialogue.js";
import { statedLength } from "./film-length.js";

/** One scene read from a pasted script. `text` is the scene's own wording; nothing here is rewritten. */
export interface ScriptScene {
  text: string;
  startSec: number | null;
  endSec: number | null;
  /** End minus start, rounded to whole seconds (at least 1), or a written length such as `(5s)`. */
  durationSec: number | null;
  /** Written camera notes, for the planner to map onto Movement. Also kept in `text`. */
  camera: string;
  /** From an `END:` line; removed from `text` because the shot carries it as its end state. */
  endState: string;
  /** `hard` when the scene says `hard cut` or `cut to`; otherwise the planner decides. */
  cut: ShotCut | null;
  /** Its heading says CONTINUOUS and names the place of the scene before: no time passes between the two, so where its kind may carry on (`GenreCraft.carriesOn`) nothing makes the join a cut. */
  goesOn?: true;
  /**
   * The writer already made this scene one shot: it is headed "Shot 3", or the script says how many shots it has and that is
   * its number of scenes. A scene that itself asks for quick cuts is not one shot, whatever the count says. Any other scene is
   * shot in as many shots as it takes.
   */
  single?: boolean;
  /** It is headed as a shot ("Shot 3") and asks for no cuts: the view is the writer's as well as the words, so nothing cuts inside it. A fight written so is still a run of blows. */
  view?: true;
  /** What the writer calls this part of an ad ("hook", "problem", "call to action"): told to the planner, and never sent to a model as words. */
  part?: string;
}

/** `text` is writing with no scene markers that is long enough to be split into shots, kept paragraph by paragraph. */
export type ScriptRead =
  | { kind: "brief" }
  | { kind: "script"; scenes: ScriptScene[]; scriptSec: number | null; /** What the writer says about the whole film: the text above its first scene, and a closing line on its length. Empty when there is none. */ note: string }
  | { kind: "text"; blocks: string[] };

const NUM = String.raw`\d{1,2}(?::\d{2}){1,2}(?:\.\d+)?`;
/** Never four figures: "INT. DINER - NIGHT (1950s)" says when it is, and was planned as a scene of half an hour. */
const SECS = String.raw`(?<!\d)\d{1,3}(?:\.\d+)?\s*s(?:ec(?:onds?)?)?`;
const RANGE_CLOCK = new RegExp(String.raw`[\[(]?\s*(${NUM})\s*(?:[-–—]|to)\s*(${NUM})\s*[\])]?`, "i");
const RANGE_SECS = new RegExp(String.raw`[\[(]?\s*(?<!\d)(\d{1,3}(?:\.\d+)?)\s*s?\s*(?:[-–—]|to)\s*(\d{1,3}(?:\.\d+)?)\s*s(?:ec(?:onds?)?)?\s*[\])]?`, "i");
/** "(80s)" is when it is set: a scene of so long is written "(80 seconds)" or "(1:20)". */
const LENGTH_ONLY = new RegExp(String.raw`[\[(]\s*(?![789]0s\b)(${SECS})\s*[\])]`, "i");
const HEADING = /^\s*(?:#{1,4}\s*)?(?:\*\*)?\s*(?:scene|shot|beat|part|sequence|segment|panel|take|clip|frame|step|section|act|chapter)\s*\d+\b\s*(?:\*\*)?\s*[:.\-–—)]*\s*/i;
const NUMBERED = /^\s*(?:\d{1,2}\s*(?:[.)·•]\s+|\s[·•–—-]\s+)|\(\d{1,2}\)\s+|#\d{1,2}\b)/;
/** Bold and heading marks are formatting, not wording. */
const plain = (line: string) => line.replace(/\*\*|__/g, "").replace(/^\s*#{1,6}\s*/, "");
const SLUG = /^\s*(?:INT|EXT|INT\.?\/EXT)[.\s]/;
/** A lone timestamp at the start of a line: `0:04 The boat leaves`. Its scene lasts until the next one starts. */
const SINGLE_TIME = new RegExp(String.raw`^\s*[\[(]?\s*(${NUM})\s*[\])]?(?=\s|[-–—:·|])`);
const TIME_START = new RegExp(String.raw`^\s*(?:${RANGE_CLOCK.source}|${RANGE_SECS.source}|[\[(]?\s*${NUM}\s*[\])]?(?=\s|[-–—:·|]))`, "i");
const LABEL = /^\s*(?:\*\*)?\s*(OPEN|OPENING|ACTION|CAMERA|CAM|END|ENDS?|CLOSE|SHOT|VISUAL|AUDIO|SOUND|SFX|VO|DIALOGUE|LIGHT(?:ING)?|MOOD)\s*(?:\*\*)?\s*:\s*/i;
/** Lines that come from copying out of a chat or document page, not from the script. */
const INTERFACE = /^\s*(?:copy|copy code|copied|edit|share|regenerate|retry|like|dislike|more|show more|show less|expand|collapse|read more)\s*$/i;

/** A line that is nothing but the film's length, its shot count, or both. */
const FILM_NOTE = /^\s*(?:(?:about|around|roughly|approx(?:imately)?\.?|total(?:\s+(?:length|runtime|run time))?|length|runtime|run time|duration)[\s:]*)?(?:(?:\d+(?:\.\d+)?\s*(?:s|secs?|seconds?|min(?:ute)?s?)|\d{1,2}:\d{2})(?:\s+(?:long|in all|total))?|\d+\s*(?:shots?|scenes?|clips?))(?:\s*(?:,|and|in|over|;|\/)\s*(?:about\s+)?(?:\d+(?:\.\d+)?\s*(?:s|secs?|seconds?|min(?:ute)?s?)|\d+\s*(?:shots?|scenes?|clips?)))?\s*\.?\s*$/i;

/** The parts an ad for a feed is written in, with or without their seconds: "[HOOK - 0-3s]", "Problem (3-8s):", "CTA:". */
const AD_PART = String.raw`hook|problem|pain(?: point)?|agitat(?:e|ion)|solution|product(?: intro| reveal)?|demo|benefits?|features?|proof|social proof|results?|testimonial|objection|offer|payoff|intro|outro|cta|call to action`;
const PART_TIME = String.raw`[\[(]? ?\d+(?:[:.]\d+)? ?s? ?(?:[-–—]|to) ?\d+(?:[:.]\d+)? ?(?:s(?:ec(?:onds?)?)?)? ?[\])]?`;
/** Read from a row whose spaces are single ones (`adSection`), so no two parts of it can share a run of them. */
const AD_SECTION = new RegExp(String.raw`^(?:\*\*|#{1,4} ?)?[\[(]? ?(${AD_PART})(?: \d+)?(?: ?[-–—|:,])? ?(${PART_TIME})? ?(?:[\])]|:|[-–—] |(?:\*\*)?$)[\]) :*]*`, "i");
/** The part of an ad a row opens: what it is called, whether its seconds are given, the words that say so and the row without them. */
function adSection(row: string): { part: string; timed: boolean; heading: string; rest: string } | null {
  const line = row.replace(/\s+/g, " ").trim(), hit = AD_SECTION.exec(line);
  return hit ? { part: hit[1]!.toLowerCase().replace(/^cta$/, "call to action"), timed: Boolean(hit[2]), heading: hit[0], rest: line.slice(hit[0].length) } : null;
}
/** Songs are written in parts as well, and one of theirs is a hook. */
const SONG_PART = /^\s*[\[(]?\s*(?:verse|chorus|pre-?chorus|refrain|bridge)\b/im;
/** Someone asking for an ad, or telling what it should be like: what they list under its parts are notes, and the script is the planner's to write. */
const ASKED_FOR = /^\s*(?:please |hi,? |hey,? )?(?:write|make|create|generate|give|plan|come up|i(?:'d| would)? (?:want|need|like)|we(?:'d| would)? (?:want|need|like)|can you|could you|help|looking for)\b|^\s*(?:tone|audience|brand|brand voice|goal|objective|key message|platform|vibe)\s*:/im;
/** Something shown or said, as a script puts it: whole sentences, or a line in quotation marks. "Something about shrimp" is a note. */
const WRITTEN_OUT = /["“][^"”]{2,}["”]|\S [^\n]*[.!?]$/u;
/**
 * Whether a text is a script set out in such parts: two different ones at least, one of which only an ad for a feed has, with
 * their seconds or with what happens in them written out.
 */
export function inAdSections(text: string): boolean {
  const parts: Array<{ part: string; timed: boolean; written: boolean }> = [];
  for (const row of text.split("\n")) {
    const found = adSection(row), last = found ? parts[parts.push({ part: found.part, timed: found.timed, written: false }) - 1] : parts.at(-1);
    if (last && WRITTEN_OUT.test((found?.rest ?? row).trim())) last.written = true;
  }
  if (new Set(parts.map((row) => row.part)).size < 2 || !parts.some((row) => row.part === "hook" || row.part === "call to action") || SONG_PART.test(text)) return false;
  return parts.filter((row) => row.timed).length >= 2 || (!ASKED_FOR.test(text) && parts.every((row) => row.written));
}

/** A place at the start of a line in capitals, as people note where the next bit of their own video is: "BATHROOM. She ...", "CAR, EVENING. He ...". */
const PLACE_ROW = /^\s*(\p{Lu}[\p{Lu} '’&/-]{2,30}(?:,\s*\p{Lu}[\p{Lu} '’-]{2,20})?)\.\s+(?=\p{Lu}[\p{Ll}’']*\s)/u;
const A_PLACE = /\b(?:MORNING|DAY|NIGHT|EVENING|DAWN|DUSK|SUNRISE|SUNSET|AFTERNOON|NOON|LATER|BEDROOM|BATHROOM|KITCHEN|LIVING ROOM|LOUNGE|HALLWAY|HALL|STAIRS|GARAGE|GARDEN|BALCONY|PORCH|ROOFTOP|HOUSE|HOME|FLAT|APARTMENT|OFFICE|DESK|STUDIO|GYM|CAR|TAXI|BUS|TRAIN|STATION|PLATFORM|AIRPORT|PLANE|STREET|PARK|BEACH|FOREST|SHOP|STORE|SUPERMARKET|MARKET|CAFE|CAFÉ|COFFEE SHOP|RESTAURANT|BAR|HOTEL|LOBBY|LIFT|ELEVATOR|SCHOOL|CLASSROOM|LIBRARY|HOSPITAL|SALON|CHANGING ROOM|LOCKER ROOM|POOL|OUTSIDE|INSIDE)\b/;
const opensPlace = (line: string): boolean => { const place = PLACE_ROW.exec(line)?.[1]; return Boolean(place && A_PLACE.test(place)); };

function clockSec(value: string): number {
  const parts = value.split(":").map(Number);
  return parts.reduce((total, part) => total * 60 + part, 0);
}

function secs(value: string): number {
  return Number.parseFloat(value);
}

function timing(line: string): { startSec: number | null; endSec: number | null; lengthSec: number | null; rest: string } {
  const clock = RANGE_CLOCK.exec(line);
  if (clock) return { startSec: clockSec(clock[1]!), endSec: clockSec(clock[2]!), lengthSec: null, rest: line.replace(clock[0], " ") };
  const range = RANGE_SECS.exec(line);
  if (range) return { startSec: secs(range[1]!), endSec: secs(range[2]!), lengthSec: null, rest: line.replace(range[0], " ") };
  const length = LENGTH_ONLY.exec(line);
  if (length) return { startSec: null, endSec: null, lengthSec: secs(length[1]!), rest: line.replace(length[0], " ") };
  const single = SINGLE_TIME.exec(line);
  if (single) return { startSec: clockSec(single[1]!), endSec: null, lengthSec: null, rest: line.replace(single[0], " ") };
  return { startSec: null, endSec: null, lengthSec: null, rest: line };
}

function tidy(line: string): string {
  return line.replace(/\s{2,}/g, " ").replace(/^[\s:.\-–—|*·•]+/, "").replace(/[\s|*]+$/, "").trim();
}

/** A heading that names a shot, not a scene. */
const SHOT_HEADING = /^\s*(?:#{1,4}\s*)?(?:shot|take|clip|frame|panel)\s*\d+\b/i;
/** A scene that asks for several cuts inside it. */
const ASKS_CUTS = /\b(?:fast|quick|rapid|jump|smash|sharp)[- ](?:cuts?|cutting)\b|\bmontage\b|\bintercut\w*\b|\bcut(?:s|ting)? (?:back and forth|between)\b/i;

type Draft = { shot?: boolean; part?: string; lines: string[]; camera: string[]; end: string[]; startSec: number | null; endSec: number | null; lengthSec: number | null; title: string; hard: boolean; goesOn?: true; /** The place its heading names. */ place?: string };

/**
 * A scene heading (`INT. KITCHEN - NIGHT`) in plain words a video model reads as a place and a time: `Interior, kitchen, night.`
 * It is the only line that says where and when, so it stays with the scene instead of being dropped as a title.
 */
/** How a script says that a scene runs straight on from the one before. */
const CONTINUOUS = /[-–—,(\[]\s*(?:MOMENTARILY\s+)?CONTINUOUS\b/i;

/** What a scene heading says of time, and not of place. */
const WHEN = /^(?:(?:early|late|mid|the next|next|same|later that|that)[\s-]+)?(?:day|night|dawn|dusk|morning|evening|afternoon|noon|midday|midnight|sunset|sunrise|twilight|golden hour|magic hour|later|moments? later|minutes later|hours later|same time|same|continuous|momentarily continuous)$/i;
/** The place a scene heading names, to tell whether two are set in one: inside or out, and every part that is no time of day. */
function placeNamed(line: string): string {
  return line.replace(/\s+/g, " ").trim().replace(/[([][^()[\]]*[)\]]/g, " ").split(/\s+[-–—]+\s*|\s*[-–—]{2,}\s*|,\s*/).map((part) => part.trim().replace(/[.\s]+$/, "").replace(/\s+/g, " ").toLowerCase()).filter((part) => part && !WHEN.test(part)).join(", ");
}

export function slugWords(line: string): string {
  const m = /^\s*(INT\.?\s*\/\s*EXT|I\/E|INT|EXT)[.\s]+(.*)$/.exec(line.trim());
  if (!m) return line.trim();
  const side = /\//.test(m[1]!) ? "Interior and exterior" : m[1] === "INT" ? "Interior" : "Exterior";
  const parts = m[2]!.split(/\s+[-–—]\s+|\s*[-–—]{2,}\s*/).map((part) => part.trim().replace(/[.\s]+$/, "").toLowerCase()).filter(Boolean);
  return `${[side, ...parts].join(", ")}.`;
}

/** A cut marker written on the heading line (`2. Air strike hard cut`, `(hard cut)`) or alone on its own line. The scene still cuts; the words are not sent to the video model. */
const TRAILING_CUT = /(?<![\s,;:\-–—])(?:[\s,;:\-–—]+|\s*[(\[]\s*)(?:hard cut|cut to)\s*(?:[)\]]\s*)?$/i;
const LONE_CUT = /^[\s(\[*_-]*(?:hard cut|cut to)[\s:)\].*_-]*$/i;

/** A heading that only names the scene: a few words, no sentence. */
const isTitle = (text: string): boolean => text.length > 0 && text.split(/\s+/).length <= 6 && !/[.!?]$/.test(text);

const opensAnyScene = (line: string): boolean => HEADING.test(line) || NUMBERED.test(line) || SLUG.test(line) || TIME_START.test(line);

/** A scene heading on a line of its own, in capitals: "INT. NIGHT TRAIN - NIGHT (30s)", "EXT. DINER, 1950s - NIGHT". */
const SLUG_ALONE = /^\s*(?:INT|EXT|INT\.?\s*\/\s*EXT)[.\s]+\p{Lu}(?:[^\p{Ll}\n]|(?<=\d['’]?)s(?!\p{L})){2,100}(?:[\[(]\s*[\d.:\s–—-]{1,12}\s*s?(?:ec(?:onds?)?)?\s*[\])])?\s*$/u;
/**
 * Whether a text is a script of one scene: one such heading, and what happens under it. A film that never leaves its place has
 * no second one, and read as an idea its lines were written again.
 */
const oneScene = (lines: readonly string[]): boolean => {
  const at = lines.findIndex((line) => SLUG_ALONE.test(line));
  return at >= 0 && lines.slice(at + 1).some((line) => line.trim().split(/\s+/).length >= 6);
};

/**
 * Reads pasted text as either a brief or a script. A script has at least two scene openings (numbered scenes,
 * scene headings, timestamps, the parts of an ad, or places in capitals), one scene heading on a line of its own with its scene
 * under it, or labelled parts such as OPEN / ACTION / CAMERA / END. Each scene's wording is kept.
 */
export function readScript(input: string): ScriptRead {
  // Nobody writes forty spaces in a row: read at each of them, a page of nothing else took seconds.
  input = input.replace(/[^\S\r\n]{40,}/g, " ");
  const lines = input.replace(/\r\n?/g, "\n").split("\n").map(plain).filter((line) => !INTERFACE.test(line));
  const parts = inAdSections(input), places = !parts && !lines.some(opensAnyScene) && lines.filter(opensPlace).length >= 2;
  const opensScene = (line: string) => (parts && adSection(line) !== null) || (places && opensPlace(line)) || opensAnyScene(line);
  const openings = lines.filter(opensScene).length, single = openings === 1 && oneScene(lines);
  const labelled = lines.filter((line) => LABEL.test(line)).length;
  const opens = lines.filter((line) => /^\s*(?:\*\*)?\s*(OPEN|OPENING)\s*(?:\*\*)?\s*:/i.test(line)).length;
  if (openings < 2 && labelled < 2 && !single) return readBlocks(input);

  const drafts: Draft[] = [];
  const said: string[] = [];
  let current: Draft | null = null;
  const start = (): Draft => {
    const draft: Draft = { lines: [], camera: [], end: [], startSec: null, endSec: null, lengthSec: null, title: "", hard: false };
    drafts.push(draft);
    return draft;
  };
  for (const raw of lines) {
    if (!raw.trim()) continue;
    let line = raw;
    const timeOnly = !HEADING.test(line) && !NUMBERED.test(line) && !SLUG.test(line) && TIME_START.test(line);
    // A time line right under a scene's heading belongs to that scene. It opens one only when the scene already has timing or text.
    const timeBelongs: boolean = Boolean(timeOnly && current && current.startSec === null && current.lengthSec === null && current.lines.length <= 1);
    const heading: boolean = opensScene(line) && !timeBelongs;
    const label = LABEL.exec(line);
    const newOpen: boolean = Boolean(!heading && openings < 2 && opens >= 2 && label && /^OPEN/i.test(label[1]!));
    // Text before the first scene (a title, who the film is about, how it should feel) is no scene's own, and is the writer's
    // note on the whole film: dropped, a film whose opening line says "Grim the dog-man" was cast with a man.
    if (!current && !heading && !newOpen && (openings >= 2 || single)) { if (tidy(line)) said.push(tidy(line)); continue; }
    if (heading || newOpen || !current) current = heading || newOpen ? start() : current ?? start();
    if (heading && SHOT_HEADING.test(raw)) current.shot = true;
    const part: ReturnType<typeof adSection> = heading && parts ? adSection(line) : null;
    if (part) {
      // What the part is called, and its seconds, are the writer's note on it and nothing anybody sees.
      const time = timing(part.heading);
      current.part = part.part; current.startSec = time.startSec; current.endSec = time.endSec; current.lengthSec = time.lengthSec;
      line = part.rest;
    } else if (heading && places && opensPlace(line)) {
      const place = PLACE_ROW.exec(line)!;
      line = `${place[1]!.toLowerCase().replace(/^\p{Ll}/u, (letter) => letter.toUpperCase())}. ${line.slice(place[0].length)}`;
    } else if (heading) {
      line = line.replace(HEADING, "").replace(NUMBERED, "").replace(/^[\s*]+/, "");
    }
    const time = timing(line);
    if (time.startSec !== null || time.lengthSec !== null) {
      if (current.startSec === null && current.lengthSec === null) {
        current.startSec = time.startSec; current.endSec = time.endSec; current.lengthSec = time.lengthSec;
      }
      line = time.rest;
    }
    let text = tidy(line);
    if (heading) {
      const mark = TRAILING_CUT.exec(text);
      if (mark) { current.hard = true; text = tidy(text.slice(0, mark.index)); }
      // A new scene heading is a new place or time: the cut before it is hard, and its words are kept as the setting.
      if (SLUG.test(text)) {
        // Straight on into another place is still a cut: the last frame of the one shows nothing of the other, and often nobody.
        current.place = placeNamed(text);
        const goesOn = CONTINUOUS.test(text) && !current.hard && current.place === drafts.at(-2)?.place;
        text = slugWords(text);
        if (drafts.length > 1) { current.hard = true; if (goesOn) current.goesOn = true; }
      }
      else if (isTitle(text) && !current.title) current.title = text;
    } else if (LONE_CUT.test(text)) { current.hard = true; continue; }
    if (!text) continue;
    const kind = LABEL.exec(raw)?.[1]?.toUpperCase() ?? "";
    if (kind === "END" || kind === "ENDS") { current.end.push(tidy(text.replace(LABEL, ""))); continue; }
    if (kind === "CAMERA" || kind === "CAM") current.camera.push(tidy(text.replace(LABEL, "")));
    current.lines.push(text);
  }

  // A scene that only says when it starts lasts until the next one starts.
  drafts.forEach((draft, i) => {
    const next = drafts.slice(i + 1).find((row) => row.startSec !== null)?.startSec ?? null;
    if (draft.startSec !== null && draft.endSec === null && next !== null && next > draft.startSec) draft.endSec = next;
  });
  // A closing line that only says how long the film is or how many shots it has ("About 30 seconds, 6 shots.") is a note
  // about the film, not part of its last scene: left in, it was sent to the video model as that scene's words.
  const last = drafts.at(-1);
  while (last && last.lines.length > 1 && FILM_NOTE.test(last.lines.at(-1)!)) said.push(last.lines.pop()!);
  const note = said.join("\n").trim();
  const read = drafts
    .map((draft): ScriptScene => {
      // A title is a label, not something to film. It is dropped when the scene has a body of its own to send.
      const body = draft.lines.some((row) => row !== draft.title && row.split(/\s+/).length >= 6);
      const kept = draft.title && body && draft.lines[0] === draft.title ? draft.lines.slice(1) : draft.lines;
      const text = kept.join("\n").trim();
      const exact = draft.startSec !== null && draft.endSec !== null && draft.endSec > draft.startSec ? draft.endSec - draft.startSec : draft.lengthSec;
      return {
        text,
        startSec: draft.startSec,
        endSec: draft.endSec,
        durationSec: exact !== null && exact > 0 ? Math.max(1, Math.round(exact)) : null,
        camera: draft.camera.join(" "),
        endState: draft.end.join(" "),
        cut: draft.hard || /\b(?:hard cut|cut to)\b/i.test(text) ? "hard" : null,
        ...(draft.goesOn ? { goesOn: true as const } : {}),
        ...(draft.shot ? { single: true, view: true as const } : {}),
        ...(draft.part ? { part: draft.part } : {}),
      };
    })
    .filter((scene) => scene.text || scene.endState);
  const counted = statedLength(note)?.shots === read.length;
  const scenes = read.map((scene) => ((scene.single || counted) && !ASKS_CUTS.test(scene.text) ? { ...scene, single: true } : (({ single: _single, view: _view, ...open }) => open)(scene)));
  if (scenes.length < (single ? 1 : 2)) return readBlocks(input);
  const timed = scenes.filter((scene) => scene.durationSec !== null);
  const lastEnd = scenes.reduce<number | null>((max, scene) => (scene.endSec !== null && (max === null || scene.endSec > max) ? scene.endSec : max), null);
  const scriptSec = lastEnd ?? (timed.length === scenes.length ? timed.reduce((sum, scene) => sum + (scene.durationSec ?? 0), 0) : null);
  return { kind: "script", scenes, scriptSec, note };
}

/** One numbered piece of a scene: a sentence, a clause where someone new acts, or a spoken line. The words are the writer's. */
export type ScriptPart = { text: string; /** What stood between it and the piece after it. */ glue: string };

/** A labelled line that says one thing, however many sentences it takes. */
const WHOLE_LABEL = /^\s*(?:CAMERA|CAM|SHOT|AUDIO|SOUND|SFX|VO|DIALOGUE|LIGHT(?:ING)?|MOOD)\s*:/i;
const NAME = String.raw`\p{Lu}[\p{Lu}\d.'’ -]{0,30}?`;
const AFTER_NAME = String.raw`(?:\s*\([^)\n]*\))?`;
/** `JUNO: Leave it alone.` A script writes its lines with quotation marks or without them. */
const SPEAKS_AFTER_COLON = new RegExp(`^\\s*(${NAME})${AFTER_NAME}\\s*:\\s*(\\S.*)$`, "u");
/** A name alone on its line, as a screenplay sets it, with the words under it. */
const NAME_ALONE = new RegExp(`^\\s*(${NAME})${AFTER_NAME}\\s*$`, "u");
const PARENTHETICAL = /^\s*\([^)]*\)\s*$/;

/** Who speaks on this line or, when the line is only their name, on the one under it. Null when nobody does. */
function spokenAt(lines: readonly string[], i: number): { who: string; line: string; /** How many lines of the text it takes. */ takes: number; /** What stands after its quotation marks on the same row. */ after?: string } | null {
  const said = SPEAKS_AFTER_COLON.exec(lines[i]!);
  // A line in quotation marks is its quoted words; what comes after them is not said by whoever says it.
  if (said && !NOT_A_SPEAKER.test(said[1]!.trim())) {
    const quoted = /^["“]([^"”]+)["”](.*)$/.exec(said[2]!);
    return { who: said[1]!.trim(), line: quoted?.[1]?.trim() ?? said[2]!.trim(), takes: 1, ...(quoted?.[2]?.trim() ? { after: quoted[2] } : {}) };
  }
  const name = NAME_ALONE.exec(lines[i]!)?.[1]?.trim();
  if (!name || name.length < 2 || name.split(/\s+/).length > 3 || NOT_A_SPEAKER.test(name)) return null;
  let at = i + 1;
  while (at < lines.length && PARENTHETICAL.test(lines[at]!)) at += 1;
  const words = lines[at]?.trim() ?? "";
  // Words under a name are speech only when they read as a sentence: a title in capitals over the scene's first line is not.
  return words && /\p{Ll}/u.test(words) && !LABEL.test(words) && at - i <= 2 ? { who: name, line: words.replace(/^["“]|["”]$/g, ""), takes: at - i + 1 } : null;
}

/** Every spoken line of a script's text, word for word, with who says it. */
export function scriptLines(text: string): Array<{ who: string; line: string }> {
  const out: Array<{ who: string; line: string }> = [];
  const lines = text.split("\n");
  const rest: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const said = spokenAt(lines, i);
    if (!said) { rest.push(lines[i]!); if (extractDialogue(lines[i]!).length) out.push(...extractDialogue(lines[i]!)); continue; }
    out.push({ who: said.who, line: said.line });
    // Somebody may answer on the same row: a name in capitals, as a script has it. Any other quotation there is something seen.
    if (said.after) out.push(...extractDialogue(said.after).filter((row) => row.who && row.who === row.who.toUpperCase()));
    i += said.takes - 1;
  }
  return out.filter((row, i) => out.findIndex((other) => other.line === row.line && other.who === row.who) === i);
}
/** Someone starts to act: a name, or something of theirs, and a verb. `Grim rolls`, `Volt's shoulder cannon fires`. */
const ACTS = String.raw`\p{Lu}[\p{L}’'-]*(?:['’]s(?:\s+[\p{Ll}-]+){1,2})?\s+\p{Ll}[\p{L}-]*s\b`;
const NEXT_ACTS = new RegExp(`^${ACTS}`, "u");
const ABBREVIATION = /(?:\b(?:Mr|Mrs|Ms|Dr|St|Prof|Sr|Jr|vs|No|INT|EXT|approx)|\b\p{L})\.$/u;

/**
 * Text in numbered pieces small enough for a shot each: its sentences, and inside a sentence each clause that hands the action
 * to someone new ("Volt lands first, Grim rolls out of the landing"). A spoken line is never split, nor is anything in quotes.
 * Put back together with their glue, the pieces are the text as it was.
 */
export function scriptParts(text: string): ScriptPart[] {
  const out: ScriptPart[] = [];
  const lines = text.split("\n");
  let spokenTo = -1;
  lines.forEach((line, i) => {
    if (i <= spokenTo) return;
    const said = spokenAt(lines, i);
    spokenTo = said ? i + said.takes - 1 : i;
    const end = spokenTo < lines.length - 1 ? "\n" : "";
    if (said || WHOLE_LABEL.test(line)) { const whole = lines.slice(i, spokenTo + 1).join("\n").trim(); if (whole) out.push({ text: whole, glue: end }); return; }
    // Quoted words keep their length and lose their stops, so nothing inside them reads as a break.
    const plainLine = line.replace(/["“][^"”\n]*["”]/g, (quote) => `"${"q".repeat(Math.max(0, quote.length - 2))}"`);
    let from = 0;
    const cut = (at: number, next: number) => { const piece = line.slice(from, at).trim(); if (piece) { out.push({ text: piece, glue: " " }); from = next; } };
    for (const m of plainLine.matchAll(/([.!?…]["”’)]*|[;,:])\s+/g)) {
      const at = m.index! + m[1]!.length, next = m.index! + m[0].length;
      const before = plainLine.slice(from, at), after = plainLine.slice(next);
      if (!after) continue;
      const mark = m[1]![0]!;
      if (/[.!?…]/.test(mark) ? !ABBREVIATION.test(before) && /^["“‘(]?[\p{Lu}\d]/u.test(after)
        // A clause is its own piece only where someone new acts and someone was already acting: "At dawn, Paris wakes" is one.
        : mark === ";" || (NEXT_ACTS.test(after) && (mark === ":" || NEXT_ACTS.test(before.trimStart())))) cut(at, next);
    }
    const rest = line.slice(from).trim();
    if (rest) out.push({ text: rest, glue: end });
    else if (out.length) out[out.length - 1]!.glue = end;
  });
  if (out.length) out[out.length - 1]!.glue = "";
  return out;
}

/** The writer's words for these parts, in order, as they stood. A piece that ended on a comma or a colon ends the shot. */
export function partsText(parts: readonly ScriptPart[], numbers: readonly number[]): string {
  const said = numbers.map((n, i) => { const part = parts[n - 1]; return part ? `${part.text}${i === numbers.length - 1 ? "" : numbers[i + 1] === n + 1 ? part.glue || " " : " "}` : ""; }).join("").trim();
  return said.replace(/\s*[,;:]$/, ".");
}

/** Paragraphs of unmarked writing, or null when it is short enough to be a brief the model should write from. */
export function readBlocks(input: string): ScriptRead {
  const text = input.replace(/\r\n?/g, "\n");
  let blocks = text.split(/\n\s*\n/).map((row) => row.split("\n").filter((line) => !INTERFACE.test(line)).join("\n").trim()).filter(Boolean);
  if (blocks.length < 2) blocks = text.split("\n").map((row) => row.trim()).filter((row) => row && !INTERFACE.test(row));
  const long = blocks.length >= 4 || (blocks.length >= 2 && text.length > 1500);
  return long ? { kind: "text", blocks } : { kind: "brief" };
}
