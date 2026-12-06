import {
  complexityOf,
  decideRoute,
  defaultPolicy,
  hasPhotorealFace,
  isProviderKind,
  PROVIDER_KINDS,
  parseReferenceUses,
  type RateTable,
  shortModelName,
  type ModelOverride,
  type RouterDecision,
  type VideoPayload,
} from "@riff/core";
import type { SecretBox } from "../secrets/secrets.js";
import type { ModelRoles } from "../settings/settings-store.js";
import { loadRoutingPolicy } from "../settings/routing-policy.js";
import { loadRates, readRatesCache } from "../usage/rates-cache.js";
import { routerHelpersFrom } from "./route-shadow.js";

export type AutoRoute = {
  decision: RouterDecision;
  /** The draft pick, applied as this job's own model. */
  override: ModelOverride;
  /** Size to ask for when the user set none, in the spelling the form uses. */
  resolution: string | null;
  /** One plain line for the card: what was picked and why. */
  note: string;
  /** Frozen into the draft so HD, reshoot and resume never re-route. */
  frozen: NonNullable<VideoPayload["routed"]>;
};

/** Listed rates: the cache file first, then one catalog read (the estimate path does the same). */
async function ratesFor(dataDir: string | undefined): Promise<RateTable> {
  if (!dataDir) return {};
  const cached = readRatesCache(dataDir)?.rates;
  if (cached && Object.keys(cached).length) return cached;
  try {
    return await loadRates(dataDir);
  } catch {
    return {};
  }
}

function pinOverride(key: string): ModelOverride | null {
  const at = key.indexOf(":");
  if (at < 1) return null;
  const provider = key.slice(0, at);
  if (!isProviderKind(provider)) return null;
  return { provider, id: key.slice(at + 1) };
}

/**
 * Pick models for a new Generate or Planner draft. Returns null when the router has nothing to add:
 * the caller then keeps today's Settings behavior, which also covers the blocked cases.
 */
export async function planAutoRoute(opts: {
  body: {
    references?: unknown;
    cameraPresetId?: string | null;
    durationSec?: number;
    shotCut?: string;
    startImageAssetId?: string | null;
    generateAudio?: boolean;
    /** The shot or project asks for photoreal: routing prefers models listed for real-looking footage. */
    photoreal?: boolean;
    /** The film's style pack: a drawn style's cast pictures are not real faces. */
    stylePresetId?: string | null;
    /** The shot carries a layout clip. Only models that take a guide video can be picked. */
    layoutClip?: { durationSec: number; cuts: readonly number[] };
  };
  roles: ModelRoles;
  secrets: SecretBox;
  dataDir?: string;
}): Promise<AutoRoute | { fallbackNote: string } | null> {
  const policy = opts.dataDir ? loadRoutingPolicy(opts.dataDir).policy : defaultPolicy();
  let references: ReturnType<typeof parseReferenceUses>;
  try {
    references = parseReferenceUses(opts.body.references ?? []);
  } catch {
    return null;
  }
  const durationSec = typeof opts.body.durationSec === "number" && opts.body.durationSec > 0 ? opts.body.durationSec : 4;
  const decision = decideRoute(
    {
      faces: hasPhotorealFace(references, opts.body.stylePresetId),
      chained: opts.body.shotCut === "continue",
      startFrame: Boolean(opts.body.startImageAssetId),
      complexity: complexityFor(references, opts.body, durationSec),
      durationSec,
      preference: opts.body.photoreal === true ? "realism" : policy.preference,
      override: null,
      providers: Object.fromEntries(PROVIDER_KINDS.map((id) => [id, Boolean(opts.secrets.getText(id))])),
      settingsDraft: opts.roles.videoPreview,
      settingsFinal: opts.roles.videoFinal,
      referenceImages: references.length,
      ...(opts.body.layoutClip ? { layout: opts.body.layoutClip } : {}),
    },
    policy,
    routerHelpersFrom(await ratesFor(opts.dataDir)),
  );
  // Rule 7 is today's behavior. A block keeps Settings for this job and says so on the card.
  if (decision.blocked) return { fallbackNote: `Auto could not pick a model: ${decision.blocked.message} Using your Settings model.` };
  if (decision.rule === 7 || !decision.final) return null;
  const draft = decision.draft ?? decision.final;
  const override = pinOverride(draft.key);
  const final = pinOverride(decision.final.key);
  if (!override || !final) return null;
  const name = shortModelName(override.id, override.id);
  return {
    decision,
    override,
    resolution: draft.resolution ? draft.resolution.toLowerCase() : null,
    note: `Auto picked ${name}. ${decision.reasons[0] ?? ""}${decision.warning ? ` ${decision.warning}` : ""}`.trim(),
    frozen: {
      rule: decision.rule,
      skipDraft: decision.skipDraft,
      final: { ...final, resolution: decision.final.resolution ? decision.final.resolution.toLowerCase() : null },
      reasons: decision.reasons,
    },
  };
}


function complexityFor(references: ReturnType<typeof parseReferenceUses>, body: { cameraPresetId?: string | null; generateAudio?: boolean }, durationSec: number): number {
  return complexityOf({ references, cameraPresetId: body.cameraPresetId ?? null, durationSec, nativeAudio: body.generateAudio === true }).score;
}
