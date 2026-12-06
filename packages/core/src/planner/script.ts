import type { ShotCut } from "./world.js";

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
}

/** `text` is writing with no scene markers that is long enough to be split into shots, kept paragraph by paragraph. */
export type ScriptRead = { kind: "brief" } | { kind: "script"; scenes: ScriptScene[]; scriptSec: number | null } | { kind: "text"; blocks: string[] };

const NUM = String.raw`\d{1,2}(?::\d{2}){1,2}(?:\.\d+)?`;
const SECS = String.raw`\d+(?:\.\d+)?\s*s(?:ec(?:onds?)?)?`;
const RANGE_CLOCK = new RegExp(String.raw`[\[(]?\s*(${NUM})\s*(?:[-–—]|to)\s*(${NUM})\s*[\])]?`, "i");
const RANGE_SECS = new RegExp(String.raw`[\[(]?\s*(\d+(?:\.\d+)?)\s*s?\s*(?:[-–—]|to)\s*(\d+(?:\.\d+)?)\s*s(?:ec(?:onds?)?)?\s*[\])]?`, "i");
const LENGTH_ONLY = new RegExp(String.raw`[\[(]\s*(${SECS})\s*[\])]`, "i");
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

type Draft = { lines: string[]; camera: string[]; end: string[]; startSec: number | null; endSec: number | null; lengthSec: number | null; title: string; hard: boolean };

/**
 * A scene heading (`INT. KITCHEN - NIGHT`) in plain words a video model reads as a place and a time: `Interior, kitchen, night.`
 * It is the only line that says where and when, so it stays with the scene instead of being dropped as a title.
 */
export function slugWords(line: string): string {
  const m = /^\s*(INT\.?\s*\/\s*EXT|I\/E|INT|EXT)[.\s]+(.*)$/.exec(line.trim());
  if (!m) return line.trim();
  const side = /\//.test(m[1]!) ? "Interior and exterior" : m[1] === "INT" ? "Interior" : "Exterior";
  const parts = m[2]!.split(/\s+[-–—]\s+|\s*[-–—]{2,}\s*/).map((part) => part.trim().replace(/[.\s]+$/, "").toLowerCase()).filter(Boolean);
  return `${[side, ...parts].join(", ")}.`;
}

/** A cut marker written on the heading line (`2. Air strike hard cut`, `(hard cut)`) or alone on its own line. The scene still cuts; the words are not sent to the video model. */
const TRAILING_CUT = /(?:[\s,;:\-–—]+|\s*[(\[]\s*)(?:hard cut|cut to)\s*[)\]]?\s*$/i;
const LONE_CUT = /^[\s(\[*_-]*(?:hard cut|cut to)[\s:)\].*_-]*$/i;

/** A heading that only names the scene: a few words, no sentence. */
const isTitle = (text: string): boolean => text.length > 0 && text.split(/\s+/).length <= 6 && !/[.!?]$/.test(text);

function opensScene(line: string): boolean {
  return HEADING.test(line) || NUMBERED.test(line) || SLUG.test(line) || TIME_START.test(line);
}

/**
 * Reads pasted text as either a brief or a script. A script has at least two scene openings (numbered scenes,
 * scene headings, timestamps), or labelled parts such as OPEN / ACTION / CAMERA / END. Each scene's wording is kept.
 */
export function readScript(input: string): ScriptRead {
  const lines = input.replace(/\r\n?/g, "\n").split("\n").map(plain).filter((line) => !INTERFACE.test(line));
  const openings = lines.filter(opensScene).length;
  const labelled = lines.filter((line) => LABEL.test(line)).length;
  const opens = lines.filter((line) => /^\s*(?:\*\*)?\s*(OPEN|OPENING)\s*(?:\*\*)?\s*:/i.test(line)).length;
  if (openings < 2 && labelled < 2) return readBlocks(input);

  const drafts: Draft[] = [];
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
    // Text before the first scene, such as a document title, is not part of any scene.
    if (!current && !heading && !newOpen && openings >= 2) continue;
    if (heading || newOpen || !current) current = heading || newOpen ? start() : current ?? start();
    if (heading) {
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
      if (SLUG.test(text)) { text = slugWords(text); if (drafts.length > 1) current.hard = true; }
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
  while (last && last.lines.length > 1 && FILM_NOTE.test(last.lines.at(-1)!)) last.lines.pop();
  const scenes = drafts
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
      };
    })
    .filter((scene) => scene.text || scene.endState);
  if (scenes.length < 2) return readBlocks(input);
  const timed = scenes.filter((scene) => scene.durationSec !== null);
  const lastEnd = scenes.reduce<number | null>((max, scene) => (scene.endSec !== null && (max === null || scene.endSec > max) ? scene.endSec : max), null);
  const scriptSec = lastEnd ?? (timed.length === scenes.length ? timed.reduce((sum, scene) => sum + (scene.durationSec ?? 0), 0) : null);
  return { kind: "script", scenes, scriptSec };
}

/** Paragraphs of unmarked writing, or null when it is short enough to be a brief the model should write from. */
function readBlocks(input: string): ScriptRead {
  const text = input.replace(/\r\n?/g, "\n");
  let blocks = text.split(/\n\s*\n/).map((row) => row.split("\n").filter((line) => !INTERFACE.test(line)).join("\n").trim()).filter(Boolean);
  if (blocks.length < 2) blocks = text.split("\n").map((row) => row.trim()).filter((row) => row && !INTERFACE.test(row));
  const long = blocks.length >= 4 || (blocks.length >= 2 && text.length > 1500);
  return long ? { kind: "text", blocks } : { kind: "brief" };
}
