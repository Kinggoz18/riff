import { extractDialogue, scriptedLine, scriptLines, type Shot } from "@riff/core";

/** A line someone says in a shot, word for word, and how they say it. */
export type SpokenLine = { who: string; line: string; delivery?: string };

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
/** Where a run of action says when each of its camera angles is on screen. */
const CLOCK = /\[\d+(?:\.\d+)?-\d+(?:\.\d+)?s\]/g;
const asScript = (row: SpokenLine) => `${row.who.trim().toUpperCase()}: "${row.line}"`;
const tidy = (text: string) => text.replace(/[ \t]{2,}/g, " ").replace(/[ \t]*\n(?:[ \t]*\n)+/g, "\n").trim();

/** The lines a shot says now: its own, else the ones quoted in its words, as they are read when it is made. */
export function linesOf(shot: Pick<Shot, "prompt" | "spec">): SpokenLine[] {
  const own = shot.spec?.sound?.dialogue ?? [];
  return own.length ? own.map((row) => ({ ...row })) : extractDialogue(shot.prompt).filter((row) => row.who);
}

/** The lines a shot's new words set for someone, with how each was said before where it is the same line. */
export function linesInWords(words: string, before: readonly SpokenLine[]): SpokenLine[] {
  return scriptLines(words).filter((row) => row.who.trim()).map((row) => {
    const was = before.find((old) => same(old.line, row.line));
    return { who: was && same(was.who, row.who) ? was.who : row.who, line: row.line, ...(was?.delivery ? { delivery: was.delivery } : {}) };
  });
}

/**
 * A shot's words with its lines changed from `before` to `after`. A line keeps its place in the words: a new one goes where the
 * one it takes the place of stood, in the form the writer gave it, and one that is no longer said goes. Lines the words do not
 * hold are sent beside them, so nothing is written for those. Null when a line stands inside a sentence in a way that only
 * rewriting the sentence can change.
 */
export function wordsWithLines(words: string, before: readonly SpokenLine[], after: readonly SpokenLine[]): string | null {
  let out = words;
  const is = (a: SpokenLine, b: SpokenLine) => a.line === b.line && same(a.who, b.who);
  const old = before.filter((row) => !after.some((next) => is(row, next))), fresh = after.filter((row) => !before.some((was) => is(was, row)));
  const held = before.some((row) => out.includes(row.line));
  for (const [i, row] of old.entries()) {
    const next = fresh[i];
    const set = scriptedLine(out, row.line);
    if (set) {
      const as = out.slice(set.at, set.at + set.length);
      const put = !next ? "" : same(next.who, row.who) ? as.replace(row.line, () => next.line) : `${/^\s*/.exec(as)![0]}${asScript(next)}`;
      out = `${out.slice(0, set.at)}${put}${out.slice(set.at + set.length)}`;
    } else if (out.includes(row.line)) {
      if (!next || !same(next.who, row.who)) return null;
      out = out.replace(row.line, () => next.line);
    }
  }
  const added = fresh.slice(old.length);
  if (added.length && held) {
    // A run of action has its lines in its angles: a new one is said in the first angle that has none, else in the last.
    const marks = [...out.matchAll(CLOCK)];
    for (const row of added) {
      const at = [...out.matchAll(CLOCK)].map((mark, i, all) => ({ from: mark.index + mark[0].length, to: all[i + 1]?.index ?? out.length }));
      const free = marks.length ? at.find((angle) => !/["“]/.test(out.slice(angle.from, angle.to))) ?? at.at(-1)! : null;
      out = free ? `${out.slice(0, free.to).trimEnd()} ${asScript(row)} ${out.slice(free.to)}` : `${out.trimEnd()}\n${asScript(row)}`;
    }
  }
  return tidy(out);
}
