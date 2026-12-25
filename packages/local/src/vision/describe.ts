import {
  buildVisionInput,
  FRAME_SAMPLE_MAX,
  imageReferenceCap,
  visionTakesVideo,
  type CatalogModel,
  ensureFaceCapable,
  rosterModels,
  loadRoleModel,
  predictionText,
  readPaidCheckpoint,
  runPaid,
  visionSlotLabel,
  visualRoute,
  withVisionLabels,
  type ImageSlot,
  type Clock,
  type JobQueue,
  type ModelRole,
  type PaidCheckpoint,
  type PaidResult,
  type Storage,
  type UsageMeter,
} from "@riff/core";
import { listedCallCost, paidWithEstimate, recordCharge } from "../usage/record.js";
import { clientForRole as defaultClientForRole } from "../provider/for-role.js";
import type { SecretBox } from "../secrets/secrets.js";
import type { SettingsStore } from "../settings/settings-store.js";
import type { Ledger } from "../ledger/reservations.js";
import type { AgentLog } from "../ledger/agent-log.js";
import { assetLink } from "../worker/handlers/input-urls.js";
import { putObjectFile } from "../ffmpeg/files.js";
import { basename } from "node:path";

export type DescribeVisionOpts = {
  jobId: string;
  ownerId: string;
  projectId: string | null;
  role: Extract<ModelRole, "qaVision" | "describe">;
  prompt: string;
  framePaths: string[];
  /** Whole clips, sent on the model's video field. Only when `visionModelInfo` says the model takes one. */
  videoPaths?: string[];
  frameLabels?: string[];
  referenceUrls?: string[];
  referenceSlots?: ImageSlot[];
  /** How long this call may take to start, from when it is made. */
  timeoutMs: number;
  /** When the job began: what its progress bar counts from. */
  startedAt: number;
  queue: JobQueue;
  settings: SettingsStore;
  secrets: SecretBox;
  storage: Storage;
  usage: UsageMeter;
  ledger: Ledger;
  log: AgentLog;
  clock: Clock;
  heartbeat: (update?: {
    progress?: { fraction: number; label: string; etaSec: number | null };
    checkpoint?: unknown;
  }) => Promise<{ cancelRequested: boolean } | void>;
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  usageKind?: "tag";
  checkpointKey?: string;
  keepAllImages?: boolean;
  progressLabel?: string;
  clientFor?: typeof defaultClientForRole;
};

/** How many pictures one request may carry: the model's listed limit, or null when it lists none. */
export function visionPictureRoom(model: CatalogModel): number | null {
  if (typeof model.caps.referenceImageMax === "number" && Number.isFinite(model.caps.referenceImageMax)) return Math.max(0, Math.floor(model.caps.referenceImageMax));
  // One picture field and no list: one picture.
  return model.caps.imageIn && !model.caps.imagesIn ? imageReferenceCap(null, true, false) : null;
}

/** What the role's vision model takes, read before the frames are made. */
export async function visionModelInfo(opts: Pick<DescribeVisionOpts, "role" | "settings" | "secrets" | "clientFor">): Promise<{ id: string; takesVideo: boolean; pictureRoom: number | null }> {
  const resolveClient = opts.clientFor ?? defaultClientForRole;
  const { client, pick } = resolveClient({ roles: opts.settings.getModelRoles(), role: opts.role, getKey: (kind) => opts.secrets.getText(kind) });
  const model = await loadRoleModel(client, pick);
  return { id: pick.id, takesVideo: visionTakesVideo(model.schema), pictureRoom: visionPictureRoom(model) };
}

/** One vision call: paid-call + role + stills. QA, auto-tags, and Recast describe share this. */
export async function describeVision(
  opts: DescribeVisionOpts,
  signal?: AbortSignal,
): Promise<{ text: string; paid: PaidResult }> {
  const resolveClient = opts.clientFor ?? defaultClientForRole;
  const resolved = resolveClient({
    roles: opts.settings.getModelRoles(),
    role: opts.role,
    getKey: (kind) => opts.secrets.getText(kind),
  });
  const client = resolved.client;
  let pick = resolved.pick;
  let model = await loadRoleModel(client, pick);
  // Each link lasts as long as the provider that reads it needs, which can be another than the job was stamped with.
  const frameUrls: string[] = [];
  for (const [index, frame] of opts.framePaths.entries()) {
    // Different source/output directories use identical frame names. Keep their bytes distinct.
    const scope = opts.checkpointKey ? `${encodeURIComponent(opts.checkpointKey)}/` : "";
    const key = `tmp/${opts.jobId.toLowerCase()}/vision/${scope}${index}-${basename(frame)}`;
    await putObjectFile(opts.storage, key, frame, "image/png");
    frameUrls.push(await assetLink({ storage: opts.storage, provider: pick.provider, storageKey: key, assetId: `${opts.checkpointKey ?? "vision"}-${index}-${basename(frame, ".png")}` }));
  }
  const refs: ImageSlot[] =
    opts.referenceSlots ??
    (opts.referenceUrls ?? []).map((url) => ({ url, role: "identity" as const, strength: 1 }));
  const stills = [
    ...frameUrls.map((url, i) => ({
      url,
      label: opts.frameLabels?.[i] ?? `Frame ${i + 1}`,
      role: "identity" as const,
      strength: 1,
    })),
    ...refs.map((row) => ({ url: row.url, label: visionSlotLabel(row), role: row.role, strength: row.strength })),
  ];
  // The model's own picture limit; Riff's sample size only for a model that lists none.
  if (!opts.keepAllImages) stills.splice(visionPictureRoom(model) ?? FRAME_SAMPLE_MAX);
  const images = stills.map((row) => row.url);
  const videos: string[] = [];
  for (const [index, clip] of (opts.videoPaths ?? []).entries()) {
    const key = `tmp/${opts.jobId.toLowerCase()}/vision/clip-${index}-${basename(clip)}`;
    await putObjectFile(opts.storage, key, clip, "video/mp4");
    videos.push(await assetLink({ storage: opts.storage, provider: pick.provider, storageKey: key, assetId: `${opts.checkpointKey ?? "vision"}-clip-${index}` }));
  }
  const labelled = withVisionLabels(
    opts.prompt,
    stills.map((row) => ({ url: row.url, label: row.label })),
  );
  const prompt = videos.length ? `${labelled}\n\nVideos:\n${videos.map((_, i) => `${i + 1}. The take, whole`).join("\n")}` : labelled;
  const need = {
    identity: stills.map((row) => ({ url: row.url, role: row.role, strength: row.strength })),
    requested: stills.length > 0,
  };
  const routed = await ensureFaceCapable({ role: opts.role, client, pick, model, need, offered: rosterModels(opts.settings.getModelRoster(), opts.role) });
  pick = routed.pick;
  model = routed.model;
  const input = buildVisionInput(model.schema, { prompt, images, videos, modelId: model.versionId });
  const version = model.versionId ?? pick.version ?? pick.id;
  const paid = await runPaid(
    { jobId: opts.jobId, projectId: opts.projectId, role: opts.role, inputs: input },
    {
      timeoutMs: opts.timeoutMs,
      // The limit is the call's own. A check comes after the picture or clip it looks at, so counted from the job's start it
      // had already run out, before the call was sent, whenever that took longer than the check may.
      startedAt: opts.clock.now(),
      now: () => opts.clock.now(),
      sleep: opts.sleep,
      submit: (requestId) =>
        client.submit({
          version,
          model: pick.id,
          input: input as Record<string, unknown>,
          idempotencyKey: requestId,
          route: visualRoute(need),
        }, signal),
      get: async (id, jobUrls, getSignal) => {
        const elapsed = Math.max(0, opts.clock.now() - opts.startedAt);
        const fraction = Math.min(0.9, elapsed / 60_000);
        const etaSec = fraction >= 0.9 ? null : Math.max(0, Math.round((60_000 - elapsed) / 1000));
        const beat = await opts.heartbeat({ progress: { fraction, label: opts.progressLabel ?? "Scoring", etaSec } });
        if (beat?.cancelRequested) throw new Error("cancelled");
        return client.getPrediction(id, getSignal ?? signal, jobUrls);
      },
      cancel: (id, jobUrls, cancelSignal) => client.cancelPrediction(id, cancelSignal ?? AbortSignal.timeout(15_000), jobUrls),
      streamOutputs: async () => [],
      reserve: async () => {
        const row = await opts.ledger.reserve({
          jobId: opts.jobId,
          projectId: opts.projectId,
          caps: opts.settings.getBudget(),
          provider: pick.provider,
          upToMicroUsd: listedCallCost({ pick, modelRates: model.rates }),
        });
        return { id: row.id };
      },
      settle: async (callId, cost, predictionId) => {
        await opts.ledger.settle(callId, cost, predictionId);
      },
      release: async (callId) => {
        await opts.ledger.release(callId);
      },
      checkpoint: async () => {
        const current = await opts.queue.get(opts.jobId);
        const checkpoint = current?.checkpoint as Record<string, unknown> | null;
        return readPaidCheckpoint(opts.checkpointKey ? checkpoint?.[opts.checkpointKey] : checkpoint);
      },
      saveCheckpoint: async (cp: PaidCheckpoint) => {
        const fields = { predictionId: cp.predictionId, callId: cp.callId, urls: cp.urls ?? null, requestId: cp.requestId ?? null, charged: cp.charged === true };
        if (opts.checkpointKey) {
          const current = await opts.queue.get(opts.jobId);
          await opts.heartbeat({ checkpoint: { ...(current?.checkpoint as Record<string, unknown> ?? {}), [opts.checkpointKey]: fields } });
        } else await opts.heartbeat({ checkpoint: fields });
      },
      log: async (entry) => {
        opts.log.append({
          jobId: opts.jobId,
          projectId: opts.projectId,
          actor: entry.actor === "qa" || entry.actor === "runner" ? "qa" : entry.actor === "user" ? "user" : "runner",
          action: entry.action,
          stage: entry.stage ?? null,
          detail: entry.detail ?? {},
        });
      },
    },
    signal,
  );
  await recordCharge(
    opts.usage,
    { ...paidWithEstimate({ userId: opts.ownerId, jobId: opts.jobId, role: opts.role, pick, result: paid, modelRates: model.rates }), ...(opts.usageKind ? { kind: opts.usageKind } : {}) },
  );
  const pred = await client.getPrediction(paid.predictionId, signal);
  return { text: predictionText(pred.output), paid };
}
