import { providerPresets, type QualityTier } from "../provider/presets.js";
import type { ModelRole } from "../provider/roles.js";
import { rosterAllows, rosterModels, type ModelRoster } from "../provider/roster.js";
import { overrideRoleValue, parseModelOverride, type ModelOverride } from "../router/override.js";
import { isQualityTier } from "../person-choices.js";
import type { Shot } from "../types.js";

/**
 * The models a film is made on, chosen for it beside Let it rip. What is left out follows the person's own default. A shot can
 * still have a model of its own (`spec.model`), which comes first.
 */
export type FilmModels = {
  /** The level they were chosen from: a model can sit on two. */
  tier?: QualityTier;
  clips?: ModelOverride;
  pictures?: ModelOverride;
};

/** The saved choice, or null when nothing readable was chosen. */
export function parseFilmModels(raw: unknown): FilmModels | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  const clips = parseModelOverride(row.clips), pictures = parseModelOverride(row.pictures);
  const out: FilmModels = { ...(isQualityTier(row.tier) ? { tier: row.tier } : {}), ...(clips ? { clips } : {}), ...(pictures ? { pictures } : {}) };
  return Object.keys(out).length ? out : null;
}

type FilmWorld = { models?: FilmModels } | null | undefined;

/** The model a shot's clip is asked for on: its own, else the film's. Null follows the person's default. */
export function shotClipModel(shot: Pick<Shot, "spec">, world: FilmWorld): ModelOverride | null {
  return shot.spec?.model ?? world?.models?.clips ?? null;
}

/**
 * The film's picture model for a role. Making a picture and changing one are two roles, and a provider may list one model under
 * two ids for them: the same id where the role takes it, else the one with the same name on the same provider. Null where the
 * role has no such model, which then follows the default.
 */
export function filmPictureModel(world: FilmWorld, role: Extract<ModelRole, "image" | "imageEdit">, roster: ModelRoster | null): ModelOverride | null {
  const pick = world?.models?.pictures ?? null;
  if (!pick || role === "image") return pick;
  const presets = providerPresets().filter((row) => row.role === role && row.provider === pick.provider);
  const listed = rosterModels(roster, role)?.filter((row) => row.provider === pick.provider).map((row) => row.id) ?? presets.map((row) => row.id);
  if (listed.includes(pick.id) && rosterAllows(roster, role, overrideRoleValue(pick))) return pick;
  const name = providerPresets().find((row) => row.role === "image" && row.provider === pick.provider && row.id === pick.id)?.name;
  const twin = name ? presets.find((row) => row.name === name && listed.includes(row.id)) : undefined;
  return twin ? { provider: twin.provider, id: twin.id } : null;
}
