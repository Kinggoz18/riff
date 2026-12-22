export type DialogueLine = { who: string; line: string };

/** Where a script sets a line in its own way, and what it says beside the name. */
export type ScriptedLine = { at: number; length: number; /** `JUNO (V.O.)`: heard, not seen. */ offScreen: boolean; /** `JUNO (quietly)`: the writer's own word on how it is said. */ manner: string };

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
  const found = new RegExp(String.raw`(^|\n|[.!?…;]\s+)([ \t]*${name}(?:[ \t]*${aside})?[ \t]*(?::[ \t]*|\n(?:[ \t]*${aside}[ \t]*\n)?[ \t]*)["“]?${said}["”]?)`, "u").exec(text);
  if (!found) return null;
  const notes = [found[3], found[4]].map((note) => (note ?? "").trim()).filter(Boolean);
  const place = /^(?:v\.? ?o\.?|o\.? ?s\.?|o\.? ?c\.?|off[- ]?(?:screen|camera))$/i;
  return { at: found.index + found[1]!.length, length: found[2]!.length, offScreen: notes.some((note) => place.test(note)), manner: notes.filter((note) => !place.test(note) && !/^cont['’]?d\.?$/i.test(note)).join(", ") };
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
    .filter((row) => !/^\s*[A-Z][A-Za-z.' -]{0,30}?\s*(?:\([^)]*\))?\s*:\s*["“]/.test(row))
    .join("\n")
    // A speaker line written after the action on the same row (`... crests flaring. MARELLA: "Don't be late."`) goes too.
    .replace(INLINE_SPEAKER, "$1")
    // "says ..." becomes "speaks"; a bare quote may be a sign or a label, so it stays.
    .replace(/\s+(?:says|asks|replies|whispers|shouts|answers|calls)\b[^"“\n]{0,20}["“]([^"”\n]{1,300})["”]/g, (_m, line: string) => ` speaks${/[.!?]\s*$/.test(line) ? "." : ""}`)
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\s+([.,;])/g, "$1")
    .trim();
}

const SPEAKER = /^\s*([A-Z][A-Za-z.' -]{0,30}?)\s*(?:\((?:O\.S\.|V\.O\.|CONT'D)\))?\s*:\s*["“]([^"”\n]{1,300})["”]/;
/**
 * A speaker line that follows the action on the same row, as a screenplay names it: capitals, then the quoted line. Only
 * capitals count here, so a sentence that ends in a colon before a quote (`The sign reads: "OPEN"`) is not a speaker.
 */
const INLINE_SPEAKER = /(^|[.!?…;]\s+)([A-Z][A-Z.' -]{1,30}?)\s*(?:\((?:O\.S\.|V\.O\.|CONT'D)\))?\s*:\s*["“]([^"”\n]{1,300})["”]/g;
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
