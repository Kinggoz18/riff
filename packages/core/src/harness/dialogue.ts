export type DialogueLine = { who: string; line: string };

/** Words between quotation marks. A mark right after a figure is inches (`a 27" screen`), which neither opens a quotation nor closes one the sentence goes on in. */
const QUOTED = /(?<![\d\p{L}])["“](?:[^"”]|(?<=\d)["”](?=[\s,]+\p{Ll}))*["”]/gu;
/** An opening mark after the last closing one opens nothing, and is set aside: a page of them was read to its end from each. */
const STRAY = "\u0002";
function withoutStray(text: string): string {
  const closed = Math.max(text.lastIndexOf('"'), text.lastIndexOf("”")) + 1;
  return text.slice(0, closed) + text.slice(closed).replaceAll("“", STRAY);
}
/** The words with everything quoted in them covered up, letter for letter, so that marks and names inside a spoken line are read as speech and not as the text's own. */
export const covered = (text: string): string => withoutStray(text).replace(QUOTED, (quote) => "\u0001".repeat(quote.length)).replaceAll(STRAY, "“");
/** What is quoted in the words, without its marks, in order. */
export const quotedIn = (text: string): string[] => (withoutStray(text).match(QUOTED) ?? []).map((quote) => quote.slice(1, -1).trim()).filter(Boolean);

/** What a script writes before a colon, or alone in capitals, that is not a person speaking. */
export const NOT_A_SPEAKER = /^(?:open(?:ing)?|action|camera|cam|ends?|close|shot|visuals?|video|audio|sound|sfx|fx|vfx|dialogue|light(?:ing)?|mood|scene|step|setting|location|place|time|title|super|text|caption|logo|graphic|music|style|look|tone|note|notes|cut to|fade (?:in|out)|smash cut|int|ext|format|length|duration|run ?time|total(?: time| length)?|cast|characters?|props?|colou?rs?|transition|montage|cta|call to action|hook|problem|pain point|solution|proof|results?|benefits?|features?|offer|payoff|intro|outro)$/i;
const SPOKEN_ROW = /^[ \t]*(\p{Lu}[\p{Lu}\d.'’ -]{1,30}?)(?:[ \t]*\([^)\n]*\))?[ \t]*:[ \t]*\S[^\n]*$/gmu;
/** The same inside a longer label ("TOTAL RUNTIME", "VIDEO LENGTH", "SHOT COUNT"): words about the film, which nobody is called. */
const ABOUT_THE_FILM = /\b(?:run(?:ning)?[ -]?times?|trt|timing|length|duration|(?:shot|scene|clip) count|logline|synopsis|premise|idea|concept|brief|treatment|summary|aspect|ratio|format|audience|objective|deliverables?|platform|genre)\b/i;
/** A script's words without what anybody says in it, whichever way it sets a line: in quotation marks, or after a name in capitals. */
export function withoutSpeech(text: string): string {
  const closed = text.lastIndexOf("”") + 1;
  return `${text.slice(0, closed)}${text.slice(closed).replaceAll("“", " ")}`.replace(/"[^"]*"|“[^”]*”/g, " ").replace(SPOKEN_ROW, (row: string, name: string) => (NOT_A_SPEAKER.test(name.replace(/\s*\d+$/, "").trim()) || ABOUT_THE_FILM.test(name) ? row : " "));
}

/** Who says the next words, as a script sets it anywhere in a row: "HERON (V.O.): ...", "VERA (politely): ...". */
const SPEAKS = /(^|[.!?…;"”]\s{1,3}|\]\s{0,2})([ \t]{0,8}\p{Lu}[\p{Lu}\d'’-]+\.?(?: [\p{Lu}\d][\p{Lu}\d'’-]*\.?){0,3})[ \t]{0,3}(?:\(([^()\n]{0,160})\))?[ \t]{0,3}:(?=\s)/gu;
const HEARD_ONLY = /(?:^|[^\p{L}])(?:v\.? ?o|o\.? ?s|o\.? ?c)\.?(?![\p{L}])|\bvoice[- ]?over\b|\boff[- ]?(?:screen|camera)\b/iu;
/** Riff's own directions, which follow a scene's last line in the same row. */
const DIRECTIONS = /(?:^|\s)(?:Lens|Opens with|Motion|Blocking|Ends with|Setting|Scene|Scene lighting|Scene camera|Props|Colours|Sound|Mood|Lighting|Camera): |People in frame are limited to /;
/**
 * The words as they show somebody: without what is said, and without whoever is only heard saying it. "The hare got the pool" shows
 * no hare, and "HERON (V.O.): ..." no heron: sent his picture, or told what he looks like, a model draws him. Whoever speaks in the
 * picture keeps their name. Somebody left out who is there is worse than one too many, so where a line's end cannot be told it stays:
 * a quoted one ends with its quotation, and any other with its row, where it has one to itself or closes an angle. A text that is a
 * quotation from end to end is what somebody typed, and is read as it is.
 */
export function shownIn(text: string): string {
  const masked = covered(text);
  if (!/\p{L}{2}/u.test(masked)) return text;
  return masked.split(/(\n|(?=\[\d))/).map((piece) => {
    const lines = [...piece.matchAll(SPEAKS)].filter((found) => { const name = found[2]!.trim(); return !NOT_A_SPEAKER.test(name.replace(/\s*\d+$/, "").trim()) && !ABOUT_THE_FILM.test(name); });
    if (!lines.length) return piece;
    const starts = lines.map((found) => found.index + found[1]!.length), scripted = /^\[\d/.test(piece) || !piece.slice(0, starts[0]).trim();
    let out = "", at = 0;
    lines.forEach((found, i) => {
      const said = found.index + found[0].length, next = starts[i + 1] ?? piece.length, quoted = /^\s*\u0001+/.exec(piece.slice(said));
      out += `${piece.slice(at, starts[i])}${HEARD_ONLY.test(found[3] ?? "") ? "" : `${found[2]!.trim()}.`}`;
      at = quoted ? said + quoted[0].length : scripted ? said + (DIRECTIONS.exec(piece.slice(said, next))?.index ?? next - said) : said;
    });
    return `${out}${piece.slice(at)}`;
  }).join("").replace(/\u0001+/g, " ");
}

/** Where a script sets a line in its own way, and what it says beside the name. */
export type ScriptedLine = { at: number; length: number; /** `JUNO (V.O.)`: heard, not seen. */ offScreen: boolean; /** `JUNO (quietly)`: the writer's own word on how it is said. */ manner: string; /** Who says it, as the script has the name. */ name: string };

/**
 * A known line where the words set it as a script does: `JUNO: Leave it alone.`, with quotation marks or without, or with the
 * name on the row above it. Null when the words do not have it, or say it in a sentence of their own.
 */
export function scriptedLine(text: string, line: string): ScriptedLine | null {
  const said = line.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (!said) return null;
  const aside = String.raw`\(([^)\n]*)\)`;
  // A name and nothing more: "Juno", "DR. KANE", "Old Man 2". "Juno says" is a sentence.
  const word = String.raw`\p{Lu}[\p{L}\d'’-]*\.?`;
  const name = String.raw`${word}(?: (?:${word}|#?\d+|of|the)){0,3}`;
  const found = new RegExp(String.raw`(^|\n|[.!?…;]["”]?\s+(?!\s))([ \t]*(${name})(?:[ \t]*${aside})?[ \t]*(?::[ \t]*|\n(?:[ \t]*${aside}[ \t]*\n)?[ \t]*)["“]?${said}["”]?)`, "u").exec(text);
  if (!found) return null;
  const notes = [found[4], found[5]].map((note) => (note ?? "").trim()).filter(Boolean);
  const place = /^(?:v\.? ?o\.?|o\.? ?s\.?|o\.? ?c\.?|off[- ]?(?:screen|camera))$/i;
  return { at: found.index + found[1]!.length, length: found[2]!.length, offScreen: notes.some((note) => place.test(note)), manner: notes.filter((note) => !place.test(note) && !/^cont['’]?d\.?$/i.test(note)).join(", "), name: found[3]!.trim() };
}

/**
 * The words with spoken lines taken out, for a still: a picture model draws quoted words as captions or speech bubbles.
 * Speaker lines (`MAYA: "Hi"`) go whole; a quote inside a sentence leaves the sentence. The voice track keeps the lines.
 * `lines` are the shot's own, so one a script writes without quotation marks goes too.
 */
export function withoutSpokenLines(text: string, lines: ReadonlyArray<{ line: string }> = []): string {
  for (const row of lines) for (let set = scriptedLine(text, row.line); set; set = scriptedLine(text, row.line)) text = `${text.slice(0, set.at)}${text.slice(set.at + set.length)}`;
  return text
    .split("\n")
    .filter((row) => !/^\s*[A-Z][A-Za-z.' -]{0,30}?\s*(?:\([^)]*\)\s*)?:\s*["“]/.test(row))
    .join("\n")
    // A speaker line written after the action on the same row (`... crests flaring. MARELLA: "Don't be late."`) goes too.
    .replace(INLINE_SPEAKER, "$1")
    // "says ..." becomes "speaks"; a bare quote may be a sign or a label, so it stays.
    // Each run of spaces is tried once, from its start: tried from every space in it, a long one took minutes.
    .replace(/(?<!\s)\s+(?:says|asks|replies|whispers|shouts|answers|calls)\b[^"“\n]{0,20}["“]([^"”\n]{1,300})["”]/g, (_m, line: string) => ` speaks${/[.!?]\s*$/.test(line) ? "." : ""}`)
    .replace(/[ \t]{2,}/g, " ")
    .replace(/(?<!\s)\s+([.,;])/g, "$1")
    .trim();
}

const SPEAKER = /^\s*([A-Z][A-Za-z.' -]{0,30}?)\s*(?:\([^()\n]{1,200}\)\s*)?:\s*["“]([^"”\n]{1,300})["”]/;
/**
 * A speaker line that follows the action on the same row, as a screenplay names it: capitals, then the quoted line. Only
 * capitals count here, so a sentence that ends in a colon before a quote (`The sign reads: "OPEN"`) is not a speaker. What stands
 * before the name is looked back at and never taken: where two people speak one after the other it is the end of the first one's line.
 */
const INLINE_SPEAKER = /(^|(?<=[.!?…;"”])\s+)([A-Z][A-Z.' -]{1,30}?)\s*(?:\([^()\n]{1,200}\)\s*)?:\s*["“]([^"”\n]{1,300})["”]/g;
const SAYS = /\b([A-Z][a-z]{1,20})\s+(?:says|asks|replies|whispers|shouts|answers|calls)(?:\s+\w+){0,3}?\s*[:,]?\s*["“]([^"”\n]{1,300})["”]/g;
const BARE = /["“]([^"”\n]{2,300})["”]/g;

/**
 * Quoted lines in a shot's words, with the speaker when the text names one (`MARA: "Hi"`, `Mara says "Hi"`). A bare quote has no speaker.
 * The lines are returned exactly as written, in the language written; the shot's own text is never changed.
 */
export function extractDialogue(text: string): DialogueLine[] {
  const out: DialogueLine[] = [];
  const seen = new Set<string>();
  const add = (who: string, line: string) => { const key = line.trim(); if (key && !seen.has(key)) { seen.add(key); out.push({ who: who.trim(), line: key }); } };
  for (const row of text.split("\n")) { const m = SPEAKER.exec(row); if (m) add(m[1]!, m[2]!); }
  for (const m of text.matchAll(INLINE_SPEAKER)) add(m[2]!, m[3]!);
  for (const m of text.matchAll(SAYS)) add(m[1]!, m[2]!);
  for (const m of text.matchAll(BARE)) add("", m[1]!);
  return out;
}
