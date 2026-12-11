import { invalidInput, loadRoleModel, recastLengthIssue, recastLengthLimits, recastPick, REPLICATE_CLIP_LIMITS, RECAST_TRIM_IN_EDITOR_HINT, type RecastLengthLimits, type RolePick } from "@riff/core";
import { clientForRole } from "../provider/for-role.js";
import type { SettingsStore } from "../settings/settings-store.js";
import type { SecretBox } from "../secrets/secrets.js";

/**
 * The source lengths Recast takes on a model: its live schema's (with what its page records), or, when the model cannot
 * be read (no key yet, the provider down), what its page records alone. Riff's fallback fills only what neither states.
 */
export async function recastSourceLimits(opts: { settings?: SettingsStore; secrets?: SecretBox; pick?: Pick<RolePick, "provider" | "id"> | null }): Promise<RecastLengthLimits> {
  const pick = opts.pick ?? recastPick({ setting: opts.settings?.getRecast().videoModel, quality: "draft" });
  if (opts.settings && opts.secrets) {
    try {
      const roles = { ...opts.settings.getModelRoles(), videoPreview: `${pick.provider}:${pick.id}` };
      const { client } = clientForRole({ roles, role: "videoPreview", getKey: (kind) => opts.secrets!.getText(kind) });
      const model = await loadRoleModel(client, { provider: pick.provider, id: pick.id, version: null });
      return recastLengthLimits(model.caps.sourceClip, pick);
    } catch { /* The page's record, below. */ }
  }
  const recorded = REPLICATE_CLIP_LIMITS[pick.id];
  return recastLengthLimits(recorded ? { min: recorded.min ?? null, max: recorded.max ?? null, totalMax: recorded.totalMax ?? null, shotMax: recorded.shotMax ?? null } : null, pick);
}

/**
 * Refuses a source clip whose known length the Recast model does not take, before anything is paid for. Only the length
 * already recorded on the clip is read: nothing is downloaded or analysed. The hint names the Editor, where it can be trimmed.
 */
export function assertRecastSourceLength(opts: { durationSec: number | null | undefined; limits: RecastLengthLimits }): void {
  const issue = recastLengthIssue(opts.durationSec ?? 0, opts.limits);
  if (issue) throw invalidInput(issue.message, issue.kind === "short" ? issue.hint : RECAST_TRIM_IN_EDITOR_HINT);
}
