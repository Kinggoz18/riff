import { MODEL_ROLES, ROLE_LABELS, parseRolePick, providerLabel } from "@riff/core";
import type { ModelRoles, RoleLists } from "./types";

export function modelReadiness(roles: ModelRoles, lists: RoleLists, connected: Record<string, boolean>) {
  return MODEL_ROLES.map((role) => {
    const pick = parseRolePick(roles[role]);
    const available = (lists[role] ?? []).filter((option) => connected[option.provider] === true);
    const selected = pick && connected[pick.provider] === true && available.some((option) => option.id === pick.id && option.provider === pick.provider);
    const faces = available.filter((option) => option.faceCapable).map((option) => option.name);
    return { role, label: ROLE_LABELS[role], ready: Boolean(selected), reason: selected ? null : pick && !connected[pick.provider] ? `Add a ${providerLabel(pick.provider)} key or choose a connected model.` : available.length ? "Choose a model for this role." : "No compatible model is listed for your connected provider. Add another provider key.", faces };
  });
}
