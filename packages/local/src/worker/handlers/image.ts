import { modelForPictures } from "../../provider/picture-endpoint.js";
import { prepareReferences, bindPreparedReferences, hideNamesIn, withoutReferenceLegend } from "./reference-snapshot.js";
import { crowdedPictures } from "../../face-track/inputs.js";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import {
  atDefaultImageSize,
  requestedImageSize,
  assertInputFits,
  parsePick,
  QA_PICK_SYSTEM,
  QA_PAID_TIMEOUT_MS,
  withModelOverride,
  applyStyle,
  AVATAR_SHEET_LABEL,
  assertImagePayload,
  assertReferenceSemantics,
  buildImageInput,
  cameraCap,
  ensureFaceCapable,
  modelIdKey,
  ensureWeightCapable,
  rosterModels,
  IMAGE_MAX_BYTES,
  IMAGE_PROMPT_MAX,
  IMAGE_PAID_TIMEOUT_MS,
  IMAGE_POSTER_FALLBACK_BYTES,
  imageReferenceCap,
  iso,
  liveProviderAllowed,
  loadRoleModel,
  newId,
  prefixLooks,
  readPaidCheckpoint,
  RiffError,
  runPaid,
  schemaTakesImageIn,
  visualRoute,
  type Artifact,
  type ClaimedJob,
  type Clock,
  type HashFactory,
  type ImageCheckpoint,
  type ImageResult,
  keepRemake,
  pictureFaultNote,
  type PictureFault,
  type JobQueue,
  type PaidArtifact,
  type PaidCheckpoint,
  type Repository,
  type Storage,
  type UsageMeter,
} from "@riff/core";
import { listedCallCost, paidWithEstimate, recordCharge, requestedImages } from "../../usage/record.js";
import { clientForRole as defaultClientForRole } from "../../provider/for-role.js";
import type { SecretBox } from "../../secrets/secrets.js";
import type { SettingsStore } from "../../settings/settings-store.js";
import type { Ledger } from "../../ledger/reservations.js";
import type { AgentLog } from "../../ledger/agent-log.js";
import { extractPoster, probeMedia } from "../../ffmpeg/poster.js";
import { assertImageOutput } from "../../ffmpeg/validate.js";
import { cutPanels } from "../../ffmpeg/panels.js";
import { jobTmpDir, putObjectFile, removeDir, writeObjectFile } from "../../ffmpeg/files.js";
import { attachAvatarViews } from "../../jobs/avatar-api.js";
import { describeVision } from "../../vision/describe.js";
import { panelSeam, readStill } from "../../media/metrics.js";
import { likenessApplies, scoreAvatarLikeness } from "../../vision/likeness.js";
import { checkPicture } from "../../vision/picture-check.js";
import { attachStylePackImages, mergeStylePackUse, resolveStylePhrase, stylePackReferenceUse } from "../../jobs/style-api.js";
import { enqueueTagJob } from "../../jobs/tag-api.js";
import { assetLink, resolveAvatarLooks } from "./input-urls.js";

/** Said with an improved picture: which picture is the one being changed. */
export const EDIT_SOURCE_LEGEND = "Image 1: the picture to change. Keep everything in it that the words do not ask to change: the same people, faces, clothes, objects, place, light and framing.";
import { savedAs } from "../saved-as.js";
import type { JobHandler, WorkerCtx } from "../registry.js";

export type ImageHandlerDeps = {
  queue: JobQueue;
  settings: SettingsStore;
  secrets: SecretBox;
  storage: Storage;
  artifacts: import("@riff/core").ArtifactStore;
  repository: Repository;
  usage: UsageMeter;
  ledger: Ledger;
  log: AgentLog;
  dataDir: string;
  clock: Clock;
  hash: HashFactory;
  clientFor?: typeof defaultClientForRole;
  sleep?: typeof sleep;
};

const CANCELLED = () => new RiffError("cancelled", "This job was cancelled.", "Start a new one if you still want it.");

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(CANCELLED());
      return;
    }
    const t = setTimeout(resolve, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(CANCELLED());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function asCheckpoint(raw: unknown): ImageCheckpoint {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return raw as ImageCheckpoint;
}

function extFor(contentType: string): string {
  if (contentType.includes("jpeg")) return "jpg";
  if (contentType.includes("webp")) return "webp";
  if (contentType.includes("svg")) return "svg";
  return "png";
}

/** A refused picture edit is made again on the next model that takes the same inputs, up to this many times. */
const EDIT_FALLBACKS = 2;
/** What to try when a model's safety check refuses an edit: say what she should be wearing, not what to take off or show. */
const EDIT_REFUSED_HINT = "Try other words: describe the result you want (for example \"she wears a black sleeveless one-piece swimsuit, matching the other scenes\") instead of what to remove or expose.";

/**
 * The payload with the width and height of the picture whose shape it keeps, read from the picture's record, else measured
 * from its file. A picture that cannot be read leaves the shape to the aspect recorded with the job.
 */
export async function withSourceShape(payload: import("@riff/core").ImagePayload, deps: { repository: Repository; storage: Storage; ownerId: string; tmp: string }): Promise<import("@riff/core").ImagePayload> {
  const keep = payload.keepShape;
  if (!keep || (keep.width && keep.height)) return payload;
  const asset = await deps.repository.getAsset(keep.assetId);
  if (!asset || asset.ownerId !== deps.ownerId || asset.kind !== "image") return payload;
  if (asset.width && asset.height) return { ...payload, keepShape: { ...keep, width: asset.width, height: asset.height } };
  try {
    const path = join(deps.tmp, "shape-source");
    await writeObjectFile(deps.storage, asset.storageKey, path);
    const probe = await probeMedia(path);
    return probe.width && probe.height ? { ...payload, keepShape: { ...keep, width: probe.width, height: probe.height } } : payload;
  } catch {
    return payload;
  }
}

export function createImageHandler(getDeps: () => ImageHandlerDeps): JobHandler {
  const attempt = async (job: ClaimedJob, ctx: WorkerCtx, signal: AbortSignal, rejectedIds: string[], used: { id?: string }) => {
    const deps = getDeps();
    const asked = assertImagePayload(job.payload);
    if (liveProviderAllowed()) deps.artifacts.requireRemote();
    const tmp = jobTmpDir(deps.dataDir, job.id);
    await mkdir(tmp, { recursive: true });
    try {
      // An edit with no shape picked keeps its source picture's shape: measured from the file when it was not recorded.
      const payload = await withSourceShape(asked, { repository: deps.repository, storage: deps.storage, ownerId: job.ownerId, tmp });
      const resolveClient = deps.clientFor ?? defaultClientForRole;
      const role = payload.useAs === "edit" ? "imageEdit" : "image";
      const resolved = resolveClient({
        roles: withModelOverride(deps.settings.getModelRoles(), role, payload.modelOverride ?? null),
        role,
        getKey: (kind) => deps.secrets.getText(kind),
      });
      const client = resolved.client;
      let pick = resolved.pick;
      let model = await loadRoleModel(client, pick);
      let takesIn = schemaTakesImageIn(model.schema);
      const packUse =
        payload.stylePackId
          ? null
          : await stylePackReferenceUse({
              id: payload.stylePresetId,
              ownerId: job.ownerId,
              repository: deps.repository,
            });
      const sentUses = (job.checkpoint as { referenceSnapshot?: import("@riff/core").ReferenceSnapshot } | null)?.referenceSnapshot?.references ?? mergeStylePackUse(payload.references, packUse);
      ({ pick, model } = await modelForPictures({ client, pick, model, pictures: sentUses.length > 0 || Boolean(payload.editSource), roster: deps.settings.getModelRoster() }));
      takesIn = schemaTakesImageIn(model.schema);
      const checkpointSnapshot = (job.checkpoint as { referenceSnapshot?: import("@riff/core").ReferenceSnapshot } | null)?.referenceSnapshot;
      const uses = sentUses;
      const candidateSnapshot = checkpointSnapshot ?? payload.referenceSnapshot;
      const preparedRefs = await prepareReferences({ repository: deps.repository, storage: deps.storage, uses, cap: imageReferenceCap(model.caps.referenceImageMax, takesIn || uses.length > 0, model.caps.imagesIn), snapshot: candidateSnapshot, crowded: crowdedPictures({ repository: deps.repository, storage: deps.storage, dataDir: deps.dataDir, tmp }) });
      const savedSnapshot = preparedRefs.snapshot;
      const slots = preparedRefs.slots;
      const need = { identity: slots, splitStyle: savedSnapshot?.splitStyle, requested: preparedRefs.references.length > 0 };
      const offered = rosterModels(deps.settings.getModelRoster(), role);
      const routed = await ensureFaceCapable({ role, client, pick, model, need, offered, ...(rejectedIds.length ? { rejectedIds } : {}) });
      pick = routed.pick;
      model = routed.model;
      // The model that takes over must take the picture to change too; the checks below run against it.
      takesIn = schemaTakesImageIn(model.schema);
      used.id = pick.id;
      if (routed.note) deps.log.append({ jobId: job.id, projectId: payload.projectId, actor: "runner", action: "note", detail: { message: routed.note } });
      need.identity = slots;
      const weighted = await ensureWeightCapable({ role, client, pick, model, need, offered });
      pick = weighted.pick;
      model = weighted.model;
      const semantics = assertReferenceSemantics(model.schema, need.identity);
      need.identity = semantics.slots;
      if (semantics.note) {
        deps.log.append({
          jobId: job.id,
          projectId: payload.projectId,
          actor: "runner",
          action: "note",
          detail: { message: semantics.note },
        });
      }
      const looks = await resolveAvatarLooks({ repository: deps.repository, uses: payload.references });
      const styleText = payload.stylePackId
        ? null
        : await resolveStylePhrase({ id: payload.stylePresetId, repository: deps.repository });
      const sent = (job.checkpoint as { referenceSnapshot?: import("@riff/core").ReferenceSnapshot } | null)?.referenceSnapshot?.prompt ?? applyStyle(prefixLooks(looks, withoutReferenceLegend(payload.prompt, candidateSnapshot?.legend)), styleText, cameraCap(model.caps.promptMax, IMAGE_PROMPT_MAX));
      preparedRefs.slots = need.identity;
      const hidden = await hideNamesIn({ repository: deps.repository, uses: preparedRefs.references, shotId: null, model, slots: need.identity, prompt: withoutReferenceLegend(withoutReferenceLegend(sent, candidateSnapshot?.legend), savedSnapshot?.legend) });
      const bound = await bindPreparedReferences({ prepared: preparedRefs, repository: deps.repository, storage: deps.storage, model, need, prompt: hidden, hideNames: true, strictRoles: Boolean(payload.shotPicture || payload.check), changed: payload.check?.changed?.map((row) => row.label), use: { copies: payload.check?.copies, faceless: payload.check?.faceless, part: payload.check?.part },
        build: (slots, snapshot) => buildImageInput(model.schema, { ...payload, referenceSnapshot: undefined, prompt: withoutReferenceLegend(hidden, savedSnapshot?.legend) }, { slots, legend: snapshot.legend, splitStyle: snapshot.splitStyle, promptCap: cameraCap(model.caps.promptMax, IMAGE_PROMPT_MAX) }),
      });
      const referenceSnapshot = bound.snapshot;
      let input = bound.input;
      // Improve a picture: the picture itself is the only image sent, named as the one to change. The words carry who and
      // what is in it, so nothing else is attached.
      if (payload.editSource) {
        const source = await deps.repository.getAsset(payload.editSource.assetId);
        if (!source || source.ownerId !== job.ownerId || source.kind !== "image") throw new RiffError("invalid_input", "The picture to improve was not found.", "Choose the take again.");
        if (!takesIn) throw new RiffError("invalid_input", "The picture edit model in Settings takes words only.", "Choose a picture edit model that takes a picture in Settings.");
        const url = await assetLink({ storage: deps.storage, storageKey: source.storageKey, assetId: source.id });
        input = buildImageInput(model.schema, { ...payload, references: [], referenceSnapshot: undefined, prompt: hidden }, { slots: [{ url, role: "object", strength: 1 }], legend: EDIT_SOURCE_LEGEND, promptCap: cameraCap(model.caps.promptMax, IMAGE_PROMPT_MAX) });
      }
      need.identity = bound.slots;
      if (bound.note) deps.log.append({ jobId: job.id, projectId: payload.projectId, actor: "runner", action: "note", detail: { message: bound.note } });
      const prevSnapshot = (await deps.queue.get(job.id))?.checkpoint as Record<string, unknown> | null;
      await ctx.heartbeat({ checkpoint: { ...prevSnapshot, referenceSnapshot } });
      const startedAt = job.startedAt ? Date.parse(job.startedAt) : deps.clock.now();
      const saved: Artifact[] = [];

      async function beat(update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) {
        const hb = await ctx.heartbeat(update);
        if (hb.cancelRequested) throw CANCELLED();
      }

      assertInputFits(model.schema, input);
      // The size this request names, so the hold and the charge are the price of that size, not the model's top one.
      const sentSize = requestedImageSize(model.schema, input);
      const result = await runPaid(
        { jobId: job.id, projectId: payload.projectId, role, inputs: input },
        {
          timeoutMs: Math.min(job.timeoutMs, IMAGE_PAID_TIMEOUT_MS),
          startedAt,
          now: () => deps.clock.now(),
          sleep: deps.sleep ?? sleep,
          submit: (requestId) =>
            client.submit(
              {
                version: model.versionId ?? pick.id,
                model: pick.id,
                route: visualRoute(need),
                input: input as Record<string, unknown>,
                idempotencyKey: requestId,
              },
              signal,
            ),
          get: async (id, urls, getSignal) => {
            const elapsed = Math.max(0, deps.clock.now() - startedAt);
            const fraction = Math.min(0.9, elapsed / 90_000);
            const etaSec = fraction >= 0.9 ? null : Math.max(0, Math.round((90_000 - elapsed) / 1000));
            await beat({ progress: { fraction, label: "Rendering", etaSec } });
            return client.getPrediction(id, getSignal ?? signal, urls);
          },
          cancel: (id, urls, cancelSignal) => client.cancelPrediction(id, cancelSignal ?? AbortSignal.timeout(15_000), urls),
          streamOutputs: async (urls) => {
            await ctx.heartbeat({ progress: { fraction: 0.95, label: "Rendering", etaSec: null } });
            const arts: Artifact[] = [];
            for (const url of urls) {
              const got = await client.streamUrl(url, signal);
              const type = got.contentType || "image/png";
              const art = await deps.artifacts.put(got.body, {
                kind: "image",
                contentType: type,
                inputs: input,
                jobId: job.id,
                projectId: payload.projectId,
                quality: null,
              });
              if (art.bytes > IMAGE_MAX_BYTES) {
                throw new RiffError("payload_too_large", "The image is too large.", "Try a smaller resolution.");
              }
              arts.push(art);
            }
            saved.push(...arts);
            const paid: PaidArtifact[] = arts.map((a) => ({ key: a.storageKey, bytes: a.bytes, contentType: a.contentType }));
            return paid;
          },
          reserve: async () => {
            const row = await deps.ledger.reserve({
              jobId: job.id,
              projectId: payload.projectId,
              caps: deps.settings.getBudget(),
              provider: pick.provider,
              model: pick.id,
              upToMicroUsd: listedCallCost({ pick, modelRates: model.rates, units: requestedImages(input), resolution: sentSize }),
              // Free pictures are made at the model's default size only; a larger one is paid from credit.
              atDefaultSize: atDefaultImageSize(model.schema, input),
            });
            return { id: row.id };
          },
          settle: async (callId, cost, predictionId) => {
            await deps.ledger.settle(callId, cost, predictionId);
          },
          release: async (callId) => {
            await deps.ledger.release(callId);
          },
          checkpoint: async () => {
            const current = await deps.queue.get(job.id);
            return readPaidCheckpoint(asCheckpoint(current?.checkpoint));
          },
          saveCheckpoint: async (cp: PaidCheckpoint) => {
            const current = await deps.queue.get(job.id);
            const prev = asCheckpoint(current?.checkpoint);
            await beat({ checkpoint: { ...prev, ...cp } });
          },
          log: async (entry) => {
            deps.log.append({
              jobId: job.id,
              projectId: payload.projectId,
              actor: entry.actor === "user" ? "user" : "runner",
              action: entry.action,
              stage: entry.stage ?? null,
              detail: entry.detail ?? {},
            });
          },
        },
        signal,
      );

      await recordCharge(
        deps.usage,
        paidWithEstimate({
          userId: job.ownerId,
          jobId: job.id,
          role,
          pick,
          result,
          modelRates: model.rates,
          units: Math.max(1, saved.length),
          unit: "image",
          resolution: sentSize,
        }),
      );
      if (saved.length === 0) {
        throw new RiffError("provider_rejected", "The model could not make this still.", "Try again.");
      }

      const outputIds = await savedAs(job, deps.queue, beat, () => ({
        assetIds: saved.map(() => newId("asset", deps.clock)),
        panelIds: payload.panelShotIds.map(() => newId("asset", deps.clock)),
        generationId: newId("generation", deps.clock),
      }));
      const assetIds: string[] = [];
      let firstOriginalPath: string | null = null;
      const originalPaths: string[] = [];
      for (const [index, artifact] of saved.entries()) {
        const assetId = outputIds.assetIds[index] ?? newId("asset", deps.clock);
        const ext = extFor(artifact.contentType);
        const originalPath = join(tmp, `still-${index}.${ext}`);
        await writeObjectFile(deps.storage, artifact.storageKey, originalPath);
        if (index === 0) firstOriginalPath = originalPath;
        originalPaths.push(originalPath);
        let probe: { width: number | null; height: number | null } = { width: null, height: null };
        try {
          probe = await probeMedia(originalPath);
        } catch (e) {
          if (ext === "svg") probe = { width: null, height: null };
          else if (e instanceof RiffError) throw e;
          else throw new RiffError("invalid_input", "This still could not be read.", "Reshoot.");
        }
        assertImageOutput(probe, { contentType: artifact.contentType });
        const assetKey = `assets/${job.ownerId.toLowerCase()}/${assetId.toLowerCase()}/original.${ext}`;
        const stored = await putObjectFile(deps.storage, assetKey, originalPath, artifact.contentType || "image/png");
        let posterKey: string | null = null;
        const posterPath = join(tmp, `poster-${index}.png`);
        try {
          if (ext !== "svg" && (await extractPoster(originalPath, posterPath))) {
            posterKey = `assets/${job.ownerId.toLowerCase()}/${assetId.toLowerCase()}/poster.png`;
            await putObjectFile(deps.storage, posterKey, posterPath, "image/png");
          }
        } catch {
          posterKey = null;
        }
        if (!posterKey && stored.bytes <= IMAGE_POSTER_FALLBACK_BYTES) posterKey = stored.key;
        await deps.repository.saveAsset({
          id: assetId,
          ownerId: job.ownerId,
          kind: "image",
          source: "generated",
          storageKey: stored.key,
          contentType: stored.contentType,
          bytes: stored.bytes,
          width: probe.width,
          height: probe.height,
          durationSec: null,
          posterKey,
          createdAt: iso(deps.clock.now()),
        });
        assetIds.push(assetId);
      }

      // Two stills were asked for: one cheap vision check picks the better and puts it first. Both are kept.
      let picked: ImageResult["pick"];
      if (payload.pickBest && assetIds.length === 2 && originalPaths.length === 2) {
        let chosen: { index: 1 | 2; reason: string } | null = null;
        try {
          const { text } = await describeVision(
            {
              jobId: job.id, ownerId: job.ownerId, projectId: payload.projectId, role: "qaVision", prompt: `${QA_PICK_SYSTEM}\n${payload.prompt}`,
              framePaths: originalPaths, frameLabels: ["Image 1", "Image 2"], referenceUrls: [], timeoutMs: Math.min(job.timeoutMs, QA_PAID_TIMEOUT_MS), startedAt,
              queue: deps.queue, settings: deps.settings, secrets: deps.secrets, storage: deps.storage, usage: deps.usage, ledger: deps.ledger, log: deps.log, clock: deps.clock,
              heartbeat: (update) => ctx.heartbeat(update), sleep: deps.sleep ?? sleep, checkpointKey: "pick", progressLabel: "Choosing", clientFor: deps.clientFor,
            },
            signal,
          );
          chosen = parsePick(text);
        } catch {
          if (signal.aborted) throw CANCELLED();
        }
        if (chosen) {
          picked = chosen;
          if (chosen.index === 2) assetIds.reverse();
        } else picked = { index: null, reason: "The choice could not be read, so both are kept in the order made." };
      }

      const { generationId } = outputIds;
      const firstAsset = assetIds[0] ?? null;
      const lastAsset = assetIds[assetIds.length - 1] ?? firstAsset;
      try {
        await deps.repository.saveGeneration({
          id: generationId,
          ownerId: job.ownerId,
          kind: "image",
          prompt: payload.prompt,
          model: payload.model,
          params: {
            mode: payload.useAs,
            useAs: payload.useAs,
            aspectRatio: payload.aspectRatio,
            resolution: payload.resolution,
            n: payload.n,
            lastAssetId: payload.useAs === "last" ? lastAsset : null,
          },
          references: payload.references,
          jobId: job.id,
          outputAssetId: firstAsset,
          seed: null,
          createdAt: iso(deps.clock.now()),
        });
      } catch {
        throw new RiffError("internal", "The still was saved but could not be filed.", "It is in the job list. Download it from there.");
      }
      if (payload.useAs === "sheet" && payload.panelShotIds.length > 0 && firstOriginalPath) {
        const files = await cutPanels(firstOriginalPath, payload.panelShotIds.length, join(tmp, "panels"));
        for (const [i, file] of files.entries()) {
          const shotId = payload.panelShotIds[i];
          if (!shotId) continue;
          const shot = await deps.repository.getShot(shotId);
          if (!shot) continue;
          if (shot.startImageAssetId) {
            const existing = await deps.repository.getAsset(shot.startImageAssetId);
            if (existing && existing.source !== "frame") continue;
          }
          const panelId = outputIds.panelIds[i] ?? newId("asset", deps.clock);
          const panelKey = `assets/${job.ownerId.toLowerCase()}/${panelId.toLowerCase()}/original.png`;
          const storedPanel = await putObjectFile(deps.storage, panelKey, file, "image/png");
          let panelProbe: { width: number | null; height: number | null } = { width: null, height: null };
          try {
            panelProbe = await probeMedia(file);
          } catch {
            panelProbe = { width: null, height: null };
          }
          await deps.repository.saveAsset({
            id: panelId,
            ownerId: job.ownerId,
            kind: "image",
            source: "frame",
            storageKey: storedPanel.key,
            contentType: storedPanel.contentType,
            bytes: storedPanel.bytes,
            width: panelProbe.width,
            height: panelProbe.height,
            durationSec: null,
            posterKey: storedPanel.key,
            createdAt: iso(deps.clock.now()),
          });
          await deps.repository.updateShot(shot.id, {
            startFrom: "image",
            startImageAssetId: panelId,
            latestGenerationId: generationId,
            updatedAt: iso(deps.clock.now()),
          });
        }
      }
      // A Planner still is looked at before it is used. The free pixel check for a two-panel picture goes first: a picture
      // it catches is made again anyway, so the paid look is not spent on it. Then one cheap vision call asks the fixed questions.
      let split = false;
      if (((payload.shotPicture === "first" && payload.shotId) || (!payload.shotPicture && payload.check?.kind === "shot")) && firstOriginalPath) {
        try { const frame = await readStill(firstOriginalPath, { width: 320, signal }); split = frame ? panelSeam(frame) : false; } catch { if (signal.aborted) throw CANCELLED(); }
      }
      let checked: { faults: PictureFault[] | null; note?: string } | null = null;
      if (payload.check && firstOriginalPath && !split) {
        checked = await checkPicture({ job, picturePath: firstOriginalPath, kind: payload.check.kind, people: payload.check.people, ...(payload.check.changed?.length ? { changed: payload.check.changed.map((row) => row.look) } : {}), ...(payload.check.copies ? { copies: true } : {}), slots: bound.slots, projectId: payload.projectId, deps, heartbeat: (update) => ctx.heartbeat(update), sleep: deps.sleep ?? sleep, startedAt, signal });
      }
      const faults: PictureFault[] = [...(split ? [{ id: "split" as const, what: "" }] : []), ...(checked?.faults ?? [])];
      // A picture made in place of a faulty one is kept only when it is the better of the two.
      const keptEarlier = Boolean(payload.replaces && payload.priorFaults?.length && !keepRemake(payload.priorFaults, split || checked?.faults ? faults : null));
      const pictureCheck: ImageResult["check"] | undefined = payload.check || split || payload.priorFaults?.length ? { faults, ...(checked?.note ? { note: checked.note } : {}), ...(keptEarlier ? { kept: payload.replaces! } : {}) } : undefined;
      if (payload.shotId && payload.shotPicture && firstAsset) {
        // A take, not a video: the shot's video take stays as it was. A first picture is used only while the shot has none.
        const shot = await deps.repository.getShot(payload.shotId);
        if (shot && payload.shotPicture === "preview") await deps.repository.updateShot(shot.id, { previewAssetId: firstAsset, updatedAt: iso(deps.clock.now()) });
        // An end picture is where the shot lands; a model that takes a last frame ends on it.
        else if (shot && payload.shotPicture === "end") await deps.repository.updateShot(shot.id, { endImageAssetId: firstAsset, updatedAt: iso(deps.clock.now()) });
        // A blocked shot's set picture (the empty place) replaces whatever picture it had, and is remembered as its set picture:
        // only that one goes beside the layout.
        else if (shot && payload.shotPicture === "set") await deps.repository.updateShot(shot.id, { startFrom: "image", startImageAssetId: firstAsset, specPart: { setPicture: firstAsset }, updatedAt: iso(deps.clock.now()) });
        else if (shot && (shot.index === 0 || shot.cut === "hard") && (!shot.startImageAssetId || (payload.editSource && shot.startImageAssetId === payload.editSource.assetId) || (payload.replaces && shot.startImageAssetId === payload.replaces))) {
          // An improvement replaces the picture it was made from, while the shot still uses that one. Earlier versions stay in the shot's list.
          // The picture the shot ends up with carries a note while it still has faults: the remake's, or the earlier one's when that was kept.
          const used = keptEarlier ? payload.replaces! : firstAsset;
          const left = keptEarlier ? payload.priorFaults! : faults;
          await deps.repository.updateShot(shot.id, { startFrom: "image", startImageAssetId: used, specPart: { pictureNote: left.length ? { assetId: used, note: pictureFaultNote(left) } : null }, updatedAt: iso(deps.clock.now()) });
        }
      } else if (payload.shotId && payload.useAs === "first" && firstAsset) {
        const shot = await deps.repository.getShot(payload.shotId);
        if (shot) {
          await deps.repository.updateShot(shot.id, {
            startFrom: "image",
            startImageAssetId: firstAsset,
            latestGenerationId: generationId,
            updatedAt: iso(deps.clock.now()),
          });
        }
      } else if (payload.shotId) {
        const shot = await deps.repository.getShot(payload.shotId);
        if (shot) {
          await deps.repository.updateShot(shot.id, { latestGenerationId: generationId, updatedAt: iso(deps.clock.now()) });
        }
      }
      if (payload.avatarId && payload.viewLabels.length > 0) {
        await attachAvatarViews({
          repository: deps.repository,
          ownerId: job.ownerId,
          avatarId: payload.avatarId,
          viewLabels: payload.viewLabels,
          assetIds,
          clock: deps.clock,
        });
      }
      let likeness: number | null | undefined;
      if (payload.avatarId && payload.viewLabels.includes(AVATAR_SHEET_LABEL) && firstOriginalPath) {
        const avatar = await deps.repository.getAvatar(payload.avatarId);
        if (avatar && avatar.ownerId === job.ownerId && likenessApplies(avatar)) {
          try {
            likeness = await scoreAvatarLikeness({ job, sheetPath: firstOriginalPath, avatar, projectId: payload.projectId, deps, heartbeat: (update) => ctx.heartbeat(update), sleep: deps.sleep ?? sleep, startedAt, signal });
          } catch {
            if (signal.aborted) throw CANCELLED();
            likeness = null;
          }
        }
      }
      if (payload.stylePackId) {
        await attachStylePackImages({
          repository: deps.repository,
          ownerId: job.ownerId,
          stylePackId: payload.stylePackId,
          assetIds,
          clock: deps.clock,
        });
      }
      if (deps.settings.getAutoTagNewItems()) {
        const first = assetIds[0];
        if (first) {
          await enqueueTagJob({
            ownerId: job.ownerId,
            queue: deps.queue,
            assetId: first,
            assetIds,
            generationId,
            mediaKind: "image",
            groupId: job.groupId,
          });
        }
      }
      await beat({ progress: { fraction: 1, label: "Rendering", etaSec: null } });
      const paid = asCheckpoint((await deps.queue.get(job.id))?.checkpoint);
      const out: ImageResult = {
        referenceSnapshot,
        assetIds,
        generationId,
        providerJobId: paid.predictionId ?? "",
        artifactSha256: saved[0]?.sha256 ?? "",
        costMicroUsd: result.costMicroUsd,
        costSource: result.costSource,
        ...(semantics.note ? { note: semantics.note } : {}),
        ...(likeness !== undefined ? { likeness, likenessFloor: deps.settings.getQa().floor } : {}),
        ...(picked ? { pick: picked } : {}),
        ...(split ? { split: true } : {}),
        ...(pictureCheck ? { check: pictureCheck } : {}),
      };
      return out;
    } finally {
      await removeDir(tmp);
    }
  };
  return async (job: ClaimedJob, ctx: WorkerCtx, signal: AbortSignal) => {
    const rejected: string[] = [];
    for (;;) {
      const used: { id?: string } = {};
      try {
        return await attempt(job, ctx, signal, rejected, used);
      } catch (error) {
        const edit = (job.payload as { useAs?: string }).useAs === "edit";
        if (!(edit && error instanceof RiffError && error.code === "likeness_rejected")) {
          // No model is left that takes this picture and these words: the refusal is the model's safety check, not the face.
          if (edit && rejected.length > 0 && error instanceof RiffError && error.code === "invalid_input") {
            throw new RiffError("provider_rejected", "The safety checks of the models that take this edit refused it.", EDIT_REFUSED_HINT);
          }
          throw error;
        }
        if (!used.id || rejected.length >= EDIT_FALLBACKS || signal.aborted) {
          throw new RiffError("provider_rejected", "The model's safety check refused this change.", EDIT_REFUSED_HINT);
        }
        rejected.push(modelIdKey(used.id));
        const deps = getDeps();
        deps.log.append({ jobId: job.id, projectId: (job.payload as { projectId?: string | null }).projectId ?? null, actor: "runner", action: "note", detail: { message: `${used.id} refused this edit; trying the next model that takes it.` } });
        // The refused prediction is finished; the next model starts a new paid call.
        const prev = ((await deps.queue.get(job.id))?.checkpoint ?? {}) as Record<string, unknown>;
        await ctx.heartbeat({ checkpoint: { ...prev, predictionId: "", callId: null, urls: null, requestId: null, charged: false } });
      }
    }
  };
}
