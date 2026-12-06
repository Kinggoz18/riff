import { onePlace } from "../harness/compile.js";

/**
 * Every shot of a scene is set in that scene's place. A close-up that names no background ("a pot in her
 * hands") drifted to a default place: the place line is sent only when a shot's own words name a place, and this one
 * named none. So when a plan is made each shot gets a place: its planned location, else the place its words name,
 * else the place of the shot before it, because a scene continues until a shot moves somewhere else. The first shots
 * before any place is named take the first place named after them.
 */
export function shotPlaces<P extends { name: string }>(shots: ReadonlyArray<{ prompt: string; location?: string; place?: string }>, places: readonly P[]): Array<P | null> {
  const named = (name: string | undefined) => (name?.trim() ? places.find((row) => row.name.trim().toLowerCase() === name.trim().toLowerCase()) ?? null : null);
  const own = shots.map((shot) => named(shot.location) ?? named(shot.place) ?? onePlace(places, "", shot.prompt.replace(/"[^"]*"|“[^”]*”/g, " "))[0] ?? null);
  const out: Array<P | null> = [];
  let current: P | null = null;
  own.forEach((place) => { if (place) current = place; out.push(current); });
  // Shots before the first named place belong to it: the film opens there.
  const first = own.find(Boolean) ?? null;
  for (let i = 0; i < out.length && !out[i]; i += 1) out[i] = first;
  return out;
}

/** A shot's setting with its place's name first, so the place is found and sent with the shot. Unchanged when it has it. */
export function settingWithPlace(setting: string | undefined, place: { name: string } | null): string | undefined {
  if (!place) return setting;
  const text = (setting ?? "").trim();
  if (new RegExp(`(?<![\\p{L}\\p{N}])${place.name.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "iu").test(text)) return text;
  return text ? `${place.name}: ${text}` : place.name;
}
