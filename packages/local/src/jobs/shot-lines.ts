import { extractDialogue, scriptLines, type Shot } from "@riff/core";

/** A line someone says in a shot, word for word, and how they say it. */
export type SpokenLine = { who: string; line: string; delivery?: string };

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const is = (a: SpokenLine, b: SpokenLine) => a.line === b.line && same(a.who, b.who);
const literal = (text: string) => text.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Where a run of action says when each of its camera angles is on screen. */
const CLOCK = /\[\d+(?:\.\d+)?-\d+(?:\.\d+)?s\]/g;
const asScript = (row: SpokenLine) => `${row.who.trim().toUpperCase()}: "${row.line}"`;
const tidy = (text: string) => text.replace(/[ \t]{2,}/g, " ").replace(/[ \t]*\n(?:[ \t]*\n)+/g, "\n").trim();
/** Every place the words hold this very line in quotation marks. */
const quotes = (words: string, line: string) => [...words.matchAll(new RegExp(`(["“])${literal(line)}(?=["”])`, "gu"))].map((found) => found.index + found[1]!.length);

/** The lines a shot says now: its own, else the ones quoted in its words, as they are read when it is made. */
export function linesOf(shot: Pick<Shot, "prompt" | "spec">): SpokenLine[] {
  const own = shot.spec?.sound?.dialogue ?? [];
  return own.length ? own.map((row) => ({ ...row })) : extractDialogue(shot.prompt).filter((row) => row.who);
}

/**
 * The lines a shot's new words set for someone, with how each was said before where it is the same line. In quotation marks
 * under a name it is a line whoever says it; without them, only for someone the film knows (`known`), since "WIDE SHOT: the
 * street at dawn" is a direction and nobody says it.
 */
export function linesInWords(words: string, before: readonly SpokenLine[], known: readonly string[] = []): SpokenLine[] {
  const spoken = (row: SpokenLine) => row.who.trim() && (quotes(words, row.line).length > 0 || [...known, ...before.map((old) => old.who)].some((name) => same(name, row.who)));
  return scriptLines(words).filter(spoken).map((row) => {
    const was = before.find((old) => is(old, row)) ?? before.find((old) => same(old.line, row.line));
    return { who: was && same(was.who, row.who) ? was.who : row.who, line: row.line, ...(was?.delivery ? { delivery: was.delivery } : {}) };
  });
}

/** Where the words set a line under its own speaker's name, as a script does. The whole line, never the start of a longer one. */
function lineAt(words: string, row: SpokenLine): { at: number; length: number } | null {
  const who = row.who.trim();
  if (!who || !row.line.trim()) return null;
  const names = [...new Set([who, who.toUpperCase(), who.toLowerCase().replace(/(^|\s)\p{L}/gu, (letter) => letter.toUpperCase())])].map(literal).join("|");
  const aside = String.raw`\([^)\n]*\)`, line = literal(row.line);
  const found = new RegExp(String.raw`(^|\n|[.!?…;"”\]]\s+)([ \t]*(?:${names})(?:[ \t]*${aside})?[ \t]*(?::[ \t]*|\n(?:[ \t]*${aside}[ \t]*\n)?[ \t]*)(?:["“]${line}["”]|${line}(?=[ \t]*(?:\n|$))))`, "u").exec(words);
  return found ? { at: found.index + found[1]!.length, length: found[2]!.length } : null;
}

/**
 * A shot's words with its lines changed from `before` to `after`. A line keeps its place in the words: a new one goes where the
 * one it takes the place of stood, in the form the writer gave it, and one that is no longer said goes. Lines the words do not
 * hold are sent beside them, so nothing is written for those. Null when a line stands inside a sentence in a way that only
 * rewriting the sentence can change.
 */
export function wordsWithLines(words: string, before: readonly SpokenLine[], after: readonly SpokenLine[]): string | null {
  let out = words;
  const held = before.some((row) => lineAt(out, row) || quotes(out, row.line).length > 0);
  // The same line said twice is two lines, so each is matched once.
  const fresh = [...after], gone = before.filter((row) => { const at = fresh.findIndex((next) => is(row, next)); if (at >= 0) fresh.splice(at, 1); return at < 0; });
  // A new line takes the place of one the same person said, where there is one.
  const place = new Map<SpokenLine, SpokenLine>();
  for (const row of gone) { const at = fresh.findIndex((next) => same(next.who, row.who)); if (at >= 0) place.set(row, fresh.splice(at, 1)[0]!); }
  for (const row of gone) if (!place.has(row) && fresh.length) place.set(row, fresh.shift()!);
  for (const row of gone) {
    const next = place.get(row), set = lineAt(out, row), inside = set ? [] : quotes(out, row.line);
    if (set) {
      const as = out.slice(set.at, set.at + set.length), at = as.lastIndexOf(row.line);
      const put = !next ? "" : same(next.who, row.who) ? `${as.slice(0, at)}${next.line}${as.slice(at + row.line.length)}` : `${/^\s*/.exec(as)![0]}${asScript(next)}`;
      out = `${out.slice(0, set.at)}${put}${out.slice(set.at + set.length)}`;
    } else if (inside.length) {
      // Said twice, or by two people, there is no telling which is meant.
      if (!next || !same(next.who, row.who) || inside.length > 1 || before.some((other) => other !== row && other.line === row.line)) return null;
      out = `${out.slice(0, inside[0]!)}${next.line}${out.slice(inside[0]! + row.line.length)}`;
    }
  }
  if (fresh.length && held) {
    // A run of action has its lines in its angles: a new one is said in the first angle that has none, else in the last.
    for (const row of fresh) {
      const at = [...out.matchAll(CLOCK)].map((mark, i, all) => ({ from: mark.index + mark[0].length, to: all[i + 1]?.index ?? out.length }));
      const free = at.length ? at.find((angle) => !/["“]/.test(out.slice(angle.from, angle.to))) ?? at.at(-1)! : null;
      out = free ? `${out.slice(0, free.to).trimEnd()} ${asScript(row)} ${out.slice(free.to)}` : `${out.trimEnd()}\n${asScript(row)}`;
    }
  }
  return tidy(out);
}
