import type { Clock, Project, Repository } from "@riff/core";
import { resetPlannerShots } from "./plan-api.js";

/** The project as a plan from another brief sees it: without the last plan's own place and people. */
export function withoutLastPlan(project: Project, payload: { short: string; baseShots?: unknown[]; variant?: unknown }): Project {
  const before = project.world.logline?.trim() ?? "";
  const memory = project.world.memory;
  if (!memory || !before || before === payload.short.trim() || payload.baseShots?.length || payload.variant) return project;
  // The people a plan invented go; the person's own stay, without the clothes the last plan put them in.
  const cast = memory.cast.filter((item) => item.by !== "plan").map((item) => { if (item.wardrobeBy !== "plan") return item; const { wardrobe: _w, wardrobeBy: _b, ...rest } = item; return rest; });
  const dressed = memory.cast.some((item) => item.by !== "plan" && item.wardrobeBy === "plan");
  const dropScene = memory.sceneBy === "plan";
  const places = memory.places?.filter((row) => row.by !== "plan");
  const props = memory.props?.filter((row) => row.by !== "plan");
  const dropBible = memory.look.bibleBy === "plan";
  if (cast.length === memory.cast.length && !dressed && !dropScene && places?.length === memory.places?.length && props?.length === memory.props?.length && !dropBible) return project;
  const { sceneBy: _by, places: _places, props: _props, ...rest } = memory;
  const { bible: _bible, bibleBy: _bibleBy, ...plainLook } = memory.look;
  return { ...project, world: { ...project.world, ...(dropScene ? { scene: null } : {}), memory: {
    ...rest, cast, revision: memory.revision + 1,
    ...(dropScene ? { scene: null } : memory.sceneBy ? { sceneBy: memory.sceneBy } : {}),
    ...(places?.length ? { places } : {}), ...(props?.length ? { props } : {}),
    look: dropBible ? plainLook : memory.look,
  } } };
}

/**
 * Makes room for a plan from another idea. The last plan's shots and words go, and so do the people and the place it made up; the
 * person's own cast, look and sound stay. They go in this order: with the words gone first, nothing told that there had been
 * another plan, and its people were given to the new one.
 */
export async function clearLastPlan(opts: { ownerId: string; project: Project; short: string; repository: Repository; clock?: Clock }): Promise<void> {
  const mine = withoutLastPlan(opts.project, { short: opts.short });
  if (mine !== opts.project) await opts.repository.saveProject(mine);
  await resetPlannerShots({ ownerId: opts.ownerId, projectId: opts.project.id, repository: opts.repository, scriptOnly: true, ...(opts.clock ? { clock: opts.clock } : {}) });
}
