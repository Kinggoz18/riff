import { invalidInput, isProviderKind, listedModels, modelLabel, modelTiers, overrideRoleValue, parseRolePick, picksForTier, PROVIDER_KINDS, QUALITY_LABELS, QUALITY_TIERS, rosterAllows, shownTier, type ModelOverride, type ModelRole, type ProviderKind, type QualityTier } from "@riff/core";
import type { SecretBox } from "../secrets/secrets.js";
import type { SettingsStore } from "./settings-store.js";

type Env = { settings: SettingsStore; secrets: Pick<SecretBox, "last4"> };
/** A model a person may pick: the name the screens give it, its role value (`provider:id`), and the quality levels it is on. */
export type ModelChoice = { name: string; value: string; tiers: QualityTier[] };

const toOverride = (value: string): ModelOverride | null => {
  const pick = parseRolePick(value);
  return pick && isProviderKind(pick.provider) ? { provider: pick.provider as ProviderKind, id: pick.id } : null;
};

/** The models a person may pick for one kind of work, as Quality and Model beside Let it rip list them. */
export function modelsFor(env: Env, role: ModelRole): ModelChoice[] {
  const saved = Object.fromEntries(PROVIDER_KINDS.map((kind) => [kind, Boolean(env.secrets.last4(kind))])) as Record<ProviderKind, boolean>;
  const home = parseRolePick(env.settings.getModelRoles()[role] ?? "")?.provider;
  const roster = env.settings.getOfferedRoster();
  return listedModels(env.settings.deployment, role, saved, (value) => (parseRolePick(value)?.provider === home ? 1 : 0))
    .filter((row) => rosterAllows(roster, role, row.value))
    .map((row) => ({ name: row.label, value: row.value, tiers: modelTiers(role, row.value) }));
}

/** The name of the model a role runs on until another is picked. */
export function standingModel(env: Env, role: ModelRole): string | null {
  const pick = toOverride(env.settings.getModelRoles()[role] ?? "");
  return pick ? modelLabel(env.settings.deployment, pick) : null;
}

const key = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}.]+/gu, " ").trim();

/**
 * The model asked for by name or by quality level, for one kind of work; null when neither is asked for. A level's model is the
 * one work runs on now where that is on the level, else the one the level names, else its first that may be picked here, as the
 * Quality choice on the screens settles it. A name nobody listed is refused with the ones there are.
 */
export function pickModel(env: Env, role: ModelRole, ask: { model?: string | null; quality?: QualityTier | null }): ModelOverride | null {
  if (!ask.model && !ask.quality) return null;
  const listed = modelsFor(env, role), now = env.settings.getModelRoles()[role] ?? "";
  if (ask.model) {
    const want = key(ask.model);
    // A name on its own ("Kling 4.5") finds the copy on the provider this work runs on now, else the first.
    const home = parseRolePick(now)?.provider;
    const named = listed.filter((row) => key(row.name) === want || key(row.name.split(" · ")[0]!) === want || row.value.toLowerCase() === ask.model!.trim().toLowerCase());
    const hit = named.find((row) => parseRolePick(row.value)?.provider === home) ?? named[0];
    if (!hit) throw invalidInput(`No model for this is called ${ask.model.trim().slice(0, 60)}.`, listed.length ? `Use one of: ${listed.map((row) => row.name).join(", ")}.` : "No model can be picked for this now.");
    if (ask.quality && !hit.tiers.includes(ask.quality)) throw invalidInput(`${hit.name} is not on the ${QUALITY_LABELS[ask.quality]} level.`, `It is on ${hit.tiers.map((tier) => QUALITY_LABELS[tier]).join(" and ")}. Give the model alone, or a model of that level.`);
    return toOverride(hit.value);
  }
  const level = ask.quality!, own = picksForTier(level)[role];
  if (now && shownTier(role, now, level) === level) return toOverride(now);
  const hit = listed.find((row) => row.value === own) ?? listed.find((row) => row.tiers.includes(level));
  if (!hit) throw invalidInput(`There is no ${QUALITY_LABELS[level]} model for this here.`, "Choose another quality.");
  return toOverride(hit.value);
}

/** A pick to save for one piece of work: null where it is the model that work would run on anyway, so it follows a later change of that. */
export function ownPick(pick: ModelOverride | null, standing: string): ModelOverride | null {
  return pick && overrideRoleValue(pick) !== standing ? pick : null;
}

/** The models of a kind of work by quality level, in words: "Low: Wan 3.0. High: Seedance 2.0 Fast, Kling 4.5." Empty where there is one or none. */
export function modelsLine(env: Env, role: ModelRole): string {
  const listed = modelsFor(env, role);
  if (listed.length < 2) return "";
  return QUALITY_TIERS.flatMap((tier) => { const names = listed.filter((row) => row.tiers.includes(tier)).map((row) => row.name); return names.length ? [`${QUALITY_LABELS[tier]}: ${names.join(", ")}.`] : []; }).join(" ");
}
