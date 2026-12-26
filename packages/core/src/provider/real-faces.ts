import { invalidInput } from "../errors.js";
import { splitModelRef, taskEndpoint, taskSiblings, type ProviderKind } from "./models.js";
import { RECAST_ONLY_MODELS } from "../jobs/recast-ids.js";
import { modelName, runningProviderNames } from "./model-label.js";
import { providerPresets, type PresetRow, type QualityTier } from "./presets.js";
import { styleProfile } from "../styles/profile.js";
import type { ModelRole } from "./roles.js";

export type RealFaces = "yes" | "no" | "unknown";

export type RealFacesRow = {
  provider: ProviderKind;
  id: string;
  value: RealFaces;
  source: string;
};

const SEEDANCE_SOURCE =
  "Fal partner moderation rejects real-looking faces (422 content_policy_violation, model_moderated).";
const VEO_SOURCE =
  "The single official-endpoint check returned no HTTP response or request id: timeout: The key could not be checked. Face support is unverified.";
const KLING_O3_STANDARD_SOURCE =
  "A live Fal request succeeded with identity as elements; the first frame matches the face still.";
const WAN_SOURCE =
  "A live Fal request succeeded with reference_image_urls; the first frame matches the face still.";
const OMNI_SOURCE =
  "A live Recast take sent two identity stills plus a motion guide on three Kling Omni pieces; the 1080×1920 9:16 draft keeps source poses and timing.";
const UNKNOWN_SOURCE = "No verified real-face result for this pin yet.";
const KLING_4_SOURCE =
  "Its Replicate page and readme say nothing about real faces, and no live run has checked one yet. The same maker's Kling 3 Omni takes them.";
const NANO_BANANA_SOURCE =
  "Its Replicate page says nothing about real faces, and no live run on Replicate has checked one yet. The same model on Fal is the online picture and cast-sheet model.";
const KLING_O1_SOURCE =
  "Its Replicate readme says it can replace or keep a character in a clip, but says nothing about real faces, and no live run has checked one yet.";
const KLING_45_SOURCE =
  "Its Replicate page says nothing about real faces, and no live run has checked one yet. The same maker's Kling 3 Omni takes them.";
const GEMINI_OMNI_SOURCE =
  "Its Replicate readme says Google's safety filters check the input media and that it holds onto faces; no live run has checked a real face yet.";
const GEMINI_PRO_SOURCE = "It looks at pictures and clips and makes none, so a real face does not change what it may do.";

const TIER_INDEX: Record<QualityTier, number> = { low: 0, medium: 1, high: 2 };

const EXPLICIT: ReadonlyArray<RealFacesRow> = [
  { provider: "fal", id: "bytedance/seedance-2.0/reference-to-video", value: "no", source: SEEDANCE_SOURCE },
  { provider: "fal", id: "bytedance/seedance-2.0/fast/reference-to-video", value: "no", source: SEEDANCE_SOURCE },
  { provider: "replicate", id: "bytedance/seedance-2.0", value: "no", source: SEEDANCE_SOURCE },
  { provider: "replicate", id: "bytedance/seedance-2.0-fast", value: "no", source: SEEDANCE_SOURCE },
  { provider: "replicate", id: "google/veo-3.1", value: "unknown", source: VEO_SOURCE },
  { provider: "fal", id: "fal-ai/kling-video/o3/standard/reference-to-video", value: "yes", source: KLING_O3_STANDARD_SOURCE },
  { provider: "fal", id: "alibaba/wan-3.0/reference-to-video", value: "yes", source: WAN_SOURCE },
  { provider: "replicate", id: "kwaivgi/kling-v3-omni-video", value: "yes", source: OMNI_SOURCE },
  { provider: "replicate", id: "kwaivgi/kling-v4.0", value: "unknown", source: KLING_4_SOURCE },
  // Counted as taking real faces by the owner's decision, so it can serve drafts with people in them; one live run with a real
  // face is still to confirm it.
  { provider: "replicate", id: "kwaivgi/kling-v4-flash", value: "yes", source: `${KLING_4_SOURCE} Taken as yes by the owner's decision; a live check is still to confirm it.` },
  { provider: "replicate", id: "kwaivgi/kling-v4.5-preview", value: "unknown", source: KLING_45_SOURCE },
  { provider: "fal", id: "kling/v4.5-preview/image-to-video", value: "unknown", source: KLING_45_SOURCE },
  { provider: "replicate", id: "kwaivgi/kling-o1", value: "unknown", source: KLING_O1_SOURCE },
  { provider: "replicate", id: "google/gemini-omni-1.2-flash", value: "unknown", source: GEMINI_OMNI_SOURCE },
  { provider: "replicate", id: "google/nano-banana-2.1", value: "unknown", source: NANO_BANANA_SOURCE },
  { provider: "replicate", id: "google/nano-banana-3", value: "unknown", source: NANO_BANANA_SOURCE },
  { provider: "replicate", id: "google/nano-banana-pro", value: "unknown", source: NANO_BANANA_SOURCE },
  { provider: "replicate", id: "google/gemini-3-pro", value: "unknown", source: GEMINI_PRO_SOURCE },
];

function pinKey(provider: ProviderKind, id: string): string {
  return `${provider}:${id}`;
}

const EXPLICIT_MAP = new Map(EXPLICIT.map((row) => [pinKey(row.provider, row.id), row]));

export function isSeedanceId(id: string): boolean {
  return /seedance/i.test(id);
}

export function isKlingO3Id(id: string): boolean {
  return /kling-video\/o3/i.test(id);
}

export function isKlingMotionControlId(id: string): boolean {
  const key = modelIdKey(id);
  return key === "kwaivgi/kling-v3-motion-control" || /kling-video\/v3\/(?:pro|standard)\/motion-control/i.test(key);
}

export function modelIdKey(id: string): string {
  return splitModelRef(id).id || id;
}

/** The pin for an endpoint, or for its twin where a provider splits one model by task. */
function pinnedPreset(key: string): PresetRow | undefined {
  const pins = providerPresets();
  const others = taskSiblings(key);
  return pins.find((pin) => pin.id === key) ?? pins.find((pin) => others.includes(pin.id));
}

/** A Kling model no pin names, by the version in its id: "Kling 3" for `kling-v3-video`. */
const klingByNumber = (key: string) => { const version = /kling[/-](?:video\/)?v?(\d+(?:\.\d+)?)/i.exec(key)?.[1]; return version ? `Kling ${version}` : "Kling"; };

/**
 * A model's short name for errors and notes raised deep in jobs. Where the running deployment names Recast plainly, a
 * model only Recast runs reads "Recast", as `modelName` says it, so no error names the model underneath.
 */
export function shortModelName(id: string, fallback = ""): string {
  const key = modelIdKey(id);
  if (runningProviderNames().recastNaming === "plain" && RECAST_ONLY_MODELS.includes(key)) return "Recast";
  if (taskEndpoint(key, "reference-to-video")) return pinnedPreset(key)?.name ?? key;
  if (isSeedanceId(key)) return "Seedance";
  if (isKlingO3Id(key)) return "Kling O3";
  if (isKlingMotionControlId(key)) return "Kling Motion";
  if (/kling-v3-omni/i.test(key)) return "Kling Omni";
  if (/kling/i.test(key)) return pinnedPreset(key)?.name ?? klingByNumber(key);
  if (/wan-3/i.test(key)) return "Wan 3.0";
  if (/veo-3\.1/i.test(key)) return "Veo 3.1";
  if (fallback) return fallback;
  // Where nothing of a model is told but its name, no part of its id is either.
  if (runningProviderNames().providerNames === "hidden") return modelName(runningProviderNames(), { id: key });
  const parts = key.split("/").filter(Boolean);
  return parts.slice(-2).join(" / ") || key;
}

export function realFacesOf(provider: ProviderKind, id: string): { value: RealFaces; source: string } {
  const key = modelIdKey(id);
  if (isSeedanceId(key)) return { value: "no", source: SEEDANCE_SOURCE };
  const hit = EXPLICIT_MAP.get(pinKey(provider, key));
  if (hit) return { value: hit.value, source: hit.source };
  return { value: "unknown", source: UNKNOWN_SOURCE };
}

export function realFacesTable(): RealFacesRow[] {
  const seen = new Set<string>();
  const out: RealFacesRow[] = [];
  for (const pin of providerPresets()) {
    const key = pinKey(pin.provider, pin.id);
    if (seen.has(key)) continue;
    seen.add(key);
    const row = realFacesOf(pin.provider, pin.id);
    out.push({ provider: pin.provider, id: pin.id, value: row.value, source: row.source });
  }
  return out;
}

/** A cast picture counts as a real face, unless the film's style draws its cast (`StyleProfile.realFaces`). */
export function hasPhotorealFace(uses: ReadonlyArray<{ role: string }>, stylePackId?: string | null): boolean {
  return styleProfile(stylePackId).realFaces && uses.some((row) => row.role === "identity");
}

export type FaceRoute = {
  pick: { provider: ProviderKind; id: string; version: string | null };
  requestedId: string;
  note: string | null;
  blocked: { message: string; hint: string } | null;
};

export function noFaceModelCopy(): { message: string; hint: string } {
  return {
    message: "No model on this key can take real faces.",
    hint: "Pick another in Settings, or edit the inputs.",
  };
}

export function faceSwapMessage(fromId: string, toId: string): string {
  return `${shortModelName(fromId)} can't take real faces, so this take uses ${shortModelName(toId)}`;
}

function videoRoles(role: ModelRole): ModelRole[] {
  if (role === "videoPreview" || role === "videoFinal") return ["videoPreview", "videoFinal"];
  return [role];
}

function eligiblePin(
  pin: PresetRow,
  rejected: ReadonlySet<string>,
): boolean {
  if (rejected.has(pin.id)) return false;
  return realFacesOf(pin.provider, pin.id).value !== "no";
}

function currentTier(provider: ProviderKind, id: string, role: ModelRole): QualityTier {
  const hit = providerPresets().find((p) => p.provider === provider && p.id === id && videoRoles(role).includes(p.role));
  return hit?.tier ?? "medium";
}

export function scorePin(pin: PresetRow, opts: { provider: ProviderKind; role: ModelRole; currentTier: QualityTier }, faces: RealFaces = realFacesOf(pin.provider, pin.id).value): number[] {
  const klingFirst = opts.provider === "fal" && isKlingO3Id(pin.id) ? 0 : 1;
  const distance = Math.abs(TIER_INDEX[pin.tier] - TIER_INDEX[opts.currentTier]);
  const facesRank = faces === "yes" ? 0 : 1;
  const rolePenalty = pin.role === opts.role ? 0 : 1;
  return [klingFirst, facesRank, distance, rolePenalty];
}

function better(a: number[], b: number[]): boolean {
  for (let i = 0; i < a.length; i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d !== 0) return d < 0;
  }
  return false;
}

function pickFallback(opts: {
  provider: ProviderKind;
  role: ModelRole;
  currentId: string;
  rejected: ReadonlySet<string>;
  offered?: ReadonlyArray<{ provider: ProviderKind; id: string }> | null;
}): PresetRow | null {
  const roles = videoRoles(opts.role);
  const tier = currentTier(opts.provider, opts.currentId, opts.role);
  const bestById = new Map<string, { pin: PresetRow; score: number[] }>();
  for (const pin of providerPresets()) {
    if (pin.provider !== opts.provider) continue;
    if (!roles.includes(pin.role)) continue;
    if (!eligiblePin(pin, opts.rejected)) continue;
    if (opts.offered && !opts.offered.some((row) => row.provider === pin.provider && (row.id === pin.id || taskSiblings(pin.id).includes(row.id)))) continue;
    const score = scorePin(pin, { provider: opts.provider, role: opts.role, currentTier: tier });
    const prev = bestById.get(pin.id);
    if (!prev || better(score, prev.score)) bestById.set(pin.id, { pin, score });
  }
  let best: PresetRow | null = null;
  let bestScore: number[] | null = null;
  for (const row of bestById.values()) {
    if (!best || !bestScore || better(row.score, bestScore)) {
      best = row.pin;
      bestScore = row.score;
    }
  }
  return best;
}

export function planFaceRoute(opts: {
  provider: ProviderKind;
  id: string;
  role: ModelRole;
  hasPhotorealFace: boolean;
  rejectedIds?: readonly string[];
  /** The models a service offers for the role (`rosterModels`): the route moves only to one of them. */
  offered?: ReadonlyArray<{ provider: ProviderKind; id: string }> | null;
}): FaceRoute {
  const requestedId = modelIdKey(opts.id);
  const version = splitModelRef(opts.id).version;
  const base = {
    pick: { provider: opts.provider, id: requestedId, version },
    requestedId,
    note: null as string | null,
    blocked: null as FaceRoute["blocked"],
  };
  // Video selection needs loaded schemas and the complete inputs at enqueue.
  if (opts.role === "videoPreview" || opts.role === "videoFinal") return base;
  if (!opts.hasPhotorealFace) return base;
  const rejected = new Set((opts.rejectedIds ?? []).map(modelIdKey));
  const currentFaces = realFacesOf(opts.provider, requestedId).value;
  if (currentFaces !== "no" && !rejected.has(requestedId)) return base;
  const hit = pickFallback({
    provider: opts.provider,
    role: opts.role,
    currentId: requestedId,
    rejected: new Set([...rejected, requestedId]),
    offered: opts.offered,
  });
  if (!hit) {
    const copy = noFaceModelCopy();
    return { ...base, blocked: copy };
  }
  const note = currentFaces === "no" || rejected.has(requestedId) ? faceSwapMessage(requestedId, hit.id) : null;
  return {
    pick: { provider: hit.provider, id: hit.id, version: hit.version },
    requestedId,
    note,
    blocked: null,
  };
}

export function assertFaceRoute(route: FaceRoute): FaceRoute {
  if (route.blocked) throw invalidInput(route.blocked.message, route.blocked.hint);
  return route;
}
