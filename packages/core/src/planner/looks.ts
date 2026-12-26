import type { ReferenceUse } from "../types.js";
import type { ProjectMemory } from "../harness/memory.js";

/** How many pictures of places one plan looks at. More may be attached; they are only not described. */
export const PLACE_LOOKS_MAX = 4;

/**
 * How often a plan looks at the pictures it is given before it writes, each look a paid call: once at each place, once at a
 * product or at all of a story's props that nobody has described, and once at its people, side by side. What an earlier plan has seen is not looked at again.
 */
export function planLooks(pictures: ReadonlyArray<Pick<ReferenceUse, "role" | "source">>, memory: Pick<ProjectMemory, "cast" | "sceneNotes"> | null | undefined): number {
  const cast = memory?.cast ?? [], noted = memory?.sceneNotes ?? {};
  const seen = new Set(cast.filter((item) => item.seen && item.seen.of === item.references[0]?.source.id).flatMap((item) => item.references.map((use) => use.source.id)));
  const places = new Set(pictures.filter((use) => use.role === "scene" && !noted[use.source.id]).map((use) => use.source.id));
  const things = cast.filter((item) => item.kind === "product"), product = pictures.some((use) => use.role === "object") && (!things.length || things.some((item) => !item.description.trim()));
  const people = pictures.some((use) => use.role === "identity" && !seen.has(use.source.id));
  return Math.min(places.size, PLACE_LOOKS_MAX) + (product ? 1 : 0) + (people ? 1 : 0);
}
