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

type Subjects = NonNullable<Partial<ShotSpec>["subjects"]>;
/** Who is in a shot once somebody is put in or taken out. Whoever stays keeps all the shot says of them: when they come in, and how they look in it. */
export function castTicked(was: Subjects | undefined, chosen: ReadonlyArray<{ id: string; name: string }>): Subjects {
  return [...(was ?? []).filter((row) => !row.castId), ...chosen.map((member) => ({ action: "", ...was?.find((row) => row.castId === member.id), castId: member.id, label: member.name }))];
}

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
export const AS_FRAMED = "exactly as the first frame shows them";
const same = (a: Looks, b: Looks) => (a.castId && b.castId ? a.castId === b.castId : a.label.trim().toLowerCase() === b.label.trim().toLowerCase());

/**
 * The people of a shot that starts on the last frame of the one before, each looking as that one left them unless this one says
 * otherwise. Told their usual looks over a frame that shows them as something else, a clip turned them back as it began. Where the
 * person made the join (`joined`), this one was written for a cut: what the frame shows is said, and its own words wait for a cut.
 */
export function carriedLooks<T extends Looks>(rows: readonly T[], before: readonly Looks[] | undefined, joined = false): Array<T & Pick<Looks, "changed">> {
  return rows.map((row) => {
    const was = before?.find((one) => same(one, row)), look = leftAs(was);
    if (row.changed && !(joined && was)) return row;
    if (look) return { ...row, changed: look };
    const { changed: _changed, ...usual } = row;
    return usual as T;
  });
}

/** How somebody looks in the last frame of a shot, where that is not as usual. */
const leftAs = (row: Looks | undefined): string | undefined => (row?.turns ? (typeof row.turns === "string" ? row.turns : AS_FRAMED) : row?.changed);

type FilmShot = { cut: string; spec?: { subjects?: readonly Looks[]; join?: { kept?: true } } | null | undefined };
type RowOf<S extends FilmShot> = NonNullable<NonNullable<S["spec"]>["subjects"]>[number];

/** The people of a shot as it shows them: where it goes straight on, each as the one before left them, however far back that began. `shots` are the film's, in order. */
export function looksShown<S extends FilmShot>(shots: readonly S[], at: number): Array<RowOf<S>> {
  const shot = shots[at], rows = (shot?.spec?.subjects ?? []) as Array<RowOf<S>>;
  return shot && at > 0 && shot.cut === "continue" ? carriedLooks(rows, looksShown(shots, at - 1), shot.spec?.join?.kept) as Array<RowOf<S>> : [...rows];
}

/** Everybody whose looks were set in a shot, or taken back, between two readings of its people. */
export const looksEdited = (was: readonly Looks[] | undefined, now: readonly Looks[] | undefined): Looks[] =>
  (now ?? []).filter((row) => { const before = was?.find((one) => same(one, row)); return (before?.changed ?? "") !== (row.changed ?? "") || (before?.turns ?? "") !== (row.turns ?? ""); });

/**
 * The shots after `at` that go straight on from it, each with its people as the one before now leaves them. Somebody's looks set in
 * one shot are how the next one begins, up to the first cut: left as they were planned, the next clip was told of a form its first
 * frame no longer shows. Only `who` is touched, and only the shots something changes in come back.
 */
export function looksFollowing<S extends FilmShot>(shots: readonly S[], at: number, who: readonly Looks[]): Array<{ shot: S; subjects: Looks[] }> {
  const out: Array<{ shot: S; subjects: Looks[] }> = [];
  let before: readonly Looks[] = looksShown(shots, at);
  for (const shot of shots.slice(at + 1)) {
    if (shot.cut !== "continue") break;
    const was = shot.spec?.subjects ?? [], subjects = was.map((row) => {
      if (!who.some((one) => same(one, row))) return row;
      const { changed: _changed, ...rest } = row;
      return carriedLooks([rest], before)[0]!;
    });
    if (!looksEdited(was, subjects).length) break;
    out.push({ shot, subjects }); before = subjects;
  }
  return out;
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
