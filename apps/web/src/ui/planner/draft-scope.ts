/** Which shots a Draft clips run makes. `missing` is the shots that have no clip yet. */
export type DraftScope = "all" | "missing" | "selected" | "from";

type ShotLike = { id: string; index: number; latestGenerationId: string | null };

/** When only some shots have a clip, a run starts at the ones without: making the rest again is a choice, not the default. */
export function defaultDraftScope(shots: readonly ShotLike[]): DraftScope {
  const made = shots.filter((shot) => shot.latestGenerationId).length;
  return made > 0 && made < shots.length ? "missing" : "all";
}

export function draftScopeShots<T extends ShotLike>(shots: readonly T[], scope: DraftScope, selectedIds: readonly string[], fromIndex: number | null): T[] {
  if (scope === "selected") return shots.filter((shot) => selectedIds.includes(shot.id));
  if (scope === "from") return fromIndex === null ? [...shots] : shots.slice(fromIndex);
  if (scope === "missing") return shots.filter((shot) => !shot.latestGenerationId);
  return [...shots];
}

const list = (shots: readonly ShotLike[]) => shots.map((shot) => shot.index + 1).join(", ");
const count = (n: number) => `${n} ${n === 1 ? "shot" : "shots"}`;

/** The dialog's scope line and the first sentence of its detail, for the shots the run will really make. */
export function draftScopeLine(scope: DraftScope, scoped: readonly ShotLike[], total: number): { scope: string; detail: string } {
  const first = scoped[0] ? scoped[0].index + 1 : 1;
  if (scope === "from") return { scope: `Scope: shot ${first} onward · ${count(scoped.length)}`, detail: `Starts at shot ${first} and continues to the end.` };
  if (scope === "selected") return { scope: `Scope: ${scoped.length} of ${count(total)} selected`, detail: scoped.length ? `Makes ${scoped.length === 1 ? `shot ${list(scoped)}` : `shots ${list(scoped)}`} only.` : "No shot is selected." };
  if (scope === "missing") return { scope: `Scope: shots without a clip · ${count(scoped.length)}`, detail: scoped.length ? `Makes ${scoped.length === 1 ? `shot ${list(scoped)}` : `shots ${list(scoped)}`}, which ${scoped.length === 1 ? "has" : "have"} no clip yet. Shots with a clip keep it.` : "Every shot has a clip." };
  return { scope: `Scope: whole sequence · ${count(total)}`, detail: "Starts at shot 1 and continues through the shot list." };
}
