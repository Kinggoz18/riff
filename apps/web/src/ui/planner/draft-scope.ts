/** Which shots a run makes, pictures or draft clips. `missing` is the shots that have no clip yet. */
export type DraftScope = "all" | "missing" | "selected" | "from";

type ShotLike = { id: string; index: number; latestGenerationId: string | null };

/**
 * Shots picked together are what the next run makes. With none picked, a film where only some shots have a clip starts at the
 * ones without: making the rest again is a choice, not the default.
 */
export function defaultDraftScope(shots: readonly ShotLike[], picked = 0): DraftScope {
  if (picked > 1) return "selected";
  const made = shots.filter((shot) => shot.latestGenerationId).length;
  return made > 0 && made < shots.length ? "missing" : "all";
}

export function draftScopeShots<T extends ShotLike>(shots: readonly T[], scope: DraftScope, selectedIds: readonly string[], fromIndex: number | null): T[] {
  if (scope === "selected") return shots.filter((shot) => selectedIds.includes(shot.id));
  if (scope === "from") return fromIndex === null ? [...shots] : shots.slice(fromIndex);
  if (scope === "missing") return shots.filter((shot) => !shot.latestGenerationId);
  return [...shots];
}

/** Shot numbers as a person would say them: neighbours are one range, so a long pick stays one short line. */
function list(shots: readonly ShotLike[]): string {
  const runs: Array<[number, number]> = [];
  for (const shot of shots) { const n = shot.index + 1, last = runs.at(-1); if (last && n === last[1] + 1) last[1] = n; else runs.push([n, n]); }
  const said = runs.flatMap(([from, to]) => (from === to ? [`${from}`] : to === from + 1 ? [`${from}`, `${to}`] : [`${from} to ${to}`]));
  return said.length > 1 ? `${said.slice(0, -1).join(", ")} and ${said.at(-1)}` : said[0] ?? "";
}
const count = (n: number) => `${n} ${n === 1 ? "shot" : "shots"}`;

/** The dialog's scope line and the first sentence of its detail, for the shots the run will really make. */
export function draftScopeLine(scope: DraftScope, scoped: readonly ShotLike[], total: number): { scope: string; detail: string } {
  const first = scoped[0] ? scoped[0].index + 1 : 1;
  if (scope === "from") return { scope: `Scope: shot ${first} onward · ${count(scoped.length)}`, detail: `Starts at shot ${first} and continues to the end.` };
  if (scope === "selected") return { scope: `Scope: ${scoped.length} of ${count(total)} selected`, detail: scoped.length ? `Makes ${scoped.length === 1 ? `shot ${list(scoped)}` : `shots ${list(scoped)}`} only.` : "No shot is selected." };
  if (scope === "missing") return { scope: `Scope: shots without a clip · ${count(scoped.length)}`, detail: scoped.length ? `Makes ${scoped.length === 1 ? `shot ${list(scoped)}` : `shots ${list(scoped)}`}, which ${scoped.length === 1 ? "has" : "have"} no clip yet. Shots with a clip keep it.` : "Every shot has a clip." };
  return { scope: `Scope: whole sequence · ${count(total)}`, detail: "Starts at shot 1 and continues through the shot list." };
}
