import {
  complexityOf,
  decideRoute,
  estimateVideo,
  hasPhotorealFace,
  isProviderKind,
  PROVIDER_KINDS,
  type RateTable,
  type RouterDecision,
  type RouterHelpers,
  type RouterInput,
  type RouterPolicy,
  type VideoPayload,
} from "@riff/core";
import type { AgentLog } from "../ledger/agent-log.js";
import type { SecretBox } from "../secrets/secrets.js";
import type { ModelRoles, SettingsStore } from "../settings/settings-store.js";

/** Catalog rates as dollars per second. A model with no per-second row has no listed price. */
export function routerHelpersFrom(rates: RateTable): RouterHelpers {
  return {
    listedUsdPerSec: (key, resolution) => {
      const id = key.replace(/^(fal|replicate):/, "");
      const row = rates[id] ?? rates[key];
      if (!row) return null;
      if (row.tariffs) {
        const micros = estimateVideo({ rates: row.tariffs }, { durationSec: 1, resolution: resolution ?? "", mode: "text", generateAudio: false, referenceImages: 0 });
        if (micros !== null) return micros / 1_000_000;
      }
      return row.unit === "second" && row.microUsd !== null ? row.microUsd / 1_000_000 : null;
    },
  };
}

/** What the router needs to know about a request that is about to become a job. */
export function routerInputFor(opts: {
  payload: VideoPayload;
  settings: SettingsStore;
  secrets: SecretBox;
  roles: ModelRoles;
  policy: RouterPolicy;
  override?: string | null;
  nativeAudio?: boolean;
}): RouterInput {
  const { payload } = opts;
  return {
    faces: hasPhotorealFace(payload.references, payload.stylePresetId),
    chained: payload.shotCut === "continue",
    startFrame: Boolean(payload.startImageAssetId),
    complexity: complexityOf({ references: payload.references, cameraPresetId: payload.cameraPresetId, durationSec: payload.durationSec, nativeAudio: opts.nativeAudio ?? payload.generateAudio }).score,
    durationSec: payload.durationSec,
    preference: opts.policy.preference,
    override: opts.override ?? null,
    providers: Object.fromEntries(PROVIDER_KINDS.map((id) => [id, Boolean(opts.secrets.getText(id))])),
    settingsDraft: opts.roles.videoPreview,
    settingsFinal: opts.roles.videoFinal,
    rejected: payload.rejectedFaceModels?.map((id) => (id.includes(":") && isProviderKind(id.slice(0, id.indexOf(":"))) ? id : `${payload.faceModel?.provider ?? "fal"}:${id}`)),
  };
}

/** Compute what the router would pick and record it in the agent log. It never changes the job. */
export function logShadowRoute(opts: {
  log: AgentLog;
  jobId: string;
  projectId: string | null;
  input: RouterInput;
  policy: RouterPolicy;
  helpers: RouterHelpers;
  actual: { draft: string; final: string };
}): RouterDecision | null {
  let decision: RouterDecision;
  try {
    decision = decideRoute(opts.input, opts.policy, opts.helpers);
  } catch {
    return null;
  }
  opts.log.append({
    jobId: opts.jobId,
    projectId: opts.projectId,
    actor: "runner",
    action: "router_decision",
    detail: {
      mode: "shadow",
      rule: decision.rule,
      draft: decision.draft?.key ?? null,
      final: decision.final?.key ?? null,
      draftResolution: decision.draft?.resolution ?? null,
      finalResolution: decision.final?.resolution ?? null,
      skipDraft: decision.skipDraft,
      estimateUsd: decision.estimate.finalUsd,
      reasons: decision.reasons,
      blocked: decision.blocked?.message ?? null,
      actualDraft: opts.actual.draft,
      actualFinal: opts.actual.final,
    },
  });
  return decision;
}
