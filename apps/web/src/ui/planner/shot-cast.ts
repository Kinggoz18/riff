import { looksEdited, looksFollowing, type Shot } from "@riff/core";

export type Subjects = NonNullable<NonNullable<Shot["spec"]>["subjects"]>;
/** How somebody looks in a shot, as it is set by hand: null takes it back. */
export type LooksPatch = { changed?: string | null; turns?: string | true | null };

/** Who is in a shot once its Cast ticks change. Whoever stays keeps all the shot says of them: when they come in, and how they look in it. */
export function castTicked(was: Subjects | undefined, chosen: ReadonlyArray<{ id: string; name: string }>): Subjects {
  return [...(was ?? []).filter((row) => !row.castId), ...chosen.map((member) => ({ action: "", ...was?.find((row) => row.castId === member.id), castId: member.id, label: member.name }))];
}

/** Whether a shot opens on the last frame of the one before, so its people begin as that one left them. */
export const carriesOn = (shot: Pick<Shot, "index" | "cut">): boolean => shot.index > 0 && shot.cut === "continue";

/** Said of a closed Cast in place of its names, so nobody has to open a shot to know. Null where everybody looks as usual. */
export function looksSaid(rows: Subjects): string | null {
  const names = rows.filter((row) => row.changed || row.turns).map((row) => row.label);
  if (!names.length) return null;
  return `${names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0]} ${names.length > 1 ? "look" : "looks"} different`;
}

/** The film with one person's looks set in one shot, and in the shots that go straight on from it, as the server saves them. */
export function withLooks(shots: readonly Shot[], shotId: string, castId: string, patch: LooksPatch): { shots: Shot[]; subjects: Subjects } | null {
  const at = shots.findIndex((shot) => shot.id === shotId), shot = shots[at], was = shot?.spec?.subjects;
  if (!shot || !was?.some((row) => row.castId === castId)) return null;
  const subjects = was.map((row) => {
    if (row.castId !== castId) return row;
    const { changed, turns, ...rest } = { ...row, ...patch };
    return { ...rest, ...(changed ? { changed } : {}), ...(turns ? { turns } : {}) };
  });
  const next = shots.map((row, i) => (i === at ? { ...row, spec: { ...row.spec!, subjects } } : row));
  const follow = new Map(looksFollowing(next, at, looksEdited(was, subjects)).map((row) => [row.shot.id, row.subjects as Subjects]));
  return { subjects, shots: next.map((row) => (follow.has(row.id) ? { ...row, spec: { ...row.spec!, subjects: follow.get(row.id)! } } : row)) };
}
