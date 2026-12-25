import { freezeLongVideoIdentity, plannedPiecesFrom, stableJobSeed } from "../person-track/freeze.js";
import { freezePiecePlan } from "../person-track/cuts.js";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { styleProfile, recastLengthLimits, recastPick, recastModelName, recastUsesLine, runningProviderNames, outputCapabilities, requireNativeOutput, invalidInput, assertVideoModel, encodeRolePick, recastAspectFromSize, videoInputSecondsBilled, hasPhotorealFace, hasVeoReferenceImages, modelIdKey, resolveVideoModel, pickResolutions, loadRoleModel, resolveRole, videoSettingsForModel, rosterModels, type ModelRoster, type ProviderKind, type ModelRole, type ReferenceUse, type Repository, type Storage } from "@riff/core";
import { clientForRole } from "../provider/for-role.js";
import { assertRecastSourceLength } from "./recast-length.js";
import { freezeReferenceUses } from "./library-api.js";
import { mediaHaveFaces } from "../face-track/inputs.js";

export type VideoInputReview = {
  recast?: boolean;
  hasPhotorealFace?: boolean;
  motionGuideAssetId?: string | null;
  quality?: string;
  model?: string;
  stylePresetId?: string | null;
  references?: ReferenceUse[];
  startImageAssetId?: string | null;
  lastImageAssetId?: string | null;
  /** A planned shot whose frames show everyone in it: its cast pictures do not rule out a model that takes none. */
  framesShowCast?: boolean;
  sourceAssetId?: string | null;
  durationSec?: number;
  resolution?: string;
  aspectRatio?: string;
  rejectedFaceModels?: string[];
  motionGuide?: { clipAssetId: string } | string | null;
  faceModel?: import("@riff/core").RolePick;
  /** Recast: the model Settings name for a new take. A take that has a Recast model keeps it. */
  recastModel?: import("@riff/core").RecastModelKey;
};

/** Local media checks and the shared route run before a paid job is queued. */
export async function reviewVideoInputs(opts: {
  input: VideoInputReview;
  allowSplit?: boolean;
  /** A Planner shot: choose the model by its inputs, then fit the length to that model (the Editor trims the clip to the shot). */
  fitLength?: boolean;
  inspectMedia?: boolean;
  strictOutput?: boolean;
  roles: Record<ModelRole, string>;
  repository: Repository;
  storage: Storage;
  dataDir: string;
  ownerId?: string;
  getKey?: (kind: ProviderKind) => string | null;
  /** The service's own list of models, where it has one: a take its model cannot make moves only to another on it. */
  roster?: ModelRoster | null;
}) {
  const input = opts.input;
  const guideId = input.motionGuideAssetId ?? (typeof input.motionGuide === "object" ? input.motionGuide?.clipAssetId : undefined);
  const role = input.quality === "final" ? "videoFinal" : "videoPreview";
  const pick = resolveRole(opts.roles, role);
  // A drawn film's cast pictures and start pictures are drawn in its style, so they are not looked at for real faces.
  const drawnCast = !styleProfile(input.stylePresetId).realFaces;
  let faces = input.hasPhotorealFace === true || hasPhotorealFace(input.references ?? [], input.stylePresetId) || (!drawnCast && Boolean(input.rejectedFaceModels?.length));
  if (!faces && !drawnCast && opts.inspectMedia !== false) {
    const tmp = await mkdtemp(join(tmpdir(), "riff-input-review-"));
    try {
      faces = await mediaHaveFaces({ ...opts, assetIds: [input.startImageAssetId, input.lastImageAssetId, input.sourceAssetId, guideId], tmp });
    } finally { await rm(tmp, { recursive: true, force: true }); }
  }
  // Recast runs on the model it started on, else the one Settings name, for this quality (draft or HD); never a role's pick.
  const initial = input.recast ? recastPick({ setting: input.recastModel, started: input.faceModel, quality: input.quality === "final" ? "final" : "draft" }) : input.faceModel ?? { ...pick, ...(input.model ? { id: modelIdKey(input.model) } : {}) };
  if (input.recast && input.rejectedFaceModels?.includes(initial.id)) throw invalidInput(`${recastModelName(runningProviderNames(), initial)} could not accept this take.`, "Change the inputs before reshooting. Recast does not switch to another video model on its own.");
  const { client } = clientForRole({ roles: { ...opts.roles, [role]: encodeRolePick(initial.provider, initial.version ? `${initial.id}:${initial.version}` : initial.id) }, role, getKey: opts.getKey ?? (() => null) });
  const current = await loadRoleModel(client, initial);
  const references = await freezeReferenceUses({ repository: opts.repository, uses: input.references ?? [], cap: 10000 });
  const identity = references.filter(use => !use.source.id.startsWith("builtin-style:")).map((use, i) => ({ ...use, url: `https://input.invalid/reference-${i}` }));
  const sources = [];
  for (const id of new Set([input.sourceAssetId, guideId].filter((id): id is string => Boolean(id)))) {
    const asset = await opts.repository.getAsset(id);
    if (!asset || (opts.ownerId && asset.ownerId !== opts.ownerId)) throw new Error("The source clip was not found.");
    // Recast's source follows its own model's lengths (`recastLengthLimits`). Other clips are checked against the model's own window below.
    if (input.recast && id === input.sourceAssetId) assertRecastSourceLength({ durationSec: asset.durationSec, limits: recastLengthLimits(current.caps.sourceClip, initial) });
    sources.push({ durationSec: asset.durationSec ?? input.durationSec ?? 4, bytes: asset.bytes, width: input.recast ? null : asset.width, height: input.recast ? null : asset.height });
  }
  const need = { allowSplit: opts.allowSplit, requireSeed: input.recast !== true, quality: input.quality === "final" ? "final" as const : "draft" as const, resolution: input.resolution, durationSec: input.durationSec, sources,
    visual: { identity, hasPhotorealFace: faces, ...(drawnCast ? { drawnCast } : {}), ...(input.framesShowCast ? { framesShowCast: true } : {}), ...(input.startImageAssetId ? { startUrl: "https://input.invalid/start" } : {}), ...(input.lastImageAssetId ? { lastUrl: "https://input.invalid/end" } : {}), ...(input.sourceAssetId && input.recast !== true ? { sourceUrl: "https://input.invalid/source" } : {}), ...(input.recast === true ? { guideUrl: "https://input.invalid/guide" } : {}), ...(guideId && input.recast !== true ? { guideUrl: "https://input.invalid/guide" } : {}) } };
  const route = input.recast
    ? (assertVideoModel(current, initial, need, `${recastUsesLine(runningProviderNames(), initial)}Change the source clip or cast inputs before trying again.`), { pick: initial, model: current, note: recastUsesLine(runningProviderNames(), initial).trim() })
    : await resolveVideoModel({ client, pick: initial, model: current, need, rejectedIds: input.rejectedFaceModels, fitLength: opts.fitLength === true, offered: rosterModels(opts.roster, role) });
  const fittedSec = "durationSec" in route && opts.fitLength ? route.durationSec : undefined;
  const model = route.model;
  const picks = pickResolutions(model.caps);
  const resolution = input.resolution && model.caps.resolutions.includes(input.resolution) ? input.resolution : input.quality === "final" ? picks.finalResolution : picks.draftResolution;
  const desiredDuration = input.recast && sources.length ? Math.max(...sources.map(source => source.durationSec)) : fittedSec ?? input.durationSec ?? model.caps.output.min ?? model.caps.output.durations[0] ?? 4;
  const output = outputCapabilities(model.schema, route.pick, "video");
  // A format the person chose is about the picture's shape. A model that sets its own size has no size to refuse, so only one that lists sizes is held to them.
  if (opts.strictOutput && !input.recast) requireNativeOutput(output, { durationSec: desiredDuration, resolution: model.caps.resolutions.length ? input.resolution ?? resolution : "model default", aspectRatio: input.aspectRatio ?? recastAspectFromSize(sources[0]?.width, sources[0]?.height) }, hasVeoReferenceImages(input), Boolean(input.startImageAssetId || input.lastImageAssetId));
  const long = opts.allowSplit && ((model.caps.output.max !== null && desiredDuration > model.caps.output.max) || sources.some(source => source.durationSec > Math.min(model.caps.sourceClip.max ?? Infinity, model.caps.sourceClip.totalMax ?? Infinity, model.caps.output.max ?? Infinity)));
  const settings = videoSettingsForModel(route.pick.id, { durationSec: long ? Math.min(desiredDuration, model.caps.output.max ?? Infinity) : desiredDuration, resolution, aspectRatio: input.aspectRatio ?? recastAspectFromSize(sources[0]?.width, sources[0]?.height) }, hasVeoReferenceImages(input), model.schema);
  return { output, rates: model.rates, needsUpscale: picks.needsUpscale, nativeHd: picks.finalResolution === "1080p", billsInput: videoInputSecondsBilled(model.schema), ...settings, ...((long || input.recast) ? { durationSec: Math.max(desiredDuration, ...sources.map(source => source.durationSec)) } : {}), limits: model.caps, model: route.pick.id, provider: route.pick.provider, version: route.pick.version, hasFaces: faces, faceNote: route.note, routeReason: "reason" in route ? route.reason : null, requested: initial.id, settingsNote: settings.note };
}

export async function reviewVideoPiecePlan(opts: Parameters<typeof reviewVideoInputs>[0] & { savedMap?: import("@riff/core").IdentityMap }) {
  const review = await reviewVideoInputs({ ...opts, allowSplit: opts.input.recast === true });
  if (!opts.input.recast) return { ...review, identityMap: undefined as import("@riff/core").IdentityMap | undefined, piecePlan: undefined as import("@riff/core").VideoPieces | undefined };
  const sourceAssetId = opts.input.sourceAssetId ?? opts.input.motionGuideAssetId ?? (typeof opts.input.motionGuide === "object" ? opts.input.motionGuide?.clipAssetId : undefined);
  const map = await freezeLongVideoIdentity({ repository: opts.repository, storage: opts.storage, dataDir: opts.dataDir, ownerId: opts.ownerId ?? "", durationSec: review.durationSec, references: opts.input.references ?? [], sourceAssetId, limits: review.limits, saved: opts.savedMap, recast: opts.input.recast === true });
  if (!map) return { ...review, identityMap: undefined as import("@riff/core").IdentityMap | undefined, piecePlan: undefined as import("@riff/core").VideoPieces | undefined };
  const selected = map.analysis.persons.some(person => person.embeddings.length > 0) && !review.hasFaces ? await reviewVideoInputs({ ...opts, input: { ...opts.input, faceModel: { provider: review.provider, id: review.model, version: review.version }, hasPhotorealFace: true }, allowSplit: opts.input.recast === true }) : review;
  return { ...selected, identityMap: map, piecePlan: await freezePiecePlan({ recast: opts.input.recast, map, caps: selected.limits, durationSec: selected.durationSec, references: opts.input.references ?? [], repository: opts.repository, storage: opts.storage, dataDir: opts.dataDir }) };
}

export async function bindQueuedVideoPieces<T extends {
  piecePlan?: import("@riff/core").VideoPieces;
  identityMap?: import("@riff/core").IdentityMap;
  seed?: number | null;
  durationSec: number;
  resolution?: string;
  faceNote?: string | null;
  faceModel?: import("@riff/core").RolePick;
  referenceSnapshot?: import("@riff/core").ReferenceSnapshot;
}>(opts: Parameters<typeof reviewVideoPiecePlan>[0] & { payload: T; checkpoint?: unknown; seed?: number; jobId?: string }): Promise<T> {
  const existing = plannedPiecesFrom(opts.payload, opts.checkpoint);
  const seed = opts.payload.seed ?? existing.seed ?? opts.seed ?? (opts.jobId ? stableJobSeed(opts.jobId) : null);
  if (existing.piecePlan && existing.identityMap) return { ...opts.payload, piecePlan: existing.piecePlan, identityMap: existing.identityMap, seed };
  const planned = await reviewVideoPiecePlan({ ...opts, savedMap: opts.savedMap ?? existing.identityMap });
  const faceModel = { provider: planned.provider, id: planned.model, version: planned.version ?? null };
  const faceNote = planned.faceNote ?? opts.payload.faceNote ?? null;
  if (!planned.piecePlan || !planned.identityMap) {
    return { ...opts.payload, durationSec: planned.durationSec, resolution: planned.resolution, faceNote, faceModel, seed };
  }
  return { ...opts.payload, piecePlan: planned.piecePlan, identityMap: planned.identityMap, durationSec: planned.durationSec, resolution: planned.resolution, faceNote, faceModel, seed };
}
