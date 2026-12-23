import { invalidInput } from "../errors.js";
import { attachSchema } from "../provider/client.js";
import { parseRolePick, splitModelRef, type CatalogModel, type ProviderKind } from "../provider/models.js";
import { missingKeyLine, runningProviderNames } from "../provider/model-label.js";
import { pinnedVersion } from "../provider/presets.js";
import type { ProviderClient } from "../provider/types.js";
import type { ModelRole } from "../provider/roles.js";
import { rolesFor } from "../provider/schema.js";
import type { PaidResult } from "../paid/run.js";
import type { UsageKind } from "../types.js";
import type { NewUsageEntry } from "../usage-meter.js";

export type RolePick = { provider: ProviderKind; id: string; version: string | null };

export function resolveRole(roles: Record<ModelRole, string>, role: ModelRole): RolePick {
  const pick = parseRolePick(roles[role] ?? "");
  if (!pick) throw invalidInput("Pick a model for this role.", "Open Settings and choose a model.");
  const { id, version } = splitModelRef(pick.id);
  if (!id) throw invalidInput("Pick a model for this role.", "Open Settings and choose a model.");
  return { provider: pick.provider, id, version };
}

/**
 * Load the catalog model, pinned to a version: the one the role pick names, else, for a model that is not official, the
 * version Riff pinned it to (`pinnedVersion`), so a community model never changes its inputs under a running service.
 */
export async function loadRoleModel(client: ProviderClient, pick: RolePick): Promise<CatalogModel> {
  const base = await client.getModel(pick.id);
  const version = pick.version ?? (base.official ? null : pinnedVersion(pick.provider, pick.id));
  if (!version) return base;
  const ver = await client.getVersion(pick.id, version);
  return attachSchema(base, ver.schema, ver.id);
}

/**
 * A model for a role when the one picked is gone from its provider: the first in the catalog whose schema does that
 * role's job (what it takes and what it returns), never chosen by name. Null when none does.
 */
export function capableModel(catalog: readonly CatalogModel[], role: ModelRole, goneId: string): CatalogModel | null {
  return catalog.find((model) => model.id !== goneId && Boolean(model.schema) && rolesFor(model.caps).includes(role)) ?? null;
}

/** Whether an error says the provider no longer lists a model. */
export function modelGone(error: unknown): boolean {
  const e = error as { code?: unknown; message?: unknown; httpStatus?: unknown } | null;
  return Boolean(e) && (e!.code === "not_found" || e!.httpStatus === 404 || e!.httpStatus === 410 || e!.message === "That model is not listed.");
}

export function videoRoleForQuality(quality: "draft" | "final"): ModelRole {
  return quality === "draft" ? "videoPreview" : "videoFinal";
}

export function draftPlan(roles: Record<ModelRole, string>): { video: RolePick } {
  return { video: resolveRole(roles, "videoPreview") };
}

export function hdPlan(roles: Record<ModelRole, string>, needsUpscale: boolean): { video: RolePick; upscale: RolePick | null } {
  return {
    video: resolveRole(roles, "videoFinal"),
    upscale: needsUpscale ? resolveRole(roles, "upscale") : null,
  };
}

/** One quality role per shot. Needs map onto that model's live schema; the router does not pick a second model. */
export function shotPlan(
  roles: Record<ModelRole, string>,
  quality: "draft" | "final",
  needsUpscale: boolean,
): { video: RolePick; upscale: RolePick | null } {
  return quality === "final" ? hdPlan(roles, needsUpscale) : { video: draftPlan(roles).video, upscale: null };
}

const KIND_FOR_ROLE: Record<ModelRole, UsageKind> = {
  planner: "plan",
  image: "image",
  imageEdit: "image",
  videoPreview: "video",
  videoFinal: "video",
  qaVision: "qa",
  describe: "describe",
  depth: "depth",
  segment: "segment",
  stemSplit: "stem",
  upscale: "upscale",
  videoEdit: "edit",
  sfx: "edit",
  speech: "edit",
  lipSync: "edit",
  music: "edit",
};

export function usageFromPaid(opts: {
  userId: string;
  jobId: string;
  role: ModelRole;
  pick: RolePick;
  result: PaidResult;
  units?: number;
  unit?: NewUsageEntry["unit"];
  estimateMicroUsd?: NewUsageEntry["estimateMicroUsd"];
}): NewUsageEntry {
  // Some providers give a model's own name as its version: that is one model, filed under one name.
  const model = opts.pick.version && opts.pick.version !== opts.pick.id ? `${opts.pick.id}:${opts.pick.version}` : opts.pick.id;
  return {
    userId: opts.userId,
    entryKey: `${opts.jobId}:${opts.role}:${opts.result.predictionId}`,
    jobId: opts.jobId,
    kind: KIND_FOR_ROLE[opts.role],
    model,
    units: opts.units ?? 1,
    unit: opts.unit ?? "request",
    costMicroUsd: opts.result.costMicroUsd,
    // A cost that did not come with the call settles later, from the provider's bill (`settleDue`), when there is one to read.
    costSource: opts.result.costSource === "reported" ? "reported" : opts.result.predictionId ? "settling" : "not_reported",
    estimateMicroUsd: opts.estimateMicroUsd ?? null,
    provider: opts.pick.provider,
    providerJobId: opts.result.predictionId,
  };
}

/** A missing key, in the running deployment's words: which key to add, or, where the service holds them, no provider name. */
export function missingProviderMessage(provider: ProviderKind): { message: string; hint: string } {
  return missingKeyLine(runningProviderNames(), provider);
}
