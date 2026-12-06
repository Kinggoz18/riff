import type { BudgetCaps, JobQueue, Storage } from "@riff/core";
import { DEFAULT_BUDGET, isProviderKind, PROVIDER_KINDS, providerDescriptors, isRecastModelKey } from "@riff/core";
import { billingSecretName, type SecretBox } from "../secrets/secrets.js";
import {
  assertRetentionDays,
  DEFAULT_ROLES,
  parseBudget,
  type ModelRoles,
  type QaSettings,
  type QaMode,
  qaForMode,
  qaModeOf,
  type RecastSettings,
  type RoutingMode,
  type SettingsStore,
  type StorageSettings,
} from "./settings-store.js";

export type SettingsSnapshot = {
  onboarded: boolean;
  retentionDays: number;
  autoTagNewItems: boolean;
  routingMode: RoutingMode;
  mcpSpend: boolean;
  storage: StorageSettings;
  modelRoles: ModelRoles;
  budget: BudgetCaps;
  secrets: { replicate: { last4: string | null }; fal: { last4: string | null }; s3: { last4: string | null } } & Record<string, { last4: string | null }>;
  /** Keys that may read a provider's bill, by provider id; with one, that provider's costs settle at what it charged. */
  billingKeys: Record<string, { last4: string | null }>;
  /** Every provider the app can use: Replicate and Fal, then any a provider extension added. */
  providers: Array<{ id: string; label: string; builtIn: boolean; key: { label: string; hint?: string; url?: string } }>;
  disk: { bytesUsed: number; bytesFree: number | null };
  extraVideoProvider: boolean;
  suggestedStep: "key" | "storage" | "models";
  migrate: { id: string; status: string; label: string | null } | null;
  qa: QaSettings & { mode: QaMode | "own" };
  recast: RecastSettings;
};

export type SettingsPatch = {
  onboarded?: boolean;
  retentionDays?: number;
  autoTagNewItems?: boolean;
  routingMode?: RoutingMode;
  mcpSpend?: boolean;
  storage?: StorageSettings;
  modelRoles?: Partial<ModelRoles>;
  budget?: Partial<BudgetCaps>;
  qa?: Partial<QaSettings> & { mode?: QaMode };
  recast?: Partial<RecastSettings>;
  replicateKey?: string;
  falKey?: string;
  /** Keys for any provider, by provider id. An empty text removes the key. */
  providerKeys?: Record<string, string>;
  /** Keys that may read a provider's bill, by provider id (Fal: an admin key on the BILLING preset). An empty text removes the key. */
  billingKeys?: Record<string, string>;
  s3?: { accessKeyId: string; secretAccessKey: string };
};

function suggestedStep(snap: Pick<SettingsSnapshot, "secrets" | "storage" | "modelRoles">): "key" | "storage" | "models" {
  if (!snap.secrets.replicate.last4) return "key";
  if (snap.storage.kind === "s3" && !snap.secrets.s3.last4) return "storage";
  return "models";
}

const EMPTY_DISK = { bytesUsed: 0, bytesFree: null as number | null };

export async function buildSnapshot(opts: {
  settings: SettingsStore;
  secrets: SecretBox;
  storage: Storage;
  queue: JobQueue;
  extraVideoProvider: boolean;
  includeDisk?: boolean;
}): Promise<SettingsSnapshot> {
  const disk = opts.includeDisk ? await opts.storage.usage() : EMPTY_DISK;
  const jobs = await opts.queue.list({ ownerId: "local", kind: ["storage-migrate"] }, { limit: 1 });
  const job = jobs.items[0];
  const base = {
    onboarded: opts.settings.getOnboarded(),
    retentionDays: opts.settings.getRetentionDays(),
    autoTagNewItems: opts.settings.getAutoTagNewItems(),
    routingMode: opts.settings.getRoutingMode(),
    mcpSpend: opts.settings.getMcpSpend(),
    storage: opts.settings.getStorage(),
    modelRoles: opts.settings.getModelRoles(),
    budget: opts.settings.getBudget(),
    secrets: {
      ...Object.fromEntries(PROVIDER_KINDS.map((id) => [id, { last4: opts.secrets.last4(id) }])),
      replicate: { last4: opts.secrets.last4("replicate") },
      fal: { last4: opts.secrets.last4("fal") },
      s3: { last4: opts.secrets.last4("s3") },
    },
    billingKeys: Object.fromEntries(PROVIDER_KINDS.map((id) => [id, { last4: opts.secrets.last4(billingSecretName(id)) }])),
    providers: providerDescriptors().map((row) => ({ id: row.id, label: row.label, builtIn: row.builtIn, key: row.key })),
    disk,
    extraVideoProvider: opts.extraVideoProvider,
    migrate: job
      ? { id: job.id, status: job.status, label: job.progress?.label ?? null }
      : null,
    qa: { ...opts.settings.getQa(), mode: qaModeOf(opts.settings.getQa(), opts.settings.getRecast(), opts.settings.deployment) },
    recast: opts.settings.getRecast(),
  };
  return { ...base, suggestedStep: suggestedStep(base) };
}

export function applySettingsPatch(settings: SettingsStore, secrets: SecretBox, patch: SettingsPatch): void {
  if (patch.retentionDays !== undefined) {
    assertRetentionDays(patch.retentionDays);
    settings.set("retentionDays", patch.retentionDays);
  }
  if (typeof patch.autoTagNewItems === "boolean") settings.set("autoTagNewItems", patch.autoTagNewItems);
  if (typeof patch.mcpSpend === "boolean") settings.set("mcpSpend", patch.mcpSpend);
  if (patch.routingMode === "auto" || patch.routingMode === "settings") settings.set("routingMode", patch.routingMode);
  if (patch.onboarded !== undefined) settings.set("onboarded", patch.onboarded);
  if (patch.storage) {
    if (patch.storage.kind === "local") {
      settings.set("storage", { kind: "local", localDir: patch.storage.localDir || "files" });
    } else {
      settings.set("storage", {
        kind: "s3",
        bucket: patch.storage.bucket,
        region: patch.storage.region,
        endpoint: patch.storage.endpoint,
        pathStyle: patch.storage.pathStyle,
      });
    }
  }
  if (patch.modelRoles) {
    settings.set("modelRoles", { ...DEFAULT_ROLES, ...settings.getModelRoles(), ...patch.modelRoles });
  }
  if (patch.budget) {
    settings.set("budget", parseBudget({ ...DEFAULT_BUDGET, ...settings.getBudget(), ...patch.budget }));
  }
  // One choice sets every check (Settings, Quality): the switches it stands for are what is saved.
  if (patch.qa?.mode === "careful" || patch.qa?.mode === "fast") {
    const { autoRetry, ...checks } = qaForMode(patch.qa.mode);
    patch = { ...patch, qa: { ...patch.qa, ...checks }, recast: { ...patch.recast, autoRetry } };
  }
  if (patch.qa) {
    const current = settings.getQa();
    settings.set("qa", {
      floor: typeof patch.qa.floor === "number" ? patch.qa.floor : current.floor,
      maxReshoots: typeof patch.qa.maxReshoots === "number" ? patch.qa.maxReshoots : current.maxReshoots,
      autoReshoot: typeof patch.qa.autoReshoot === "boolean" ? patch.qa.autoReshoot : current.autoReshoot,
      gateMotion: typeof patch.qa.gateMotion === "boolean" ? patch.qa.gateMotion : current.gateMotion,
      checkEveryDraft: typeof patch.qa.checkEveryDraft === "boolean" ? patch.qa.checkEveryDraft : current.checkEveryDraft,
      draftTakes: typeof patch.qa.draftTakes === "number" ? patch.qa.draftTakes : current.draftTakes,
      trimDeadTime: typeof patch.qa.trimDeadTime === "boolean" ? patch.qa.trimDeadTime : current.trimDeadTime,
      planInPasses: typeof patch.qa.planInPasses === "boolean" ? patch.qa.planInPasses : current.planInPasses,
      planReview: typeof patch.qa.planReview === "boolean" ? patch.qa.planReview : current.planReview,
      pictureCheck: typeof patch.qa.pictureCheck === "boolean" ? patch.qa.pictureCheck : current.pictureCheck,
      measureFixes: typeof patch.qa.measureFixes === "boolean" ? patch.qa.measureFixes : current.measureFixes,
    });
  }
  if (patch.recast) {
    const current = settings.getRecast();
    const guide = patch.recast.motionGuide;
    settings.set("recast", {
      motionGuide: guide === "advanced" || guide === "advanced-face" || guide === "fast" ? guide : current.motionGuide,
      autoRetry: typeof patch.recast.autoRetry === "boolean" ? patch.recast.autoRetry : current.autoRetry,
      videoModel: isRecastModelKey(patch.recast.videoModel) ? patch.recast.videoModel : current.videoModel,
    });
  }
  if (typeof patch.replicateKey === "string") {
    if (patch.replicateKey.trim()) secrets.set("replicate", Buffer.from(patch.replicateKey.trim(), "utf8"));
    else secrets.delete("replicate");
  }
  if (typeof patch.falKey === "string") {
    if (patch.falKey.trim()) secrets.set("fal", Buffer.from(patch.falKey.trim(), "utf8"));
    else secrets.delete("fal");
  }
  if (patch.providerKeys) {
    for (const [id, value] of Object.entries(patch.providerKeys)) {
      if (!isProviderKind(id) || typeof value !== "string") continue;
      if (value.trim()) secrets.set(id, Buffer.from(value.trim(), "utf8"));
      else secrets.delete(id);
    }
  }
  if (patch.billingKeys) {
    for (const [id, value] of Object.entries(patch.billingKeys)) {
      if (!isProviderKind(id) || typeof value !== "string") continue;
      if (value.trim()) secrets.set(billingSecretName(id), Buffer.from(value.trim(), "utf8"));
      else secrets.delete(billingSecretName(id));
    }
  }
  if (patch.s3) {
    secrets.set("s3", Buffer.from(JSON.stringify({ accessKeyId: patch.s3.accessKeyId, secretAccessKey: patch.s3.secretAccessKey }), "utf8"));
  }
}
