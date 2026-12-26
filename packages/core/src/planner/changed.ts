import type { ShotSpec } from "../harness/spec.js";

/**
 * Somebody who does not look as their own picture has them: another form, another size or colour, a costume, a disguise. Their
 * picture still says whose face it is, and nothing else. Held to all of it, a man turned chalk white was drawn in his own colours,
 * and one swollen to twice his size was drawn at his own, whatever the shot's words said.
 */
export type Changed = { label: string; look: string };
/** What a shot says of one person's looks: `changed` in its first frame, `turns` by its last. */
type Looks = { castId?: string; label: string; changed?: string; turns?: boolean | string };
type Told = Pick<Partial<ShotSpec>, "subjects"> | null | undefined;

const plain = (text: string) => text.trim().replace(/[.;,\s]+$/, "");

/** Who in a shot looks different in its first frame, and how. */
export const changedIn = (spec: Told): Changed[] => (spec?.subjects ?? []).flatMap((row) => (row.changed?.trim() ? [{ label: row.label, look: plain(row.changed) }] : []));
/** Whether anybody's looks change while the shot runs. */
export const turnsIn = (spec: Told): boolean => (spec?.subjects ?? []).some((row) => Boolean(row.turns));
/** Who has become what by the last frame, where the plan says what. */
export const turnedIn = (spec: Told): Changed[] => (spec?.subjects ?? []).flatMap((row) => (typeof row.turns === "string" && row.turns.trim() ? [{ label: row.label, look: plain(row.turns) }] : []));

/** Said of them on a still, whose attached picture shows how they look elsewhere. */
export const changedStillLine = ({ label, look }: Changed): string => `${label} has changed and does not look as in the attached picture here. This is how ${label} looks now: ${plain(look)}. Only the face is taken from the attached picture.`;
/** The same to a clip, which begins on its first frame, with what they have become by its last one. */
export const changedClipLine = ({ label, look }: Changed, becomes?: boolean | string): string => `${label}, as the clip begins: ${plain(look)}.${typeof becomes === "string" && becomes.trim() ? ` ${label}, by its end: ${plain(becomes)}.` : ""}`;

/** Said of somebody whose looks nobody wrote down, in a clip that starts on a frame that shows them. */
const AS_FRAMED = "exactly as the first frame shows them";
const same = (a: Looks, b: Looks) => (a.castId && b.castId ? a.castId === b.castId : a.label.trim().toLowerCase() === b.label.trim().toLowerCase());

/**
 * The people of a shot that starts on the last frame of the one before, each looking as that one left them unless this one says
 * otherwise. Told their usual looks over a frame that shows them as something else, a clip turned them back as it began.
 */
export function carriedLooks<T extends Looks>(rows: readonly T[], before: readonly Looks[] | undefined): Array<T & Pick<Looks, "changed">> {
  return rows.map((row) => {
    if (row.changed) return row;
    const was = before?.find((one) => same(one, row)), look = was?.turns ? (typeof was.turns === "string" ? was.turns : AS_FRAMED) : was?.changed;
    return look ? { ...row, changed: look } : row;
  });
}

const EVERYDAY = new Set("about above across after around back been before behind below body both clothes dark down each face from hair have into just like long looks over same short side skin still than that their them then they this through under wearing when while with".split(" "));
const wordsOf = (text: string) => [...text.toLowerCase().matchAll(/\p{L}{4,}/gu)].map((m) => m[0]).filter((word) => !EVERYDAY.has(word));
/** The words that tell a look apart from how somebody usually looks. */
const telling = (look: string, usual: string) => { const had = new Set(wordsOf(usual)); return [...new Set(wordsOf(look))].filter((word) => !had.has(word)); };
const saidOf = (text: string, words: readonly string[]) => { const said = new Set(wordsOf(text)); return words.filter((word) => said.has(word)).length; };

/**
 * One person's looks in one part of a shot that is made as several: angles `from` up to `to` of all of them. Whoever turned in an
 * earlier part is as they became, whoever turns in a later one is as they were. They turn in the angle that says most of what they
 * become, and in the first where none does.
 */
export function looksInPart<T extends Looks>(row: T, angles: ReadonlyArray<{ action: string }>, from: number, to: number): T {
  if (!row.turns) return row;
  const becomes = typeof row.turns === "string" ? row.turns : "", words = telling(becomes, row.changed ?? ""), said = angles.map((angle) => saidOf(angle.action, words)), at = Math.max(0, said.indexOf(Math.max(0, ...said)));
  if (at >= from && at < to) return row;
  const { turns: _turns, ...rest } = row;
  return (at < from && becomes ? { ...rest, changed: becomes } : rest) as T;
}

/**
 * The people of a shot whose words somebody has rewritten. A look the old words told of and the new ones no longer do goes with
 * them: kept, it was still drawn, and nothing on screen said why. Null where nobody's looks are touched.
 */
export function looksAfterWords<T extends Looks>(rows: readonly T[], words: { before: string; after: string }, usual: (row: T) => string): T[] | null {
  const gone = (row: T, look: boolean | string | undefined) => {
    if (typeof look !== "string") return false;
    const told = telling(look, usual(row));
    return saidOf(words.before, told) > 0 && saidOf(words.after, told) === 0;
  };
  let touched = false;
  const next = rows.map((row) => {
    const changed = gone(row, row.changed), turns = gone(row, row.turns);
    if (!changed && !turns) return row;
    touched = true;
    const { changed: look, turns: becomes, ...rest } = row;
    return { ...rest, ...(look && !changed ? { changed: look } : {}), ...(becomes && !turns ? { turns: becomes } : {}) } as T;
  });
  return touched ? next : null;
}
