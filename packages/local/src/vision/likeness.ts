import { parseLikeness, QA_LIKENESS_SYSTEM, QA_PAID_TIMEOUT_MS, type Avatar, type ClaimedJob, type Clock, type JobQueue, type Repository, type Storage, type UsageMeter } from "@riff/core";
import type { clientForRole as defaultClientForRole } from "../provider/for-role.js";
import type { SecretBox } from "../secrets/secrets.js";
import type { SettingsStore } from "../settings/settings-store.js";
import type { Ledger } from "../ledger/reservations.js";
import type { AgentLog } from "../ledger/agent-log.js";
import { assetLink } from "../worker/handlers/input-urls.js";
import { describeVision } from "./describe.js";

/** Packs where a photo comparison means something. Cartoon packs change the face on purpose. */
const PHOTO_PACKS = new Set(["realistic", "realistic-3d"]);

export function likenessApplies(avatar: Pick<Avatar, "sourceAssetId" | "stylePackId">): boolean {
  if (!avatar.sourceAssetId) return false;
  return !avatar.stylePackId || PHOTO_PACKS.has(avatar.stylePackId);
}

/** One cheap vision call: the baked sheet against the source photo. Null when the reply cannot be read. */
export async function scoreAvatarLikeness(opts: {
  job: ClaimedJob;
  sheetPath: string;
  avatar: Avatar;
  projectId: string | null;
  deps: {
    queue: JobQueue;
    settings: SettingsStore;
    secrets: SecretBox;
    storage: Storage;
    repository: Repository;
    usage: UsageMeter;
    ledger: Ledger;
    log: AgentLog;
    clock: Clock;
    clientFor?: typeof defaultClientForRole;
  };
  heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) => Promise<unknown>;
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  startedAt: number;
  signal: AbortSignal;
}): Promise<number | null> {
  const source = opts.avatar.sourceAssetId ? await opts.deps.repository.getAsset(opts.avatar.sourceAssetId) : null;
  if (!source) return null;
  const referenceUrl = await assetLink({ storage: opts.deps.storage, storageKey: source.storageKey, assetId: source.id });
  const { text } = await describeVision(
    {
      jobId: opts.job.id,
      ownerId: opts.job.ownerId,
      projectId: opts.projectId,
      role: "qaVision",
      prompt: QA_LIKENESS_SYSTEM,
      framePaths: [opts.sheetPath],
      frameLabels: ["Character sheet"],
      referenceUrls: [referenceUrl],
      timeoutMs: Math.min(opts.job.timeoutMs, QA_PAID_TIMEOUT_MS),
      startedAt: opts.startedAt,
      queue: opts.deps.queue,
      settings: opts.deps.settings,
      secrets: opts.deps.secrets,
      storage: opts.deps.storage,
      usage: opts.deps.usage,
      ledger: opts.deps.ledger,
      log: opts.deps.log,
      clock: opts.deps.clock,
      heartbeat: opts.heartbeat as never,
      sleep: opts.sleep,
      checkpointKey: "likeness",
      progressLabel: "Checking likeness",
      clientFor: opts.deps.clientFor,
    },
    opts.signal,
  );
  return parseLikeness(text);
}
