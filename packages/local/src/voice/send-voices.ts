import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  applyVoices, elementSources, madeVoiceId, readPaidCheckpoint, runPaid, voiceMakerOf, voiceTakeOf,
  type Clock, type ImageSlot, type Json, type JobQueue, type ModelRole, type OpenApiSchema, type PaidCheckpoint, type ProviderClient, type ReadyVoice,
  type Repository, type RolePick, type SpeakerVoice, type Storage, type UsageMeter,
} from "@riff/core";
import { putObjectFile, writeObjectFile } from "../ffmpeg/files.js";
import { cutVoiceSample } from "../ffmpeg/voice-sample.js";
import { speakerVoices } from "../jobs/cast-voice.js";
import type { AgentLog } from "../ledger/agent-log.js";
import type { Ledger } from "../ledger/reservations.js";
import type { SettingsStore } from "../settings/settings-store.js";
import { listedCallCost, paidWithEstimate, recordCharge } from "../usage/record.js";
import { assetLink } from "../worker/handlers/input-urls.js";
import type { VoiceStore } from "./voice-store.js";

export type SendVoicesOpts = {
  ownerId: string; jobId: string; projectId: string | null; shotId: string | null; role: ModelRole;
  /** The request as built; the voices are put on it. */
  input: { [key: string]: Json };
  schema: OpenApiSchema | null | undefined;
  /** The pictures the request carries, so a bound voice finds its speaker's element. */
  slots: ImageSlot[];
  client: ProviderClient; pick: RolePick;
  repository: Repository; storage: Storage; voices: VoiceStore; queue: JobQueue; ledger: Ledger; settings: SettingsStore; usage: UsageMeter; log: AgentLog; clock: Clock;
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  heartbeat: (update?: { checkpoint?: unknown }) => Promise<unknown>;
  startedAt: number; timeoutMs: number; signal: AbortSignal;
};

export type VoiceSent = { who: string; key: string; how: "sample" | "bound" | "words"; note?: string };

/**
 * Every talking take of a person sends their saved voice, by what the model's schema takes: the sample to a
 * model that takes reference sounds, a voice bound to their element where the model binds one (made once from the
 * sample by the endpoint the schema names, then remembered), else the fixed words already on the line. Returns how each
 * speaker's voice went; nothing is sent for a take with no cast speaker.
 */
export async function sendSavedVoices(opts: SendVoicesOpts): Promise<VoiceSent[]> {
  if (!opts.projectId || !opts.shotId) return [];
  const [project, shot] = await Promise.all([opts.repository.getProject(opts.projectId), opts.repository.getShot(opts.shotId)]);
  if (!project || !shot || project.ownerId !== opts.ownerId) return [];
  const speakers = await speakerVoices({ ownerId: opts.ownerId, project, shot, voices: opts.voices });
  if (!speakers.length) return [];
  const take = voiceTakeOf(opts.schema);
  const notes = new Map<string, string>();
  const ready: ReadyVoice[] = [];
  for (const [index, voice] of speakers.entries()) {
    if (take.kind === "words" || !voice.assetId) { ready.push(voice); continue; }
    try {
      if (take.kind === "sample") ready.push({ ...voice, ...(await sampleLink(opts, voice, take.maxTotalMs, index)) });
      else ready.push({ ...voice, ...(await boundVoice(opts, voice, take.maker, index, notes)) });
    } catch (error) {
      if (opts.signal.aborted) throw error;
      // A voice that cannot be sent this time leaves the line with its words; the take is still made.
      notes.set(voice.key, error instanceof Error ? error.message : "The saved voice could not be sent.");
      ready.push(voice);
    }
  }
  const sent = applyVoices(opts.input, take, ready, elementSources(opts.slots)).map((row) => ({ ...row, ...(notes.has(row.key) ? { note: notes.get(row.key)! } : {}) }));
  opts.log.append({ jobId: opts.jobId, projectId: opts.projectId, actor: "runner", action: "voice", detail: { route: take.kind, sent: sent.map((row) => ({ who: row.who, how: row.how, ...(row.note ? { note: row.note } : {}) })) } });
  return sent;
}

/** A link to a speaker's sample, cut to the model's own limit when the sample is longer. */
async function sampleLink(opts: SendVoicesOpts, voice: SpeakerVoice, maxMs: number | null, index: number): Promise<{ url: string; durationMs: number } | Record<string, never>> {
  const asset = voice.assetId ? await opts.repository.getAsset(voice.assetId) : null;
  if (!asset || asset.ownerId !== opts.ownerId) return {};
  if (maxMs === null || voice.durationMs <= maxMs) return { url: await assetLink({ storage: opts.storage, storageKey: asset.storageKey, assetId: asset.id }), durationMs: voice.durationMs };
  const dir = await mkdtemp(join(tmpdir(), "riff-voice-send-"));
  try {
    const whole = join(dir, "whole.wav"), cut = join(dir, "cut.wav");
    await writeObjectFile(opts.storage, asset.storageKey, whole);
    const made = await cutVoiceSample({ inputPath: whole, outPath: cut, maxMs, signal: opts.signal });
    if (!made) return {};
    const key = `tmp/${opts.jobId.toLowerCase()}/voice/${index}-${asset.id.toLowerCase()}.wav`;
    await putObjectFile(opts.storage, key, cut, "audio/wav");
    return { url: await assetLink({ storage: opts.storage, storageKey: key, assetId: `${asset.id}-${maxMs}` }), durationMs: made.durationMs };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** The voice id for a speaker on a model that binds one: remembered, else made once from the sample by the named endpoint. */
async function boundVoice(opts: SendVoicesOpts, voice: SpeakerVoice, maker: string | null, index: number, notes: Map<string, string>): Promise<{ voiceId: string } | Record<string, never>> {
  if (!maker) { notes.set(voice.key, "This model binds a voice but names no way to make one."); return {}; }
  const saved = await opts.voices.get(opts.ownerId, voice.key);
  const known = saved?.made?.[maker];
  if (known) return { voiceId: known };
  const model = await opts.client.getModel(maker);
  const asks = voiceMakerOf(model.schema);
  if (!asks) { notes.set(voice.key, "The voice endpoint's inputs could not be read."); return {}; }
  if (asks.minMs !== null && voice.durationMs < asks.minMs) {
    notes.set(voice.key, `${voice.who}'s saved voice is ${(voice.durationMs / 1000).toFixed(1)} s; this model needs ${(asks.minMs / 1000).toFixed(0)} s to bind a voice. Approve another line of theirs.`);
    return {};
  }
  const link = await sampleLink(opts, voice, asks.maxMs, index);
  if (!("url" in link)) return {};
  const input = { [asks.field]: link.url } as { [key: string]: Json };
  const checkpointKey = `voice-${index}`;
  const paid = await runPaid(
    { jobId: opts.jobId, projectId: opts.projectId, role: opts.role, inputs: input },
    {
      timeoutMs: opts.timeoutMs, startedAt: opts.startedAt, now: () => opts.clock.now(), sleep: opts.sleep,
      submit: (requestId) => opts.client.submit({ version: model.versionId ?? maker, model: maker, input, idempotencyKey: requestId }, opts.signal),
      get: (id, urls, signal) => opts.client.getPrediction(id, signal ?? opts.signal, urls),
      cancel: (id, urls, signal) => opts.client.cancelPrediction(id, signal ?? AbortSignal.timeout(15_000), urls),
      streamOutputs: async () => [],
      reserve: async () => ({ id: (await opts.ledger.reserve({ jobId: opts.jobId, projectId: opts.projectId, caps: opts.settings.getBudget(), provider: opts.pick.provider, upToMicroUsd: listedCallCost({ pick: { id: maker }, modelRates: model.rates }) })).id }),
      settle: async (callId, cost, predictionId) => { await opts.ledger.settle(callId, cost, predictionId); },
      release: async (callId) => { await opts.ledger.release(callId); },
      checkpoint: async () => readPaidCheckpoint(((await opts.queue.get(opts.jobId))?.checkpoint as Record<string, unknown> | null)?.[checkpointKey]),
      saveCheckpoint: async (cp: PaidCheckpoint) => {
        const current = (await opts.queue.get(opts.jobId))?.checkpoint as Record<string, unknown> | null;
        await opts.heartbeat({ checkpoint: { ...(current ?? {}), [checkpointKey]: { predictionId: cp.predictionId, callId: cp.callId, urls: cp.urls ?? null, requestId: cp.requestId ?? null, charged: cp.charged === true } } });
      },
      log: async (entry) => { opts.log.append({ jobId: opts.jobId, projectId: opts.projectId, actor: "runner", action: entry.action, stage: entry.stage ?? null, detail: entry.detail ?? {} }); },
    },
    opts.signal,
  );
  await recordCharge(opts.usage, paidWithEstimate({ userId: opts.ownerId, jobId: opts.jobId, role: opts.role, pick: { ...opts.pick, id: maker }, result: paid, modelRates: model.rates }));
  const voiceId = madeVoiceId((await opts.client.getPrediction(paid.predictionId, opts.signal)).output);
  if (!voiceId) { notes.set(voice.key, "The voice endpoint returned no voice."); return {}; }
  await opts.voices.remember(opts.ownerId, voice.key, maker, voiceId);
  return { voiceId };
}
