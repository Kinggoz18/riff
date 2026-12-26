import { framedNotes, usesAvatar, type ReferenceUse, type Repository } from "@riff/core";
import { resolveStylePhrase } from "./style-api.js";

/**
 * Prompt lines for what a shot's inputs leave out (see `framedNotes`). Avatars sent alone lose the style preset, so its phrase,
 * built in or from the person's own style pack, is said in words instead.
 */
export async function framedLines(repository: Repository, uses: readonly ReferenceUse[], start: string | null | undefined, style: string | null, arriving: "all" | "some" | "in-angles" | null = null, /** Somebody's looks change while the clip runs. */ turns = false): Promise<string[]> {
  if (!usesAvatar(uses) || start) return framedNotes(uses, start, style, arriving, turns);
  const phrase = await resolveStylePhrase({ id: style, repository });
  return phrase ? [phrase.trim().replace(/\s+$/, "")] : [];
}
