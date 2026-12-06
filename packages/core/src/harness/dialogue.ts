export type DialogueLine = { who: string; line: string };

/**
 * The words with spoken lines taken out, for a still: a picture model draws quoted words as captions or speech bubbles.
 * Speaker lines (`MAYA: "Hi"`) go whole; a quote inside a sentence leaves the sentence. The voice track keeps the lines.
 */
export function withoutSpokenLines(text: string): string {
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
  return out.slice(0, 6);
}
