import { mkdir, rename } from "node:fs/promises";
import { join } from "node:path";
import {
  askedSeconds, assertEditPayload, BRIDGE_SEC, briefTitle, buildEditInput, clipSizeFor, createProviderClient, editPrompt, editUnits, EDIT_RESULT, EDIT_ROLE, invalidInput, iso, liveProviderAllowed, missingProviderMessage, newId, outputsPerCall,
  isLocalFix, isProviderKind, PART_OPS, readPaidCheckpoint, RiffError, runPaid,
  type Artifact, type ArtifactStore, type ClaimedJob, type Clock, type EditOp, type EditResult, type JobQueue, type PaidArtifact, type PaidCheckpoint, type ProviderClient, type ProviderKind,
  type Repository, type Storage, type UsageMeter,
} from "@riff/core";
import { listedCallCost, paidWithEstimate, recordCharge } from "../../usage/record.js";
import type { SecretBox } from "../../secrets/secrets.js";
import type { SettingsStore } from "../../settings/settings-store.js";
import type { Ledger } from "../../ledger/reservations.js";
import type { AgentLog } from "../../ledger/agent-log.js";
import { extractLastFrame, extractPoster, probeMedia } from "../../ffmpeg/poster.js";
import { makeRegionMask } from "../../ffmpeg/edit-mask.js";
import { cutEnd, cutSpan, frameAt, holdFrom, resizeClip, restoreOutside, retimeTo, spliceSpan } from "../../ffmpeg/splice.js";
import { nearlyFills } from "../../ffmpeg/stitch.js";
import { placeVoice, trimAudio } from "../../ffmpeg/trim.js";
import { speechSpans } from "../../ffmpeg/sound.js";
import { extractChainFrame } from "../../ffmpeg/chain-frame.js";
import { jobTmpDir, putObjectFile, removeDir, writeObjectFile } from "../../ffmpeg/files.js";
import { assetLink } from "./input-urls.js";
import { savedAs } from "../saved-as.js";
import type { JobHandler, WorkerCtx } from "../registry.js";

export type EditHandlerDeps = {
  queue: JobQueue; settings: SettingsStore; secrets: SecretBox; storage: Storage; artifacts: ArtifactStore; repository: Repository;
  usage: UsageMeter; ledger: Ledger; log: AgentLog; dataDir: string; clock: Clock;
  clientFor?: (provider: ProviderKind, key: string) => ProviderClient;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
};

const CANCELLED = () => new RiffError("cancelled", "This job was cancelled.", "Start a new one if you still want it.");
function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(CANCELLED()); return; }
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => { clearTimeout(t); reject(CANCELLED()); }, { once: true });
  });
}

const LABEL = "Making your edit";

/**
 * One paid call for one generative edit. The clip or sound goes in, one new clip or sound comes out and is saved as a new
 * Library asset. Nothing on the timeline changes until the person adds it.
 */
export function createEditHandler(getDeps: () => EditHandlerDeps): JobHandler {
  return async (job: ClaimedJob, ctx: WorkerCtx, signal: AbortSignal) => {
    const deps = getDeps();
    const payload = assertEditPayload(job.payload);
    if (liveProviderAllowed()) deps.artifacts.requireRemote();
    // A cut or a hold is made on this computer: no provider, no key, no model, no charge.
    const local = isLocalFix(payload);
    const provider = isProviderKind(payload.provider) ? payload.provider : null;
    if (!local && (!provider || !payload.modelId)) throw invalidInput("No model is set for this edit.", "Choose one in Settings.");
    const owned = async (id: string | null, kind: "video" | "audio") => {
      if (!id) return null;
      const asset = await deps.repository.getAsset(id);
      if (!asset || asset.ownerId !== job.ownerId || asset.kind !== kind) throw invalidInput(kind === "video" ? "That clip was not found." : "That sound was not found.", "Choose it again.");
      return asset;
    };
    const source = await owned(payload.assetId, "video");
    const second = payload.op === "lipsync" ? await owned(payload.secondAssetId, "audio") : payload.op === "bridge" ? await owned(payload.secondAssetId, "video") : null;
    const key = local ? "" : deps.secrets.getText(provider!);
    if (!local && !key) { const copy = missingProviderMessage(provider!); throw invalidInput(copy.message, copy.hint); }
    const makeClient = deps.clientFor ?? ((kind: ProviderKind, secret: string) => createProviderClient({ key: secret, kind }));
    const client = (local ? null : makeClient(provider!, key!)) as ReturnType<typeof makeClient>;
    const tmp = jobTmpDir(deps.dataDir, job.id);
    await mkdir(tmp, { recursive: true });
    const role = EDIT_ROLE[payload.op];
    const resultKind = EDIT_RESULT[payload.op];
    try {
      const model = local ? ({ schema: null, caps: { promptMax: null }, versionId: null, rates: null } as unknown as Awaited<ReturnType<typeof client.getModel>>) : await client.getModel(payload.modelId);
      const pick = { provider: provider!, id: payload.modelId, version: model.versionId };
      const urls: { video?: string; audio?: string; first?: string; last?: string; mask?: string; promptCap?: number | null; like?: { width: number; height: number; seconds: number } } = { promptCap: model.caps.promptMax ?? null };
      // Improve a clip between two times: only that span goes to the model, and the result is put back at the same frames.
      let span: { startSec: number; endSec: number; info: Awaited<ReturnType<typeof probeMedia>> } | null = null;
      /** Lip sync: where the voice was placed in the clip, once it really was. */
      let placedAt: number | undefined;
      /** Re-made seconds whose last frame was pinned to the clip's own frame. */
      let pinnedEnd = false;
      /** Lip sync, Sound effects, Upscale and Reframe on a chosen part of the clip: only that part was sent. */
      let partSpan: { startSec: number; endSec: number; info: Awaited<ReturnType<typeof probeMedia>> } | null = null;
      /** The clip's own link: what the model is sent unless only a part of it goes. */
      let wholeUrl: string | undefined;
      const derived = async (name: string, path: string, contentType = "image/png") => {
        const k = `tmp/edit/${job.id.toLowerCase()}/${name}`;
        const stored = await putObjectFile(deps.storage, k, path, contentType);
        return assetLink({ storage: deps.storage, storageKey: stored.key, assetId: `${job.id}-${name}` });
      };
      if (source) {
        wholeUrl = urls.video = await assetLink({ storage: deps.storage, storageKey: source.storageKey, assetId: source.id });
        const sourcePath = join(tmp, "source.mp4");
        const partAsked = PART_OPS.includes(payload.op) && payload.op !== "fix" && payload.startMs !== null && payload.endMs !== null;
        if (["extend", "bridge", "fix"].includes(payload.op) || partAsked) await writeObjectFile(deps.storage, source.storageKey, sourcePath);
        if (partAsked) {
          // Only the chosen seconds go to the model. Lip sync puts them back into the whole clip below; the others return them.
          const info = await probeMedia(sourcePath);
          const length = info.videoDurationSec ?? info.durationSec ?? 0;
          const startSec = Math.max(0, payload.startMs! / 1000), endSec = Math.min(length, payload.endMs! / 1000);
          if (length > 0 && endSec - startSec >= 0.5 && (startSec > 0.05 || endSec < length - 0.05)) {
            const spanPath = join(tmp, "span.mp4");
            if (!(await cutSpan(sourcePath, spanPath, startSec, endSec))) throw new RiffError("internal", "That part of the clip could not be cut out.", "Try a different start or end.");
            urls.video = await derived("span.mp4", spanPath, "video/mp4");
            partSpan = { startSec, endSec, info };
            if (payload.op === "lipsync") span = partSpan;
          }
        }
        if (payload.op === "fix" && !local) {
          const info = await probeMedia(sourcePath);
          const length = info.videoDurationSec ?? info.durationSec ?? 0;
          const asked = payload.startMs !== null && payload.endMs !== null;
          const startSec = asked ? Math.max(0, payload.startMs! / 1000) : 0, endSec = asked ? Math.min(length, payload.endMs! / 1000) : length;
          const part = length > 0 && endSec - startSec >= 0.5 && (startSec > 0.05 || endSec < length - 0.05);
          // Every fix goes back through the splice, the whole clip too: that is what holds its size, frame rate, length and sound.
          if (length > 0) span = part ? { startSec, endSec, info } : { startSec: 0, endSec: length, info };
          if (span) urls.like = { width: info.width ?? 1280, height: info.height ?? 720, seconds: span.endSec - span.startSec };
          if (payload.fixKind === "motion") {
            // Re-made seconds: no clip goes in. The model starts on the clip's own frame where the span starts and, when the
            // span stops before the end, arrives on the clip's own frame there.
            if (!span || !part) throw invalidInput("Mark the seconds that move wrong.", "To make the whole clip again, use Reshoot.");
            delete urls.video;
            const firstPath = join(tmp, "span-first.png");
            if (!(await frameAt(sourcePath, firstPath, span.startSec))) throw new RiffError("internal", "The frame the change starts on could not be read.", "Try a different start.");
            urls.first = await derived("span-first.png", firstPath);
            if (span.endSec < length - 0.05) {
              const lastPath = join(tmp, "span-last.png");
              if (!(await frameAt(sourcePath, lastPath, span.endSec))) throw new RiffError("internal", "The frame the change ends on could not be read.", "Try a different end.");
              urls.last = await derived("span-last.png", lastPath);
              pinnedEnd = true;
            }
          } else if (span) {
            const spanPath = join(tmp, "span.mp4");
            if (!(await cutSpan(sourcePath, spanPath, span.startSec, span.endSec))) throw new RiffError("internal", "That part of the clip could not be cut out.", "Try a different start or end.");
            if (part) urls.video = await derived("span.mp4", spanPath, "video/mp4");
          }
        }
        if (payload.op === "reframe") urls.like = { width: source.width ?? 1280, height: source.height ?? 720, seconds: partSpan ? partSpan.endSec - partSpan.startSec : source.durationSec ?? 0 };
        if (payload.op === "extend") { const f = join(tmp, "last.png"); if (await extractLastFrame(sourcePath, f)) urls.first = await derived("last.png", f); }
        if (payload.op === "bridge") {
          const f = join(tmp, "a-last.png"); if (await extractLastFrame(sourcePath, f)) urls.first = await derived("a-last.png", f);
          if (second) { const bPath = join(tmp, "b.mp4"); await writeObjectFile(deps.storage, second.storageKey, bPath); const g = join(tmp, "b-first.png"); if (await extractPoster(bPath, g)) urls.last = await derived("b-first.png", g); }
        }
        if (payload.op === "fix" && payload.region && !local && payload.fixKind !== "motion") {
          const info = await probeMedia(sourcePath);
          const m = join(tmp, "mask.png");
          await makeRegionMask({ width: info.width ?? 1280, height: info.height ?? 720, region: payload.region, out: m });
          urls.mask = await derived("mask.png", m);
        }
      }
      if (payload.op === "lipsync" && second) {
        urls.audio = await assetLink({ storage: deps.storage, storageKey: second.storageKey, assetId: second.id });
        // The voice goes where the line starts in the shot, inside a sound as long as the clip: the mouth then moves when
        // the shot says, and the clip keeps its length whatever the model does with a sound shorter than its clip.
        // On a part, the sound is as long as the part and the voice starts where the part does, unless the shot says later.
        const clipSec = partSpan ? partSpan.endSec - partSpan.startSec : source?.durationSec ?? 0;
        const voiceAtMs = partSpan ? Math.max(0, (payload.audioStartMs ?? partSpan.startSec * 1000) - partSpan.startSec * 1000) : payload.audioStartMs;
        if (typeof voiceAtMs === "number" && clipSec > 0) {
          const voicePath = join(tmp, `voice${/\.(wav|mp3|m4a|aac|ogg)$/i.exec(second.storageKey)?.[0] ?? ".mp3"}`);
          const placedPath = join(tmp, "voice-placed.wav");
          // A voice that cannot be laid out (a file ffmpeg cannot read) is synced as it came, and the result says so.
          try {
            await writeObjectFile(deps.storage, second.storageKey, voicePath);
            await placeVoice(voicePath, placedPath, voiceAtMs, clipSec, signal);
            urls.audio = await derived("voice-placed.wav", placedPath, "audio/wav");
            placedAt = partSpan ? Math.round(voiceAtMs + partSpan.startSec * 1000) : voiceAtMs;
          } catch (error) {
            if (signal.aborted) throw error;
          }
        }
      }
      // A speaker with a saved voice: a speech model that takes a sound to match is given the sample.
      if (payload.op === "speech" && payload.voiceSampleAssetId) {
        const sample = await deps.repository.getAsset(payload.voiceSampleAssetId);
        if (sample && sample.ownerId === job.ownerId) (urls as { voiceSample?: string }).voiceSample = await assetLink({ storage: deps.storage, storageKey: sample.storageKey, assetId: sample.id });
      }
      let input = local ? {} : buildEditInput(model.schema, payload, urls);
      const sends = (url: string | undefined) => url !== undefined && Object.values(input as Record<string, unknown>).some((value) => value === url || (Array.isArray(value) && value.includes(url)));
      // A clip of a size the model does not take goes resized, in its own shape, and the marked area with it. What comes back is
      // fitted to the clip's own size again below.
      const size = source && !local && sends(urls.video) ? clipSizeFor(model.caps.sourceClip, source, { shrink: payload.op !== "upscale" }) : null;
      if (size && source && (size.width !== source.width || size.height !== source.height)) {
        const whole = urls.video === wholeUrl;
        const from = join(tmp, whole ? "source.mp4" : "span.mp4"), fitted = join(tmp, "fitted.mp4");
        if (whole) await writeObjectFile(deps.storage, source.storageKey, from);
        if (!(await resizeClip(from, fitted, size))) throw new RiffError("internal", "The clip could not be made the size its model takes.", "Try again.");
        urls.video = await derived("fitted.mp4", fitted, "video/mp4");
        if (urls.mask && payload.region) {
          const mask = join(tmp, "mask-fitted.png");
          await makeRegionMask({ ...size, region: payload.region, out: mask });
          urls.mask = await derived("mask-fitted.png", mask);
        }
        input = buildEditInput(model.schema, payload, urls);
      }
      // What the call is priced on beyond its own seconds: the clip it is sent, which a model that also bills the clips it
      // is given charges for (Kling 4.0), and the outputs it makes, each billed (a sound model's samples).
      const sent = sends(urls.video);
      const part = span ?? partSpan;
      // Seconds made again are paid for at the length the model was asked for, which is often longer than what they replace, and
      // a bridge at its own, which has nothing to do with the clips on its two sides.
      const made = payload.fixKind === "motion" && span ? askedSeconds(model.schema, span.endSec - span.startSec) : payload.op === "bridge" ? askedSeconds(model.schema, BRIDGE_SEC) ?? BRIDGE_SEC : null;
      const units = editUnits(made === null ? payload : { ...payload, durationSec: made });
      const billedBy = { inputDurationSec: sent ? (part ? part.endSec - part.startSec : source?.durationSec ?? 0) : 0, outputs: outputsPerCall(model.schema, input) };
      const startedAt = job.startedAt ? Date.parse(job.startedAt) : deps.clock.now();
      const saved: Artifact[] = [];
      const beat = async (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) => {
        const hb = await ctx.heartbeat(update);
        if (hb.cancelRequested) throw CANCELLED();
      };
      const result = local ? null : await runPaid(
        { jobId: job.id, projectId: null, role, inputs: input },
        {
          timeoutMs: job.timeoutMs,
          startedAt,
          now: () => deps.clock.now(),
          sleep: deps.sleep ?? sleep,
          submit: (requestId) => client.submit({ version: model.versionId ?? payload.modelId, model: payload.modelId, input: input as Record<string, unknown>, idempotencyKey: requestId }, signal),
          get: async (id, urls2, getSignal) => {
            const elapsed = Math.max(0, deps.clock.now() - startedAt);
            await beat({ progress: { fraction: Math.min(0.9, elapsed / 300_000), label: LABEL, etaSec: null } });
            return client.getPrediction(id, getSignal ?? signal, urls2);
          },
          cancel: (id, urls2, cancelSignal) => client.cancelPrediction(id, cancelSignal ?? AbortSignal.timeout(15_000), urls2),
          streamOutputs: async (outUrls) => {
            const arts: Artifact[] = [];
            for (const url of outUrls.slice(0, 1)) {
              const got = await client.streamUrl(url, signal);
              arts.push(await deps.artifacts.put(got.body, { kind: resultKind, contentType: got.contentType || (resultKind === "audio" ? "audio/mpeg" : "video/mp4"), inputs: input, jobId: job.id, projectId: null, quality: null }));
            }
            saved.push(...arts);
            const paid: PaidArtifact[] = arts.map((a) => ({ key: a.storageKey, bytes: a.bytes, contentType: a.contentType }));
            return paid;
          },
          reserve: async () => ({ id: (await deps.ledger.reserve({ jobId: job.id, projectId: null, caps: deps.settings.getBudget(), provider, upToMicroUsd: listedCallCost({ pick, modelRates: model.rates, units, ...billedBy }) })).id }),
          settle: async (callId, cost, predictionId) => { await deps.ledger.settle(callId, cost, predictionId); },
          release: async (callId) => { await deps.ledger.release(callId); },
          checkpoint: async () => readPaidCheckpoint(((await deps.queue.get(job.id))?.checkpoint ?? {}) as PaidCheckpoint),
          saveCheckpoint: async (cp: PaidCheckpoint) => { await beat({ checkpoint: { ...(((await deps.queue.get(job.id))?.checkpoint ?? {}) as object), ...cp } }); },
          log: async (entry) => { deps.log.append({ jobId: job.id, projectId: null, actor: entry.actor === "user" ? "user" : "runner", action: entry.action, stage: entry.stage ?? null, detail: entry.detail ?? {} }); },
        },
        signal,
      );
      if (result) await recordCharge(deps.usage, paidWithEstimate({ userId: job.ownerId, jobId: job.id, role, pick, result, modelRates: model.rates, units, ...billedBy }));
      const art = saved[0];
      if (!art && !local) throw new RiffError("provider_rejected", "The model returned nothing.", "Try again, or change the words.");
      const outputIds = await savedAs(job, deps.queue, beat, () => ({ assetId: newId("asset", deps.clock), lastAssetId: newId("asset", deps.clock), generationId: newId("generation", deps.clock) }));
      const { assetId } = outputIds;
      // The file name follows what the model returned, so a WAV is stored and probed as a WAV.
      let ext = resultKind === "audio" ? (/wav/i.test(art?.contentType ?? "") ? "wav" : /mp4|m4a|aac/i.test(art?.contentType ?? "") ? "m4a" : /ogg/i.test(art?.contentType ?? "") ? "ogg" : "mp3") : "mp4";
      let outPath = join(tmp, `result.${ext}`);
      let contentType = art?.contentType;
      if (art) await writeObjectFile(deps.storage, art.storageKey, outPath);
      else {
        // The free fixes: the clip cut at the moment, or held on that frame to its end.
        const whole = join(tmp, "source.mp4");
        const info = await probeMedia(whole);
        const length = info.videoDurationSec ?? info.durationSec ?? 0;
        const at = Math.min(length, Math.max(0, (payload.startMs ?? 0) / 1000));
        if (at < 0.2 || at > length - 0.04) throw invalidInput("Choose a moment inside the clip.", "Move the marker away from the very start or end.");
        const ok = payload.fixKind === "cut" ? await cutEnd(whole, outPath, at, info.hasAudio) : await holdFrom(whole, outPath, at, { durationSec: length, hasAudio: info.hasAudio, fps: info.fps || 24 });
        if (!ok) throw new RiffError("internal", "The clip could not be changed.", "Try a different moment.");
      }
      if (art && resultKind === "audio") {
        // A sound edit keeps only its sound: a model given a clip may send the clip back with the new sound on it.
        const got = await probeMedia(outPath).catch(() => null);
        if (got && got.width) {
          if (!got.hasAudio) throw new RiffError("provider_rejected", "The model returned a clip with no sound.", "Try again, or choose another model in Settings, Models.");
          const sound = join(tmp, "result-sound.m4a");
          await trimAudio(outPath, sound, 0, null, signal);
          outPath = sound; ext = "m4a"; contentType = "audio/mp4";
        }
      }
      if (span && source && pinnedEnd) {
        // The model's own length is rarely the span's: the re-made seconds are played at the speed that lands the pinned last frame on its frame.
        const made = (await probeMedia(outPath)).durationSec ?? 0;
        const want = span.endSec - span.startSec;
        if (made > 0 && Math.abs(made - want) > 0.05) { const timed = join(tmp, "retimed.mp4"); if (await retimeTo(outPath, timed, made, want, span.info.fps || 24)) await rename(timed, outPath); }
      }
      if (span && source && payload.region && payload.fixKind !== "motion") {
        // Outside the marked area the original's own pixels go back, whatever the model changed there.
        const kept = join(tmp, "kept.mp4");
        const info = span.info;
        if (!(await restoreOutside(join(tmp, "span.mp4"), outPath, join(tmp, "mask.png"), kept, { width: info.width ?? 1280, height: info.height ?? 720, fps: info.fps ?? 24, durationSec: span.endSec - span.startSec }))) throw new RiffError("internal", "The change could not be laid over the clip.", "Try again.");
        await rename(kept, outPath);
      }
      if (span && source) {
        // The edited span goes back between the untouched parts, under the clip's own sound.
        const whole = join(tmp, "source.mp4");
        const spliced = join(tmp, "spliced.mp4");
        const info = span.info;
        // Lip sync's part carries the voice it was synced to: that sound goes in under it, and the clip's own sound around it.
        const made = await probeMedia(outPath).catch(() => null), frame = { width: info.width ?? 1280, height: info.height ?? 720 };
        const voiced = payload.op === "lipsync" && Boolean(made?.hasAudio);
        if (!(await spliceSpan(whole, outPath, spliced, span, { ...frame, fps: info.fps ?? 24, durationSec: info.videoDurationSec ?? info.durationSec ?? span.endSec, hasAudio: info.hasAudio, editedAudio: voiced, fills: nearlyFills(made ?? undefined, frame) }))) throw new RiffError("internal", "The changed part could not be put back into the clip.", "Try again.");
        await rename(spliced, outPath);
      }
      let probe;
      try { probe = await probeMedia(outPath); } catch { throw new RiffError("invalid_input", "The result could not be read.", "Try again."); }
      const stored = await putObjectFile(deps.storage, `assets/${job.ownerId.toLowerCase()}/${assetId.toLowerCase()}/original.${ext}`, outPath, contentType || (resultKind === "audio" ? "audio/mpeg" : "video/mp4"));
      let posterKey: string | null = null;
      if (resultKind === "video") {
        const posterPath = join(tmp, "poster.png");
        try { if (await extractPoster(outPath, posterPath)) { posterKey = `assets/${job.ownerId.toLowerCase()}/${assetId.toLowerCase()}/poster.png`; await putObjectFile(deps.storage, posterKey, posterPath, "image/png"); } } catch { posterKey = null; }
      }
      // A voiceover with no name of its own is named for the words it says, shortened as a project is named from its brief.
      const spoken = payload.op === "speech" ? briefTitle(payload.text ?? "") : "";
      const base = (payload.name || spoken || source?.name || (payload.op === "speech" ? "Voiceover" : payload.op === "music" ? "Music" : "Clip")).slice(0, 60);
      const suffix: Record<EditOp, string> = { fix: "fixed", extend: "extended", bridge: "bridge", reframe: "reframed", sfx: "sound", speech: "voiceover", lipsync: "lip sync", upscale: "upscaled", music: "music" };
      // A voiceover and a music bed are new sounds, named for themselves; the rest are named for the clip they came from.
      const name = payload.op === "speech" || payload.op === "music" ? base : `${base} ${suffix[payload.op]}`.slice(0, 80);
      await deps.repository.saveAsset({
        id: assetId, name, ownerId: job.ownerId, kind: resultKind, source: "generated", storageKey: stored.key, contentType: stored.contentType, bytes: stored.bytes,
        width: probe.width, height: probe.height, durationSec: probe.durationSec, posterKey, createdAt: iso(deps.clock.now()),
      });
      // An improved take is a take: it gets its own generation (with the frame a continue shot starts from) and becomes its shot's current take.
      let generationId: string | undefined;
      if (payload.take && resultKind === "video") {
        const sourceJob = await deps.queue.get(payload.take.sourceJobId);
        const sourceGenId = (sourceJob?.result as { generationId?: string } | null)?.generationId;
        const sourceGen = sourceGenId ? await deps.repository.getGeneration(sourceGenId) : null;
        let lastAssetId: string | null = null;
        const lastPath = join(tmp, "last.png");
        const chain = await extractChainFrame(outPath, lastPath, join(tmp, "tail"), probe.fps ?? null);
        if (chain.ok) {
          lastAssetId = outputIds.lastAssetId;
          const storedLast = await putObjectFile(deps.storage, `assets/${job.ownerId.toLowerCase()}/${lastAssetId.toLowerCase()}/original.png`, lastPath, "image/png");
          await deps.repository.saveAsset({ id: lastAssetId, ownerId: job.ownerId, kind: "image", source: "frame", storageKey: storedLast.key, contentType: storedLast.contentType, bytes: storedLast.bytes, width: probe.width, height: probe.height, durationSec: null, posterKey: storedLast.key, createdAt: iso(deps.clock.now()) });
        }
        generationId = outputIds.generationId;
        await deps.repository.saveGeneration({
          id: generationId, ownerId: job.ownerId, kind: "video", prompt: editPrompt(payload, model.caps.promptMax ?? null), model: payload.modelId,
          params: { ...((sourceGen?.params ?? {}) as Record<string, import("@riff/core").Json>), durationSec: probe.durationSec ?? payload.durationSec, lastAssetId, ...(chain.ok && chain.offsetMs > 0 ? { lastFrameOffsetMs: chain.offsetMs } : {}), improvedFrom: payload.take.sourceJobId, projectId: payload.take.projectId },
          references: sourceGen?.references ?? [], jobId: job.id, outputAssetId: assetId, seed: sourceGen?.seed ?? null, createdAt: iso(deps.clock.now()),
        });
        if (payload.take.shotId) {
          const shot = await deps.repository.getShot(payload.take.shotId);
          // It replaces the take it was made from, while the shot still uses that one; a version picked since is left alone.
          if (shot && shot.projectId === payload.take.projectId && (!shot.latestGenerationId || shot.latestGenerationId === sourceGenId)) await deps.repository.updateShot(shot.id, { latestGenerationId: generationId, updatedAt: iso(deps.clock.now()) });
        }
      }
      await beat({ progress: { fraction: 1, label: LABEL, etaSec: null } });
      // A voice is listened to once, free: where its speech is, so captions follow the words and not an even split.
      const speech = payload.op === "speech" ? await speechSpans(outPath, signal).catch(() => []) : [];
      const out: EditResult = { assetId, kind: resultKind, durationMs: probe.durationSec ? Math.round(probe.durationSec * 1000) : null, model: payload.modelId, op: payload.op, ...(speech.length ? { speech } : {}), ...(placedAt !== undefined ? { audioStartMs: placedAt } : {}), ...(partSpan ? { spanStartMs: Math.round(partSpan.startSec * 1000) } : {}), ...(generationId ? { generationId } : {}) };
      return out;
    } finally {
      await removeDir(tmp);
    }
  };
}
