import { deployment } from "@/brand";
import {
  encodeRolePick,
  MODEL_ROLES,
  modelLabel,
  ROLE_LABELS,
  type BudgetCaps,
  type ModelRole,
  type ProviderKind,
  type RoleOption,
} from "@riff/core";

export type { ModelRole, ProviderKind, RoleOption };

export type RoleKey = ModelRole;

export type RoleLists = Record<ModelRole, RoleOption[]>;

export type ModelRoles = Record<ModelRole, string>;

export type StorageSettings =
  | { kind: "local"; localDir: string }
  | { kind: "s3"; bucket: string; region: string; endpoint: string; pathStyle: boolean };

export type DeadPin = { role: ModelRole; id: string; provider: ProviderKind };

export type MissingKey = { role: ModelRole; provider: ProviderKind };

export type SettingsSnapshot = {
  onboarded: boolean;
  retentionDays: number;
  autoTagNewItems: boolean;
  routingMode?: "settings" | "auto";
  mcpSpend?: boolean;
  storage: StorageSettings;
  modelRoles: ModelRoles;
  budget: BudgetCaps;
  secrets: { replicate: { last4: string | null }; fal: { last4: string | null }; s3: { last4: string | null } } & Record<string, { last4: string | null } | undefined>;
  providers: Array<{ id: string; label: string; builtIn: boolean; key: { label: string; hint?: string; url?: string } }>;
  disk: { bytesUsed: number; bytesFree: number | null };
  extraVideoProvider: boolean;
  suggestedStep: "key" | "storage" | "models";
  migrate: { id: string; status: string; label: string | null } | null;
  qa: { mode?: "careful" | "fast" | "own"; floor: number; maxReshoots: number; autoReshoot: boolean; gateMotion?: boolean; checkEveryDraft?: boolean; draftTakes?: number; trimDeadTime?: boolean; planInPasses?: boolean; planReview?: boolean; pictureCheck?: boolean; measureFixes?: boolean };
  /** The person's own Models level and Quality where the service owns the settings (`person-choices.ts`); null or missing in the free app. */
  choices?: { tier: "low" | "medium" | "high"; qa: "careful" | "fast"; carefulOffered: boolean } | null;
  recast: { motionGuide: "fast" | "advanced" | "advanced-face"; autoRetry: boolean; videoModel?: import("@riff/core").RecastModelKey };
};

export const ROLE_FIELDS: Array<{ key: ModelRole; label: string }> = MODEL_ROLES.map((key) => ({ key, label: ROLE_LABELS[key] }));

function emptyRoles(): ModelRoles {
  const out = {} as ModelRoles;
  for (const role of MODEL_ROLES) out[role] = "";
  return out;
}

function emptyLists(): RoleLists {
  const out = {} as RoleLists;
  for (const role of MODEL_ROLES) out[role] = [];
  return out;
}

export const EMPTY_ROLES: ModelRoles = emptyRoles();

export const EMPTY_LISTS: RoleLists = emptyLists();

export type Step = "key" | "storage" | "models";

export function parseStep(raw: string | null): Step | null {
  if (raw === "key" || raw === "storage" || raw === "models") return raw;
  return null;
}

export function maskKey(last4: string | null): string {
  if (!last4) return "";
  return `${"•".repeat(10)}${last4}`;
}

export function optionValue(row: RoleOption): string {
  return encodeRolePick(row.provider, row.id);
}

export function optionLabel(row: RoleOption): string {
  return modelLabel(deployment, row, row.name);
}

export function defaultPathStyle(endpoint: string): boolean {
  try {
    return !new URL(endpoint).hostname.endsWith("amazonaws.com");
  } catch {
    return true;
  }
}

export function rolesReady(roles: ModelRoles): boolean {
  return MODEL_ROLES.every((key) => Boolean(roles[key]));
}
