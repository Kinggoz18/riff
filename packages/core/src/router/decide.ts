import type { ProviderKind } from "../provider/models.js";
import { layoutBilledSeconds } from "../blocking/layout.js";
import { codeFaces, type PolicyFaces, type RouterModel, type RouterPolicy, type RouterPreference } from "./policy.js";

/** A model plus the size to ask for. */
export type RoutedPin = { key: string; resolution: string | null; usdPerSec: number | null };

export type RouterInput = {
  faces: boolean;
  /** A planner continue cut, or a start frame taken from an earlier shot. */
  chained: boolean;
  startFrame: boolean;
  complexity: number;
  durationSec: number;
  preference: RouterPreference;
  /** The user's own pick for this job. It wins; the router only checks it. */
  override: string | null;
  /** Keys saved per provider. A model whose provider has no key is never chosen. */
  providers: Record<ProviderKind, boolean>;
  /** The Settings picks, used when no rule applies. */
  settingsDraft: string;
  settingsFinal: string;
  /** Models a 422 likeness error already rejected for this shot. */
  rejected?: readonly string[];
  /** Reference images sent; some pins charge for each one past a free count. */
  referenceImages?: number;
  /** The identity references need more than Kling O3 takes. */
  referencesOverO3?: boolean;
  /** The shot carries a layout clip (3D blockout). Only models that take a guide video qualify. */
  layout?: { durationSec: number; cuts: readonly number[] };
};

export type RouterHelpers = {
  /** Listed dollars per second from the catalog, or null. A listed rate wins over the policy file. */
  listedUsdPerSec: (key: string, resolution: string | null) => number | null;
  /** Why the model cannot take this request, or null. Catalog checks such as aspect ratio live here. */
  problemOf?: (key: string) => string | null;
};

export type RouterDecision = {
  rule: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
  /** Null when the shot skips the draft. */
  draft: RoutedPin | null;
  final: RoutedPin | null;
  skipDraft: boolean;
  reasons: string[];
  estimate: { draftUsd: number | null; finalUsd: number | null };
  blocked: { message: string; problems: string[] } | null;
  /** Shown beside the pick before any spend, for example when real faces go to a model not proven on them. */
  warning?: string;
};

const PROVIDER_OF = (key: string): ProviderKind => (key.includes(":") ? key.slice(0, key.indexOf(":")) : "replicate");
const KLING_O3_STANDARD = "fal:fal-ai/kling-video/o3/standard/reference-to-video";
const OMNI = "replicate:kwaivgi/kling-v3-omni-video";
const PREMIUM_COMPLEXITY = 4;

function rate(policy: RouterPolicy, helpers: RouterHelpers, key: string, resolution: string | null): number | null {
  const listed = helpers.listedUsdPerSec(key, resolution);
  if (listed !== null) return listed;
  const model = policy.models[key];
  if (!model?.usdPerSec) return null;
  if (resolution && resolution in model.usdPerSec) return model.usdPerSec[resolution] ?? null;
  return null;
}

function pickResolution(model: RouterModel | undefined, which: "draft" | "final", preference: RouterPreference): string | null {
  const list = model?.resolutions;
  if (!list || list.length === 0) return null;
  if (which === "draft") return list[0] ?? null;
  if (preference === "quality" || preference === "realism") return list[list.length - 1] ?? null;
  return list.length >= 3 ? (list[1] ?? null) : (list[list.length - 1] ?? null);
}

function facesAllowed(level: PolicyFaces): boolean {
  return level === "yes";
}

type Gate = { ok: boolean; problem: string | null };

export function decideRoute(input: RouterInput, policy: RouterPolicy, helpers: RouterHelpers): RouterDecision {
  const rejected = new Set(input.rejected ?? []);
  const blockedBy: string[] = [];

  /** Can this key run the request at all, ignoring cost? */
  const gate = (key: string, opts: { needStart?: boolean; faces?: boolean; layout?: boolean }): Gate => {
    const model = policy.models[key];
    if (!model) return { ok: false, problem: `${key} is not in the routing policy.` };
    if (!input.providers[PROVIDER_OF(key)]) return { ok: false, problem: `${key}: no ${PROVIDER_OF(key)} key is saved.` };
    if (rejected.has(key)) return { ok: false, problem: `${key}: rejected these faces.` };
    if (opts.needStart && !model.startFrame) return { ok: false, problem: `${key}: takes no start frame.` };
    if (opts.layout && !model.layoutGuide) return { ok: false, problem: `${key}: takes no layout clip.` };
    if (opts.layout && input.layout?.cuts.length && !model.layoutCuts) return { ok: false, problem: `${key}: takes one continuous layout clip, and this scene has cuts.` };
    if (opts.faces && !facesAllowed(model.realFaces)) return { ok: false, problem: `${key}: real faces are ${model.realFaces}.` };
    if (opts.faces && !facesAllowed(codeFaces(key))) return { ok: false, problem: `${key}: real faces are ${codeFaces(key)}.` };
    const [, max] = model.durationSec ?? [0, Infinity];
    if (input.durationSec > max) return { ok: false, problem: `${key}: accepts output up to ${max} s; this clip is ${input.durationSec} s.` };
    const below = model.durationSec?.[0] ?? 0;
    if (input.durationSec < below) return { ok: false, problem: `${key}: needs at least ${below} s.` };
    const problem = helpers.problemOf?.(key) ?? null;
    if (problem) return { ok: false, problem: `${key}: ${problem}` };
    return { ok: true, problem: null };
  };

  const pin = (key: string, which: "draft" | "final"): RoutedPin => {
    const resolution = pickResolution(policy.models[key], which, input.preference);
    return { key, resolution, usdPerSec: rate(policy, helpers, key, resolution) };
  };
  const cost = (p: RoutedPin | null): number | null => {
    if (!p || p.usdPerSec === null) return null;
    const row = policy.models[p.key];
    const extra = row?.extraReferences;
    const paidRefs = extra ? Math.max(0, (input.referenceImages ?? 0) - extra.free) : 0;
    // A layout clip is billed per shot at the model's minimum, plus its flat request fee.
    const seconds = input.layout && row?.minShotSec ? layoutBilledSeconds(input.layout, row.minShotSec) : input.durationSec;
    // A layout request with no pictures of its own has the model make some, and that is billed.
    const generated = input.layout && (input.referenceImages ?? 0) === 0 ? row?.generatedReferenceUsd ?? 0 : 0;
    return Math.round((p.usdPerSec * seconds + (row?.requestUsd ?? 0) + generated + paidRefs * (extra?.usdEach ?? 0)) * 100) / 100;
  };
  /** Priced, and the final fits the cap. */
  const affordable = (p: RoutedPin, final: boolean): boolean => {
    if (p.usdPerSec === null) return !policy.requirePriceListed;
    return !final || (cost(p) ?? 0) <= policy.maxFinalUsd;
  };

  const first = (keys: readonly string[], opts: { needStart?: boolean; faces?: boolean; layout?: boolean }): string | null => {
    for (const key of keys) {
      const g = gate(key, opts);
      if (!g.ok) {
        if (g.problem) blockedBy.push(g.problem);
        continue;
      }
      if (!affordable(pin(key, "final"), true)) {
        blockedBy.push(`${key}: no listed price, or over $${policy.maxFinalUsd.toFixed(2)} for this clip.`);
        continue;
      }
      return key;
    }
    return null;
  };

  const done = (rule: RouterDecision["rule"], draftKey: string | null, finalKey: string, reasons: string[], extra: Partial<RouterDecision> = {}): RouterDecision => {
    const draft = draftKey ? pin(draftKey, "draft") : null;
    const final = pin(finalKey, "final");
    return { rule, draft, final, skipDraft: draftKey === null, reasons, estimate: { draftUsd: cost(draft), finalUsd: cost(final) }, blocked: null, ...extra };
  };
  const stop = (rule: RouterDecision["rule"], message: string): RouterDecision => ({
    rule, draft: null, final: null, skipDraft: false, reasons: [message], estimate: { draftUsd: null, finalUsd: null },
    blocked: { message, problems: [...new Set(blockedBy)] },
  });

  // 1. The user's own pick wins. The router only reports it.
  if (input.override) {
    // The pick stands. A problem the router can see is reported beside it, not used to overrule it.
    const g = policy.models[input.override] ? gate(input.override, {}) : { ok: true, problem: null };
    return done(1, input.override, input.override, ["Your pick for this job.", ...(g.ok || !g.problem ? [] : [`Note: ${g.problem}`])]);
  }

  // 8. A layout clip: only models that take a guide video. Real faces prefer a model proven on them; if none qualifies the
  // best layout model still runs, with a warning, and a likeness rejection never retries on the same model.
  if (input.layout) {
    const pinned = (key: string, reasons: string[], extra: Partial<RouterDecision> = {}) => done(8, key, key, reasons, extra);
    if (input.faces) {
      const proven = first(policy.chains.layout, { faces: true, layout: true });
      if (proven) return pinned(proven, ["Layout clip with real faces: a model that has taken them."]);
      const any = first(policy.chains.layout, { layout: true });
      if (!any) return stop(8, "No available model takes a layout clip for this shot.");
      const warning = "This layout model has not been proven on real faces and may reject them. If it does, Riff will not retry on the same model.";
      return pinned(any, ["Layout clip: the best layout model available.", `Warning: ${warning}`], { warning });
    }
    const key = first(policy.chains.layout, { layout: true });
    if (!key) return stop(8, "No available model takes a layout clip for this shot.");
    return pinned(key, ["Layout clip: a model that takes a guide video."]);
  }

  // 2. Real faces: only models proven to take them, the same model for draft and final.
  if (input.faces) {
    const chain = input.referencesOverO3 ? [OMNI] : policy.chains.faces;
    const key = first(chain, { faces: true, needStart: input.chained || input.startFrame });
    if (!key) return stop(2, "No available model takes real faces for this shot.");
    return done(2, key, key, ["Real faces: a model that has taken them."]);
  }

  // Realism: the models listed for real-looking footage. Faces already went by their own rule above; a start frame limits the list to pins that take one.
  if (input.preference === "realism") {
    const needStart = input.chained || input.startFrame;
    const key = first(policy.chains.realism.length ? policy.chains.realism : policy.chains.premium, { needStart });
    if (key) return done(5, key, key, ["Realism: a model listed for real-looking footage."]);
  }

  // 3. A start frame: only models with a start-frame input.
  if (input.chained || input.startFrame) {
    const key = first(policy.chains.startFrame, { needStart: true });
    if (!key) return stop(3, "No available model takes a start frame for this shot.");
    const quality = input.preference === "quality" && gate(KLING_O3_STANDARD, { needStart: true }).ok && affordable(pin(KLING_O3_STANDARD, "final"), true);
    return done(3, key, quality ? KLING_O3_STANDARD : key, [input.chained ? "A continue cut needs a start frame." : "A start picture needs a start frame."]);
  }

  // 5 first when asked for quality on a hard shot (checked before 4, which is economy only).
  if (input.preference === "quality" && input.complexity >= PREMIUM_COMPLEXITY) {
    const premium = first(policy.chains.premium, {});
    const composition = first(policy.chains.noStartFrame, {});
    if (premium && composition) {
      return done(5, composition, premium, ["A hard shot at the quality setting: a cheap draft for composition, a premium final."]);
    }
  }

  // 4. Economy with no faces and no start frame.
  if (input.preference === "economy") {
    const key = first(policy.chains.noStartFrame, {});
    if (key) {
      const skip = input.complexity <= 1 && input.durationSec <= 4;
      return done(4, skip ? null : key, key, [skip ? "A simple short shot: one cheap model for the draft and the final." : "Economy: a low-resolution draft, then the same model."]);
    }
  }

  // 6. The clip is longer than the Settings model allows: look for a model that covers it.
  const tooLong = [input.settingsDraft, input.settingsFinal].some((key) => {
    const model = policy.models[key];
    return Boolean(model?.durationSec && input.durationSec > model.durationSec[1]);
  });
  if (tooLong) {
    const key = first(policy.chains.noStartFrame, {});
    if (!key) return stop(6, `No available model accepts a ${input.durationSec} s clip.`);
    return done(6, key, key, ["The Settings model cannot make a clip this long."]);
  }

  // 7. Otherwise, today's behavior.
  return done(7, input.settingsDraft, input.settingsFinal, ["Settings pick."]);
}
