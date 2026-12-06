import { realFacesOf } from "../provider/real-faces.js";
import { isProviderKind, type ProviderKind } from "../provider/models.js";
import data from "./policy.json";

/** How a pin treats real faces. Ordered from most to least permissive. */
export type PolicyFaces = "yes" | "sometimes" | "unknown" | "no";
export type RouterTier = "economy" | "standard" | "premium";
/** `realism` prefers the models listed for real-looking footage, after the face and start-frame rules, which still win. */
export type RouterPreference = "economy" | "balanced" | "quality" | "realism";

export type RouterModel = {
  tier: RouterTier;
  realFaces: PolicyFaces;
  startFrame: boolean;
  durationSec?: [number, number];
  resolutions?: string[];
  usdPerSec?: Record<string, number>;
  /** Input fields sent as is on every call to this pin. */
  send?: Record<string, string | number | boolean>;
  /** References beyond `free` cost `usdEach` per image on top of the per-second rate. */
  extraReferences?: { free: number; usdEach: number };
  /** The pin takes a layout clip (a 3D blockout) as its guide video. */
  layoutGuide?: boolean;
  /** A fixed fee per request, on top of the per-second rate. */
  requestUsd?: number;
  /** Each shot is billed for at least this many seconds. */
  minShotSec?: number;
  /** A reference-less request makes this many pictures itself, each billed at this price. */
  generatedReferenceUsd?: number;
  /** The pin follows cuts inside one layout clip (several shots in one clip). */
  layoutCuts?: boolean;
  priceSource?: string;
};

export type RouterChains = { faces: string[]; startFrame: string[]; noStartFrame: string[]; premium: string[]; realism: string[]; layout: string[] };

export type RouterPolicy = {
  version: 1;
  preference: RouterPreference;
  requirePriceListed: boolean;
  maxFinalUsd: number;
  models: Record<string, RouterModel>;
  chains: RouterChains;
};

export type PolicyLoad = { policy: RouterPolicy; warnings: string[] };

const FACE_RANK: Record<PolicyFaces, number> = { yes: 3, sometimes: 2, unknown: 1, no: 0 };
const TIERS: readonly string[] = ["economy", "standard", "premium"];
const FACES: readonly string[] = ["yes", "sometimes", "unknown", "no"];
const PREFERENCES: readonly string[] = ["economy", "balanced", "quality", "realism"];
const CHAIN_KEYS = ["faces", "startFrame", "noStartFrame", "premium", "realism", "layout"] as const;

export function policyKey(provider: ProviderKind, id: string): string {
  return `${provider}:${id}`;
}

function splitKey(key: string): { provider: ProviderKind; id: string } | null {
  const at = key.indexOf(":");
  if (at < 1) return null;
  const provider = key.slice(0, at);
  if (!isProviderKind(provider)) return null;
  return { provider, id: key.slice(at + 1) };
}

/** The code's own opinion, which the policy may only tighten. */
export function codeFaces(key: string): PolicyFaces {
  const parts = splitKey(key);
  return parts ? realFacesOf(parts.provider, parts.id).value : "unknown";
}

function num(raw: unknown): number | null {
  return typeof raw === "number" && Number.isFinite(raw) ? raw : null;
}

function parseModel(key: string, raw: unknown, warnings: string[]): RouterModel | null {
  if (!splitKey(key)) {
    warnings.push(`models.${key}: use provider:model-id.`);
    return null;
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    warnings.push(`models.${key}: expected an object.`);
    return null;
  }
  const row = raw as Record<string, unknown>;
  if (typeof row.tier !== "string" || !TIERS.includes(row.tier)) {
    warnings.push(`models.${key}.tier: use economy, standard or premium.`);
    return null;
  }
  if (typeof row.realFaces !== "string" || !FACES.includes(row.realFaces)) {
    warnings.push(`models.${key}.realFaces: use yes, sometimes, unknown or no.`);
    return null;
  }
  let realFaces = row.realFaces as PolicyFaces;
  const code = codeFaces(key);
  const ceiling: PolicyFaces = code === "yes" ? "yes" : code;
  if (FACE_RANK[realFaces] > FACE_RANK[ceiling]) {
    warnings.push(`models.${key}.realFaces: the code says ${code}; the policy can only be stricter.`);
    realFaces = ceiling;
  }
  const out: RouterModel = { tier: row.tier as RouterTier, realFaces, startFrame: row.startFrame === true };
  if (Array.isArray(row.durationSec) && row.durationSec.length === 2) {
    const [lo, hi] = [num(row.durationSec[0]), num(row.durationSec[1])];
    if (lo !== null && hi !== null && lo > 0 && hi >= lo) out.durationSec = [lo, hi];
    else warnings.push(`models.${key}.durationSec: use [min, max] seconds.`);
  }
  if (Array.isArray(row.resolutions)) out.resolutions = row.resolutions.filter((r): r is string => typeof r === "string");
  if (row.usdPerSec && typeof row.usdPerSec === "object" && !Array.isArray(row.usdPerSec)) {
    const prices: Record<string, number> = {};
    for (const [res, price] of Object.entries(row.usdPerSec as Record<string, unknown>)) {
      const n = num(price);
      if (n !== null && n >= 0) prices[res] = n;
      else warnings.push(`models.${key}.usdPerSec.${res}: use a number of dollars.`);
    }
    out.usdPerSec = prices;
  }
  if (row.send && typeof row.send === "object" && !Array.isArray(row.send)) {
    const send: Record<string, string | number | boolean> = {};
    for (const [field, value] of Object.entries(row.send as Record<string, unknown>)) {
      if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") send[field] = value;
    }
    out.send = send;
  }
  if (row.extraReferences && typeof row.extraReferences === "object" && !Array.isArray(row.extraReferences)) {
    const extra = row.extraReferences as Record<string, unknown>;
    const free = num(extra.free);
    const usdEach = num(extra.usdEach);
    if (free !== null && usdEach !== null && free >= 0 && usdEach >= 0) out.extraReferences = { free, usdEach };
    else warnings.push(`models.${key}.extraReferences: use { free, usdEach }.`);
  }
  if (row.layoutGuide === true) out.layoutGuide = true;
  const fee = num(row.requestUsd);
  if (fee !== null && fee >= 0) out.requestUsd = fee;
  else if (row.requestUsd !== undefined) warnings.push(`models.${key}.requestUsd: use a number of dollars.`);
  const minShot = num(row.minShotSec);
  if (minShot !== null && minShot > 0) out.minShotSec = minShot;
  else if (row.minShotSec !== undefined) warnings.push(`models.${key}.minShotSec: use seconds above zero.`);
  const genRef = num(row.generatedReferenceUsd);
  if (genRef !== null && genRef >= 0) out.generatedReferenceUsd = genRef;
  if (row.layoutCuts === true) out.layoutCuts = true;
  if (typeof row.priceSource === "string") out.priceSource = row.priceSource;
  return out;
}

function parseChains(raw: unknown, models: Record<string, RouterModel>, warnings: string[]): Partial<RouterChains> {
  const out: Partial<RouterChains> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const name of CHAIN_KEYS) {
    const list = (raw as Record<string, unknown>)[name];
    if (list === undefined) continue;
    if (!Array.isArray(list)) {
      warnings.push(`chains.${name}: expected a list.`);
      continue;
    }
    out[name] = list.filter((key): key is string => {
      const ok = typeof key === "string" && key in models;
      if (!ok) warnings.push(`chains.${name}: ${String(key)} is not a listed model; skipped.`);
      return ok;
    });
  }
  return out;
}

/** Validate a policy file and lay it over `base`. A bad entry is skipped with a warning; it never throws. */
export function mergePolicy(base: RouterPolicy, raw: unknown): PolicyLoad {
  const warnings: string[] = [];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { policy: base, warnings: ["The routing file must be a JSON object."] };
  }
  const row = raw as Record<string, unknown>;
  if (row.version !== undefined && row.version !== 1) {
    return { policy: base, warnings: [`version: ${String(row.version)} is not supported; using the built-in policy.`] };
  }
  const models: Record<string, RouterModel> = { ...base.models };
  if (row.models && typeof row.models === "object" && !Array.isArray(row.models)) {
    for (const [key, value] of Object.entries(row.models as Record<string, unknown>)) {
      const parsed = parseModel(key, value, warnings);
      if (parsed) models[key] = parsed;
    }
  }
  const chains = { ...base.chains, ...parseChains(row.chains, models, warnings) };
  for (const name of CHAIN_KEYS) chains[name] = chains[name].filter((key) => key in models);
  let preference = base.preference;
  if (row.preference !== undefined) {
    if (typeof row.preference === "string" && PREFERENCES.includes(row.preference)) preference = row.preference as RouterPreference;
    else warnings.push("preference: use economy, balanced, quality or realism.");
  }
  let maxFinalUsd = base.maxFinalUsd;
  if (row.maxFinalUsd !== undefined) {
    const n = num(row.maxFinalUsd);
    if (n !== null && n > 0) maxFinalUsd = n;
    else warnings.push("maxFinalUsd: use a number of dollars above zero.");
  }
  return {
    policy: {
      version: 1,
      preference,
      requirePriceListed: typeof row.requirePriceListed === "boolean" ? row.requirePriceListed : base.requirePriceListed,
      maxFinalUsd,
      models,
      chains,
    },
    warnings,
  };
}

let builtIn: PolicyLoad | null = null;

/** The bundled policy, validated the same way a user file is. Pins the code marks stricter are tightened here too. */
export function defaultPolicy(): RouterPolicy {
  if (!builtIn) {
    const empty: RouterPolicy = { version: 1, preference: "balanced", requirePriceListed: true, maxFinalUsd: 3, models: {}, chains: { faces: [], startFrame: [], noStartFrame: [], premium: [], realism: [], layout: [] } };
    builtIn = mergePolicy(empty, data);
  }
  return builtIn.policy;
}

export function defaultPolicyWarnings(): string[] {
  defaultPolicy();
  return builtIn?.warnings ?? [];
}

/** Fixed input fields the policy asks for on this model id, whichever provider serves it. */
export function policySendFor(modelId: string): Record<string, string | number | boolean> | null {
  const bare = modelId.replace(/^(fal|replicate):/, "").split(":")[0] ?? modelId;
  for (const [key, model] of Object.entries(defaultPolicy().models)) {
    if (key.endsWith(`:${bare}`) && model.send) return model.send;
  }
  return null;
}
