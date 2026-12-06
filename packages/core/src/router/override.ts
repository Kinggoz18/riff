import { encodeRolePick, isProviderKind, type ProviderKind } from "../provider/models.js";
import type { ModelRole } from "../provider/roles.js";

/** One job's own model choice. It wins over Settings for that job only. */
export type ModelOverride = { provider: ProviderKind; id: string; version?: string };


export function parseModelOverride(raw: unknown): ModelOverride | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  if (typeof row.provider !== "string" || !isProviderKind(row.provider)) return null;
  if (typeof row.id !== "string" || !row.id.trim() || row.id.length > 200) return null;
  const version = typeof row.version === "string" && row.version.trim() ? row.version.trim() : undefined;
  return { provider: row.provider as ProviderKind, id: row.id.trim(), ...(version ? { version } : {}) };
}

export function overrideRoleValue(override: ModelOverride): string {
  return encodeRolePick(override.provider, override.version ? `${override.id}:${override.version}` : override.id);
}

/** Settings with this job's pick in one role. Returns the roles untouched when there is no override. */
export function withModelOverride<R extends Record<ModelRole, string>>(roles: R, role: ModelRole, override: ModelOverride | null): R {
  return override ? { ...roles, [role]: overrideRoleValue(override) } : roles;
}

/** The override to freeze: null when it names the model Settings already uses for that role. */
export function effectiveOverride(roles: Record<ModelRole, string>, role: ModelRole, override: ModelOverride | null): ModelOverride | null {
  if (!override) return null;
  return roles[role] === overrideRoleValue(override) ? null : override;
}
