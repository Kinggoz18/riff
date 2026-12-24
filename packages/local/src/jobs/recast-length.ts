import { invalidInput, loadRoleModel, pickResolutions, recastLengthIssue, recastLengthLimits, recastPick, REPLICATE_CLIP_LIMITS, RECAST_TRIM_IN_EDITOR_HINT, type CatalogModel, type RecastLengthLimits, type RolePick } from "@riff/core";
import { clientForRole } from "../provider/for-role.js";
import type { SettingsStore } from "../settings/settings-store.js";
import type { SecretBox } from "../secrets/secrets.js";

type RecastModelAsk = { settings?: SettingsStore; secrets?: SecretBox; pick: Pick<RolePick, "provider" | "id"> };

/** A Recast model as its provider describes it now; null when it cannot be read (no key yet, the provider down). */
async function readRecastModel({ settings, secrets, pick }: RecastModelAsk): Promise<CatalogModel | null> {
  if (!settings || !secrets) return null;
  try {
    const roles = { ...settings.getModelRoles(), videoPreview: `${pick.provider}:${pick.id}` };
    const { client } = clientForRole({ roles, role: "videoPreview", getKey: (kind) => secrets.getText(kind) });
    return await loadRoleModel(client, { provider: pick.provider, id: pick.id, version: null });
  } catch { return null; }
}

/**
 * The source lengths Recast takes on a model: its live schema's (with what its page records), or, when the model cannot
 * be read, what its page records alone. Riff's fallback fills only what neither states.
 */
export async function recastSourceLimits(opts: { settings?: SettingsStore; secrets?: SecretBox; pick?: Pick<RolePick, "provider" | "id"> | null }): Promise<RecastLengthLimits> {
  const pick = opts.pick ?? recastPick({ setting: opts.settings?.getRecast().videoModel, quality: "draft" });
  const model = await readRecastModel({ ...opts, pick });
  if (model) return recastLengthLimits(model.caps.sourceClip, pick);
  const recorded = REPLICATE_CLIP_LIMITS[pick.id];
  return recastLengthLimits(recorded ? { min: recorded.min ?? null, max: recorded.max ?? null, totalMax: recorded.totalMax ?? null, shotMax: recorded.shotMax ?? null } : null, pick);
}

/**
 * The size a Recast take is asked for, as the take itself chooses it: its model's draft or HD size. Null when the model
 * cannot be read. A price asked at a size the model does not make has no listed rate.
 */
export async function recastResolution(opts: RecastModelAsk & { quality: "draft" | "final" }): Promise<string | null> {
  const model = await readRecastModel(opts);
  if (!model) return null;
  const sizes = pickResolutions(model.caps);
  return opts.quality === "final" ? sizes.finalResolution : sizes.draftResolution;
}

/**
 * Refuses a source clip whose known length the Recast model does not take, before anything is paid for. Only the length
 * already recorded on the clip is read: nothing is downloaded or analysed. The hint names the Editor, where it can be trimmed.
 */
export function assertRecastSourceLength(opts: { durationSec: number | null | undefined; limits: RecastLengthLimits }): void {
  const issue = recastLengthIssue(opts.durationSec ?? 0, opts.limits);
  if (issue) throw invalidInput(issue.message, issue.kind === "short" ? issue.hint : RECAST_TRIM_IN_EDITOR_HINT);
}
