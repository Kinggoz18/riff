import data from "./presets.json";
import { encodeRolePick, isProviderKind, parseRolePick, splitModelRef, type ProviderKind } from "./models.js";
import { isModelRole, isTextRole, MODEL_ROLES, type ModelRole } from "./roles.js";

export const QUALITY_TIERS = ["low", "medium", "high"] as const;

export type QualityTier = (typeof QUALITY_TIERS)[number];

export type QualityPreset = QualityTier | "custom";

export const QUALITY_LABELS: Record<QualityTier, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
};

export type PresetRow = {
  role: ModelRole;
  provider: ProviderKind;
  tier: QualityTier;
  id: string;
  version: string;
  name: string;
  default?: boolean;
};

function isQualityTier(value: string): value is QualityTier {
  return (QUALITY_TIERS as readonly string[]).includes(value);
}

function displayNameFromId(id: string): string {
  const parts = id.split("/").filter(Boolean);
  return parts.slice(-2).join(" / ") || id;
}

// Shared across the server's route bundles (see PROVIDER_KINDS).
const EXTRA = Symbol.for("riff.providerPresets");
const sharedExtra = globalThis as typeof globalThis & { [EXTRA]?: Map<ProviderKind, PresetRow[]> };
const extra: Map<ProviderKind, PresetRow[]> = (sharedExtra[EXTRA] ??= new Map());

/**
 * Models a provider extension offers per role and tier. They join the built-in pins everywhere presets are read: the key
 * test loads each one, and Settings lists them. An extension cannot claim a role's default.
 */
export function registerProviderPresets(provider: ProviderKind, rows: ReadonlyArray<Omit<PresetRow, "provider" | "default">>): void {
  const out: PresetRow[] = [];
  for (const r of rows) {
    if (!isModelRole(r.role) || !r.id || !r.version) continue;
    out.push({ role: r.role, provider, tier: isQualityTier(r.tier) ? r.tier : "medium", id: r.id, version: r.version, name: r.name?.trim() || displayNameFromId(r.id) });
  }
  extra.set(provider, out);
}

export function unregisterProviderPresets(provider: ProviderKind): void {
  extra.delete(provider);
}

/** The bundled pins belong to the bundled provider extensions: a provider that is removed takes its models with it. */
export function providerPresets(): PresetRow[] {
  return [...builtInPresets().filter((row) => isProviderKind(row.provider)), ...[...extra.values()].flat()];
}

function builtInPresets(): PresetRow[] {
  if (!Array.isArray(data)) return [];
  const out: PresetRow[] = [];
  for (const row of data) {
    if (!row || typeof row !== "object") continue;
    const r = row as {
      role?: unknown;
      provider?: unknown;
      tier?: unknown;
      id?: unknown;
      version?: unknown;
      name?: unknown;
      default?: unknown;
    };
    if (typeof r.role !== "string" || !isModelRole(r.role)) continue;
    const provider = typeof r.provider === "string" && r.provider ? r.provider : "replicate";
    if (typeof r.id !== "string" || !r.id) continue;
    if (r.id.toLowerCase().startsWith("openrouter/")) continue;
    if (typeof r.version !== "string" || !r.version) continue;
    const tier = typeof r.tier === "string" && isQualityTier(r.tier) ? r.tier : "medium";
    const name = typeof r.name === "string" && r.name.trim() ? r.name.trim() : displayNameFromId(r.id);
    out.push({ role: r.role, provider, tier, id: r.id, version: r.version, name, default: r.default === true });
  }
  return out;
}

export function uniquePresetPins(): PresetRow[] {
  const seen = new Set<string>();
  const out: PresetRow[] = [];
  for (const row of providerPresets()) {
    const key = `${row.provider}:${row.id}:${row.version}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(row);
  }
  return out;
}

export function presetCoverageErrors(): string[] {
  const rows = providerPresets();
  const errors: string[] = [];
  for (const role of MODEL_ROLES) {
    const defaults = rows.filter((p) => p.role === role && p.default === true);
    if (defaults.length !== 1) errors.push(`${role} needs exactly one default pin`);
    else if (defaults[0]?.tier !== "medium") errors.push(`${role} default must be Medium`);
    for (const tier of QUALITY_TIERS) {
      if (!rows.some((p) => p.role === role && p.provider === "replicate" && p.tier === tier)) {
        errors.push(`${role} is missing a Replicate ${tier} pin`);
      }
      if (!rows.some((p) => p.role === role && p.provider === "fal" && p.tier === tier)) {
        errors.push(`${role} is missing a Fal ${tier} pin`);
      }
    }
  }
  if (rows.some((p) => p.id.toLowerCase().startsWith("openrouter/"))) {
    errors.push("routed text endpoints are not used");
  }
  return errors;
}

/**
 * The provider a role defaults to. Where a service runs every call on one active provider, that provider, for every role
 * it offers. Otherwise the one the bundled data marks, else any that is installed and offers the role.
 */
export function defaultProviderFor(role: ModelRole, active?: ProviderKind | null): ProviderKind {
  const rows = providerPresets();
  if (active && rows.some((p) => p.role === role && p.provider === active)) return active;
  // Planner, QA vision and Describe keep Replicate on Low, Medium and High. Fal pins are a Custom choice.
  const marked = isTextRole(role) ? rows.find((p) => p.role === role && p.provider === "replicate" && p.default === true) ?? rows.find((p) => p.role === role && p.provider === "replicate") : rows.find((p) => p.role === role && p.default === true);
  return marked?.provider ?? rows.find((p) => p.role === role)?.provider ?? "replicate";
}

/** Fal text pins share one endpoint. The saved pick keeps that endpoint, then the model name. */
export function listedPresetId(row: Pick<PresetRow, "provider" | "id" | "version">): string {
  if (row.provider === "fal" && row.version && row.version !== row.id && row.version.includes("/")) return `${row.id}:${row.version}`;
  return row.id;
}

/** A role's pin on a tier; with no tier, the pin the default (Medium) set uses for that role. */
export function presetFor(role: ModelRole, provider?: ProviderKind, tier?: QualityTier): PresetRow | undefined {
  const wanted = tier ?? pinTier(role, "medium");
  const rows = providerPresets().filter((p) => p.role === role && p.tier === wanted);
  if (provider) return rows.find((p) => p.provider === provider);
  const preferred = defaultProviderFor(role);
  return rows.find((p) => p.provider === preferred) ?? rows.find((p) => p.provider === "replicate") ?? rows[0];
}

export function presetDisplayName(row: Pick<PresetRow, "name" | "id">): string {
  return row.name || displayNameFromId(row.id);
}

export function presetByPick(role: ModelRole, provider: ProviderKind, id: string): PresetRow | undefined {
  return providerPresets().find((p) => p.role === role && p.provider === provider && (p.id === id || listedPresetId(p) === id));
}

/**
 * The pin a role takes on each quality tier. A plan costs cents and every picture and clip is made from it, so every tier
 * plans with the High planner; the other planner pins are there to choose by hand. Every other role takes its own tier.
 */
export const PLANNER_TIER: Readonly<Record<QualityTier, QualityTier>> = { low: "high", medium: "high", high: "high" };

export function pinTier(role: ModelRole, tier: QualityTier): QualityTier {
  return role === "planner" ? PLANNER_TIER[tier] : tier;
}

/**
 * Each role's pick on a quality tier. With an active provider (a service that runs every call on one provider), every
 * role takes that provider's pin, so a level never mixes providers by role; a role the provider has no pin for on that
 * tier takes its pin on the nearest tier, else none. Without one (the free app), each role takes its default provider's
 * pin, as the person's keys allow.
 */
export function picksForTier(tier: QualityTier, active?: ProviderKind | null): Record<ModelRole, string> {
  const out = {} as Record<ModelRole, string>;
  for (const role of MODEL_ROLES) {
    const pin = pinTier(role, tier);
    const row = active
      ? [pin, "medium" as const, ...QUALITY_TIERS].map((t) => presetFor(role, active, t)).find(Boolean)
      : presetFor(role, defaultProviderFor(role), pin) ?? presetFor(role, "replicate", pin);
    out[role] = row ? encodeRolePick(row.provider, row.id) : "";
  }
  return out;
}

/** A Replicate version id: 64 hex characters. */
const VERSION_ID = /^[0-9a-f]{64}$/i;

/**
 * The version a pinned model runs on, where its pin records one (a model that is not official on Replicate). Null for a
 * model Riff does not pin, or one whose pin names no version of its own (an official model, any Fal endpoint).
 */
export function pinnedVersion(provider: ProviderKind, id: string): string | null {
  const row = providerPresets().find((p) => p.provider === provider && p.id === id && VERSION_ID.test(p.version));
  return row?.version ?? null;
}

/** A role's pin on its own tier, so settings saved before the planner moved up still read as the tier they were. */
function ownTierPick(role: ModelRole, tier: QualityTier): string {
  const row = presetFor(role, defaultProviderFor(role), tier) ?? presetFor(role, "replicate", tier);
  return row ? encodeRolePick(row.provider, row.id) : "";
}

export function qualityFromRoles(roles: Record<ModelRole, string>): QualityPreset {
  const filled = MODEL_ROLES.filter((role) => Boolean(roles[role]));
  if (filled.length === 0) return "medium";
  const matches = QUALITY_TIERS.filter((tier) => {
    const picks = picksForTier(tier);
    return filled.every((role) => roles[role] === picks[role] || (role === "planner" && roles[role] === ownTierPick(role, tier)));
  });
  if (matches.length === 1) return matches[0]!;
  if (matches.includes("medium")) return "medium";
  return "custom";
}

export function missingKeyRoles(
  roles: Record<ModelRole, string>,
  connected: ReadonlySet<ProviderKind>,
): Array<{ role: ModelRole; provider: ProviderKind }> {
  const out: Array<{ role: ModelRole; provider: ProviderKind }> = [];
  for (const role of MODEL_ROLES) {
    const pick = parseRolePick(roles[role] ?? "");
    const provider = pick?.provider ?? defaultProviderFor(role);
    if (!connected.has(provider)) out.push({ role, provider });
  }
  return out;
}

/** One model's name without the task its endpoint is for: `openai/gpt-image-2` and `openai/gpt-image-2/edit` are one model. */
const imageModelOf = (id: string) => (splitModelRef(id).id || id).replace(/\/(text-to-image|image-to-image|edit)$/, "");

/**
 * The pinned endpoint that takes pictures of the same picture model, where a provider splits one model into an endpoint for
 * words and one for pictures. Null when the pick already is that endpoint, or its model has no other one.
 */
export function pictureEndpoint(provider: ProviderKind, id: string): string | null {
  const own = splitModelRef(id).id || id, model = imageModelOf(id);
  const pin = providerPresets().find((row) => row.role === "imageEdit" && row.provider === provider && imageModelOf(row.id) === model);
  return pin && pin.id !== own ? pin.id : null;
}
