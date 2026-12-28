import { extractDialogue, scriptLines, withLinesChanged, withLinesPlaced, type Shot } from "@riff/core";

/** A line someone says in a shot, word for word, and how they say it. */
export type SpokenLine = { who: string; line: string; delivery?: string };

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const is = (a: SpokenLine, b: SpokenLine) => a.line === b.line && same(a.who, b.who);
const literal = (text: string) => text.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Where a run of action says when each of its camera angles is on screen. */
const CLOCK = /\[\d+(?:\.\d+)?-\d+(?:\.\d+)?s\]/g;
/** What a script puts between a name and its colon: how the line is said, or where it is heard from. */
const ASIDE = String.raw`(?:[ \t]*\([^)\n]*\))?`;
/** Where a line without quotation marks ends: with its row, or before the next camera angle or the next name in capitals. */
const ENDS = String.raw`[ \t]*(?:\n|$|\[\d|\p{Lu}[\p{Lu}\d.'’ -]{1,30}${ASIDE}[ \t]*:)`;
const LINE_ENDS = `(?=${ENDS})`;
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
 * Who a line is said by, where the row it stands on begins with what happens: "Mara points at the door. MARA" is MARA. A name
 * the film knows is taken whole, and so is one that only has a point in it ("DR. KANE").
 */
function speakerOf(who: string, known: readonly string[]): string {
  const names = (name: string) => known.some((one) => same(one, name)), acts = (name: string) => /(?:^|\s)\p{Ll}/u.test(name);
  const ends = names(who) ? [] : [...who.matchAll(/[.!?…;"”\]]\s+/gu)].map((end) => who.slice(end.index + end[0].length)).filter((name) => name.trim());
  return ends.find(names) ?? (acts(who) ? ends.find((name) => !acts(name)) ?? ends.at(-1) : undefined) ?? who;
}

/**
 * The words with every line that follows what happens on its row set on a row of its own, where a script has it. Without
 * quotation marks nothing else tells it from the action, so only a name the film knows, in capitals, starts one.
 */
function linesOnRows(words: string, people: readonly string[]): string {
  const names = [...new Set(people.map((name) => name.trim().toUpperCase()).filter(Boolean))].sort((a, b) => b.length - a.length).map(literal).join("|");
  if (!names) return words;
  return words.replace(new RegExp(String.raw`([.!?…;"”\])][ \t]+)((?:${names})${ASIDE}[ \t]*:[ \t]*[^\s"“][^\n]*?)${LINE_ENDS}`, "gu"), "$1\n$2\n");
}

/**
 * The lines a shot's new words set for someone, with how each was said before where it is the same line. In quotation marks
 * under a name it is a line whoever says it; without them, only for someone the film knows (`known`), since "WIDE SHOT: the
 * street at dawn" is a direction and nobody says it.
 */
export function linesInWords(words: string, before: readonly SpokenLine[], known: readonly string[] = []): SpokenLine[] {
  const people = [...known, ...before.map((old) => old.who)];
  const spoken = (row: SpokenLine) => row.who.trim() && (quotes(words, row.line).length > 0 || people.some((name) => same(name, row.who)));
  return scriptLines(linesOnRows(words, people)).map((row) => ({ ...row, who: speakerOf(row.who, people) })).filter(spoken).map((row) => {
    const was = before.find((old) => is(old, row)) ?? before.find((old) => same(old.line, row.line));
    // Under the name as the film has it, however the script writes it.
    return { who: people.find((name) => same(name, row.who)) ?? row.who, line: row.line, ...(was?.delivery ? { delivery: was.delivery } : {}) };
  });
}

/**
 * The words with quotation marks round each of these lines that something else follows on its row. In a take with no cut in it nothing
 * says where a line without them ends, and all that happens after it was read as spoken. One that ends where its row, its angle or
 * the next name does stays as it is written.
 */
export function withLinesMarked(words: string, lines: readonly SpokenLine[]): string {
  return lines.reduce((out, row) => {
    const who = row.who.trim(), line = row.line.trim();
    // "Yes" is no line where the words have her say "Yes I did": only one that ends a sentence can be told from what follows.
    if (!who || !/[.!?…—]$/.test(line)) return out;
    const names = [...new Set([who, who.toUpperCase()])].map(literal).join("|");
    return out.replace(new RegExp(String.raw`((?:^|\n|[.!?…;"”\]])[ \t]*(?:${names})${ASIDE}[ \t]*:[ \t]*)${literal(line)}(?!${ENDS})(?=\s)`, "gu"), (_all, lead: string) => `${lead}"${line}"`);
  }, words);
}

/** Every place the words set a line under its own speaker's name, as a script does, also after what happens on the same row. The whole line, never the start of a longer one. */
function linesAt(words: string, row: SpokenLine): Array<{ at: number; length: number }> {
  const who = row.who.trim();
  if (!who || !row.line.trim()) return [];
  const names = [...new Set([who, who.toUpperCase(), who.toLowerCase().replace(/(^|\s)\p{L}/gu, (letter) => letter.toUpperCase())])].map(literal).join("|");
  const aside = String.raw`\([^)\n]*\)`, line = literal(row.line);
  const set = new RegExp(String.raw`(^|\n|[.!?…;"”\]]\s+)([ \t]*(?:${names})(?:[ \t]*${aside})?[ \t]*(?::[ \t]*|\n(?:[ \t]*${aside}[ \t]*\n)?[ \t]*)(?:["“]${line}["”]|${line}${LINE_ENDS}))`, "gu");
  return [...words.matchAll(set)].map((found) => ({ at: found.index + found[1]!.length, length: found[2]!.length }));
}
const lineAt = (words: string, row: SpokenLine) => linesAt(words, row)[0] ?? null;

/**
 * What a shot says once a person has changed its words. A line that stood in the words follows them: changed there it is
 * changed, and taken out it is not said. One the words never held is sent beside them, and stays. With the shot's own list left
 * as it was, a clip was told to say the old line and the new one.
 */
export function linesAfterWords(words: { before: string; after: string }, was: readonly SpokenLine[], known: readonly string[] = []): SpokenLine[] {
  const read = linesInWords(words.after, was, known), out: SpokenLine[] = [];
  // A line that still stands in the words is still said, in whatever form its name is written there.
  const stands = was.filter((row) => !read.some((next) => is(next, row)) && lineAt(words.after, row));
  const place = (row: SpokenLine) => lineAt(words.after, row)?.at ?? words.after.indexOf(row.line);
  const now = stands.length ? [...read, ...stands].sort((a, b) => place(a) - place(b)) : read;
  for (const row of was) {
    if (!now.some((next) => is(next, row)) && !lineAt(words.before, row) && !quotes(words.before, row.line).length) { out.push({ ...row }); continue; }
    const next = now.shift();
    // Said by the same person in its place, a new line is said the way the old one was.
    if (next) out.push(next.delivery || !row.delivery || !same(next.who, row.who) ? next : { ...next, delivery: row.delivery });
  }
  return [...out, ...now];
}

/** A shot's spec saying these lines. Cut between angles, each keeps the angle of the one it takes the place of: a line in no angle's list went to the first. */
export function specWithLines(spec: Shot["spec"] | undefined, was: readonly SpokenLine[], now: readonly SpokenLine[]): NonNullable<Shot["spec"]> {
  const angles = spec?.angles?.length ? (was.length === now.length ? withLinesChanged(spec.angles, was, now) : withLinesPlaced(spec.angles, now)) : null;
  return { ...(spec ?? {}), sound: { ...(spec?.sound ?? {}), dialogue: now.map((row) => ({ ...row })) }, ...(angles ? { angles } : {}) } as NonNullable<Shot["spec"]>;
}

/**
 * A shot's words with its lines changed from `before` to `after`. A line keeps its place in the words: a new one goes where the
 * one it takes the place of stood, in the form the writer gave it, else beside the line it comes after; one that is no longer
 * said goes, and lines given in another order change places. Lines the words do not hold are sent beside them, so nothing is
 * written for those. Null when a line stands inside a sentence in a way that only rewriting the sentence can change.
 */
export function wordsWithLines(words: string, before: readonly SpokenLine[], after: readonly SpokenLine[]): string | null {
  let out = words;
  const held = before.some((row) => lineAt(out, row) || quotes(out, row.line).length > 0);
  // Which new line each old one is, or gives its place to: the same line, else one the same person says, else any that is left.
  // The same line said twice is two lines, so each is matched once.
  const fresh = new Set(after.keys()), to: Array<number | undefined> = before.map(() => undefined);
  const match = (fits: (row: SpokenLine, next: SpokenLine) => boolean) => before.forEach((row, i) => {
    const at = to[i] === undefined ? [...fresh].find((n) => fits(row, after[n]!)) : undefined;
    if (at !== undefined) { to[i] = at; fresh.delete(at); }
  });
  match(is);
  const gone = [...before.entries()].filter(([i]) => to[i] === undefined);
  match((row, next) => same(next.who, row.who));
  match(() => true);
  for (const [i, row] of gone) {
    const next = after[to[i] ?? -1], set = lineAt(out, row), inside = set ? [] : quotes(out, row.line);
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
  // How a line is said is changed where the writer put it, beside the name.
  for (const [i, row] of before.entries()) {
    const next = after[to[i] ?? -1], set = row.delivery && next?.delivery && next.delivery !== row.delivery ? lineAt(out, next) : null;
    if (set) out = `${out.slice(0, set.at)}${out.slice(set.at, set.at + set.length).replace(`(${row.delivery})`, () => `(${next!.delivery})`)}${out.slice(set.at + set.length)}`;
  }
  for (const i of held ? fresh : []) {
    // The words may have it already, under its speaker's name, where the list of lines did not.
    if (linesAt(out, after[i]!).length > after.slice(0, i).filter((other) => is(other, after[i]!)).length) continue;
    const angles = [...out.matchAll(CLOCK)].map((mark, n, all) => ({ from: mark.index + mark[0].length, to: all[n + 1]?.index ?? out.length }));
    // A run of action has its lines in its angles: a new one is said in the first angle that has none, else in the last.
    const free = angles.length ? angles.find((angle) => !/["“]/.test(out.slice(angle.from, angle.to))) ?? angles.at(-1)! : null;
    const last = i > 0 ? lineAt(out, after[i - 1]!) : null, next = !last && after[i + 1] ? lineAt(out, after[i + 1]!) : null;
    const at = last ? last.at + last.length : next ? next.at : out.trimEnd().length;
    out = free ? `${out.slice(0, free.to).trimEnd()} ${asScript(after[i]!)} ${out.slice(free.to)}` : `${out.slice(0, at)}\n${asScript(after[i]!)}\n${out.slice(at)}`;
  }
  const order = to.flatMap((at) => at ?? []);
  if (order.some((at, i) => i > 0 && at < order[i - 1]!)) {
    // Said in another order: each goes to the place in the words that its turn has.
    const turns = after.flatMap((row, i) => {
      const set = linesAt(out, row)[after.slice(0, i).filter((other) => is(other, row)).length];
      return set ? [{ row, ...set, text: out.slice(set.at, set.at + set.length) }] : quotes(out, row.line).length ? [null] : [];
    });
    const places = turns.flatMap((turn) => turn ?? []).sort((a, b) => a.at - b.at);
    if (places.length < turns.length) return null;
    for (const [i, { at, length }] of [...places.entries()].reverse()) {
      const { row, text } = turns[i]!, rest = out.slice(at + length);
      // Without quotation marks a line ends where its row does, so one that moves into a row is given them.
      out = `${out.slice(0, at)}${/["”]$/.test(text) || /^[ \t]*(?:\n|$)/.test(rest) ? text : asScript(row)}${rest}`;
    }
  }
  return tidy(out);
}
