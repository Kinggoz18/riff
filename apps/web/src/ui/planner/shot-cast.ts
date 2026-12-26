import type { Shot } from "@riff/core";

type Subjects = NonNullable<NonNullable<Shot["spec"]>["subjects"]>;

/** Who is in a shot once its Cast ticks change. Whoever stays keeps all the shot says of them: when they come in, and how they look in it. */
export function castTicked(was: Subjects | undefined, chosen: ReadonlyArray<{ id: string; name: string }>): Subjects {
  return [...(was ?? []).filter((row) => !row.castId), ...chosen.map((member) => ({ action: "", ...was?.find((row) => row.castId === member.id), castId: member.id, label: member.name }))];
}
