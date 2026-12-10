import { QUALITY_TIERS, type QualityTier } from "./provider/presets.js";
import { isActiveProvider, type ActiveProvider } from "./deployment.js";

/** How careful Riff is: Careful runs every check (each a paid call, in the price), Fast runs none. */
export type QaMode = "careful" | "fast";
export const QA_MODES: readonly QaMode[] = ["careful", "fast"];

/**
 * A person's own Models level and Quality, where the service owns the shared settings (`deployment.settings` "service").
 * They are kept with the person's account, read when a job is priced, and saved on the job when it is queued, so the job
 * runs as it was priced even if the person changes them later. `provider` is not the person's: it is the service's active
 * provider when the choices were read (`activeProvider`), saved with them so the job runs where it was priced, even if
 * the service switches providers meanwhile.
 */
export type PersonChoices = { tier: QualityTier; qa: QaMode; provider?: ActiveProvider };

/** What the service gives anyone who has not chosen, and whether Careful may be chosen at all (the admin's switch). */
export type ChoiceDefaults = { tier: QualityTier; qa: QaMode; carefulOffered: boolean };

/** The shared setting the admin console writes the defaults to. */
export const CHOICE_DEFAULTS_KEY = "personDefaults";
/** Medium balances cost and detail; Fast is the lightest on the server and the cheapest for people. */
export const CHOICE_DEFAULTS: ChoiceDefaults = { tier: "medium", qa: "fast", carefulOffered: true };

/** The key on a job's payload that carries the choices it was priced with. */
export const JOB_CHOICES_KEY = "personChoices";

export const isQualityTier = (value: unknown): value is QualityTier => typeof value === "string" && (QUALITY_TIERS as readonly string[]).includes(value);
export const isQaMode = (value: unknown): value is QaMode => value === "careful" || value === "fast";

/** The defaults as saved, with anything missing or unknown taken from `CHOICE_DEFAULTS`. */
export function parseChoiceDefaults(raw: unknown): ChoiceDefaults {
  const row = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return {
    tier: isQualityTier(row.tier) ? row.tier : CHOICE_DEFAULTS.tier,
    qa: isQaMode(row.qa) ? row.qa : CHOICE_DEFAULTS.qa,
    carefulOffered: typeof row.carefulOffered === "boolean" ? row.carefulOffered : CHOICE_DEFAULTS.carefulOffered,
  };
}

/** A person's choices: what they saved, else the service's defaults. Careful turned off by the admin reads as Fast. */
export function personChoices(saved: { tier: string | null; qa: string | null }, defaults: ChoiceDefaults): PersonChoices {
  const tier = isQualityTier(saved.tier) ? saved.tier : defaults.tier;
  const qa = isQaMode(saved.qa) ? saved.qa : defaults.qa;
  return { tier, qa: qa === "careful" && !defaults.carefulOffered ? "fast" : qa };
}

/** The choices saved on a job's payload, or null for a job queued without them (the free app, or before they existed). */
export function jobChoicesOf(payload: unknown): PersonChoices | null {
  if (!payload || typeof payload !== "object") return null;
  const raw = (payload as Record<string, unknown>)[JOB_CHOICES_KEY];
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  if (!isQualityTier(row.tier) || !isQaMode(row.qa)) return null;
  return { tier: row.tier, qa: row.qa, ...(isActiveProvider(row.provider) ? { provider: row.provider } : {}) };
}

/** The payload with the choices on it. A payload that already carries choices keeps its own (a redo runs as first priced). */
export function withJobChoices<P>(payload: P, choices: PersonChoices | null): P {
  if (!choices || !payload || typeof payload !== "object" || Array.isArray(payload) || jobChoicesOf(payload)) return payload;
  return { ...payload, [JOB_CHOICES_KEY]: { tier: choices.tier, qa: choices.qa, ...(choices.provider ? { provider: choices.provider } : {}) } } as P;
}
