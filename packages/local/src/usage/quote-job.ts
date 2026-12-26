import {
  askedSeconds, BRIDGE_SEC, combineEstimates, editUnits, remakeProblem, EDIT_OPS, EDIT_ROLE, encodeRolePick, invalidInput, isBlockedShot, parseModelOverride, parseRolePick, RECAST_TRIM_IN_EDITOR_HINT, recastLengthIssue, recastPick, withModelOverride,
  type Estimate, type EstimateJob, type ImagePayload, type Job, type JobQueue, type RecastPayload, type Repository, type Shot, type Storage, type VideoPayload, type VideoResult,
} from "@riff/core";
import { lastFrameNeeds } from "../vision/last-frame.js";
import { CARRY_FIX, carryingPick, carryProblem, modelFromFrame, UNKNOWN_TAKE } from "../jobs/edit-api.js";
import { readGenerateCaps } from "../jobs/generate-caps.js";
import { takeMadeOn } from "../jobs/improve-api.js";
import { reviewVideoInputs, type VideoInputReview } from "../jobs/input-review.js";
import { leftOutFor, routedRuns, shotRefusals } from "../jobs/plan-api.js";
import { castBehindPicture, projectReviewInputs } from "../jobs/project-inputs.js";
import { recastResolution, recastSourceLimits } from "../jobs/recast-length.js";
import { planAutoRoute } from "../jobs/route-auto.js";
import { projectShots } from "../jobs/sequence-api.js";
import { PLANNED_PICTURE, refreshShotRoutes, routeLines, routeRefusal, routesTogether } from "../jobs/shot-route.js";
import { chooseHdMode } from "../jobs/video-api.js";
import { nodeSha256 } from "../hash.js";
import { plannedPiecesFrom } from "../person-track/freeze.js";
import type { SecretBox } from "../secrets/secrets.js";
import { otherProviderFor, reachablePick } from "../settings/pick-provider.js";
import type { SettingsStore } from "../settings/settings-store.js";
import { estimateFromQuery } from "./estimate-job.js";

/** Whose work is priced, and what it is read and priced with. */
export type QuoteEnv = { ownerId: string; repository: Repository; queue: JobQueue; settings: SettingsStore; secrets: SecretBox; getStorage: () => Storage; dataDir: string };

/** What a price is asked for: a job's own inputs, or a film's shots by their ids. */
export type JobQuoteQuery = VideoInputReview & {
  kind: string;
  projectId?: string;
  prompt?: string;
  castIds?: string[];
  /** Create: the take is tied to the project (its place pictures and pinned cast go too). */
  useProject?: boolean;
  photoreal?: boolean;
  /** A Planner draft: the model its HD goes to (`spec.route.final`), as `provider:id`. */
  finalModel?: string;
  /** This job's own model pick; the quote follows it. */
  modelOverride?: unknown;
  imageTask?: string;
  jobId?: string | null;
  shotIds?: string[];
  durationSec: number;
  shots: number;
  durationsSec?: number[];
  count: number;
  packs: number;
  motionGuide: string;
  upscale: boolean;
  missing: boolean;
  hasReferences?: boolean;
  hasGuide?: boolean;
  hasAudio?: boolean;
  describe?: boolean;
  hdMode?: "rerender" | "upscale-draft";
  pickBest?: boolean;
  reviseScene?: boolean;
  planReview?: boolean;
  /** A plan: how many times it looks at pictures it was given. A one-step recast: how many shots of its clip are looked at. */
  looks?: number;
  pictureCheck?: boolean;
  lastFrameLook?: boolean;
  likeness?: boolean;
  op?: string;
  /** Seconds of a take (`jobId`) made again: whether they stop before its end or run to it. Priced on the model that made it. */
  remake?: "inside" | "to-end";
  /** A blocked shot: priced on the model the layout route picks, per shot at that model's minimum plus its request fee. */
  layout?: { durationSec: number; cuts: number[] };
  /** A voiceover's words in characters, for a voice billed by the character. */
  characters?: number;
  /** Planner drafts: the lengths of the shots that get extra takes. */
  takeShotsSec?: number[];
  /** A Planner shot's HD: made at a length its model takes, where that is not the shot's own. */
  fitLength?: boolean;
  /** Planner drafts: priced as they would be sent now. A shot with no picture yet is made from its words, not from one to come. */
  asItIs?: boolean;
  /** Planner drafts: every shot asked for in the same run, where only some of them are priced here. */
  madeWith?: readonly string[];
};

/**
 * How a take is made HD, decided as the job itself decides it (`chooseHdMode`): the draft is only enlarged, or it is made again
 * and then enlarged where its model stops short of 1080p. With no draft yet it is priced as made again, the dearer of the two.
 */
async function hdFinish(env: QuoteEnv, asked: JobQuoteQuery["hdMode"], draft: Job | null, review: Awaited<ReturnType<typeof reviewVideoInputs>>, roles: ReturnType<SettingsStore["getModelRoles"]>): Promise<Pick<JobQuoteQuery, "hdMode" | "upscale">> {
  const assetId = (draft?.result as VideoResult | null | undefined)?.assetId, frozen = draft?.payload as VideoPayload | undefined;
  const hdMode = !assetId || !frozen ? asked ?? "rerender"
    : await chooseHdMode({ requested: asked, draftAssetId: assetId, chunked: Boolean(plannedPiecesFrom(frozen, draft!.checkpoint).piecePlan), repository: env.repository, roles, secrets: env.secrets, photoreal: frozen.compile?.look?.photoreal, finalNative1080: review.nativeHd })
      // A finish that was asked for by name and cannot be done is refused when it is started, with its reason. Its price stands.
      .catch(() => asked ?? ("rerender" as const));
  return { hdMode, upscale: hdMode === "rerender" && review.needsUpscale };
}

/**
 * What a job costs before it runs, on the model and at the length and size it will really be made at. The screens and the
 * tools an AI app calls both ask here, so the price a person is shown is the one their app is held to.
 */
export async function quoteJob(env: QuoteEnv, query: JobQuoteQuery, verified?: Awaited<ReturnType<typeof reviewVideoInputs>>): Promise<Estimate> {
  const asked = env;
  // A picture made again is made as its take was: on that model, at that size, as many as it made.
  const again = query.kind === "image" && query.jobId ? await env.queue.get(query.jobId) : null;
  if (again?.ownerId === env.ownerId && again.kind === "image") {
    const p = again.payload as ImagePayload;
    query = { ...query, modelOverride: query.modelOverride ?? p.modelOverride, resolution: query.resolution ?? p.resolution, count: p.n ?? query.count, imageTask: query.imageTask ?? (p.useAs === "edit" ? "edit" : undefined), hasReferences: query.hasReferences || Boolean(p.references?.length) };
  }
  // Part of a take is made again by the model that made it, at the shortest length it makes that holds those seconds.
  if (query.kind === "edit" && query.remake) {
    const take = query.jobId ? await env.queue.get(query.jobId) : null, madeOn = take?.ownerId === env.ownerId ? await takeMadeOn(env.queue, take) : null;
    const remade = madeOn && await modelFromFrame(madeOn, env.secrets);
    const stuck = !remade ? UNKNOWN_TAKE : remade.schema && remakeProblem(remade.schema, query.remake === "inside");
    if (!remade || stuck) return { oneTake: null, upTo: null, lines: [], reviewError: [stuck!.message, stuck!.hint].join(" ") };
    const { pick, schema } = remade;
    query = { ...query, jobId: null, modelOverride: { provider: pick.provider, id: pick.id }, durationSec: editUnits({ op: "fix", seconds: null, durationSec: askedSeconds(schema, query.durationSec) ?? query.durationSec }) };
  }
  const video = ["video", "reshoot", "hd", "recast", "recast-hd"].includes(query.kind);
  const role = query.kind === "hd" || query.kind === "recast-hd" ? "videoFinal" : "videoPreview";
  let ownPick = query.kind === "recast" || query.kind === "recast-hd" ? null : parseModelOverride(query.modelOverride);
  // An edit its own model cannot do is priced on the one it goes to.
  const editOp = query.kind === "edit" ? EDIT_OPS.find((op) => op === query.op) ?? "fix" : null, editRole = editOp && EDIT_ROLE[editOp];
  const carry = editOp && await carryingPick(env, editOp);
  ownPick ??= carry?.pick ?? null;
  if (editOp === "extend" || editOp === "bridge") {
    // What is added to a clip is priced by its own length, on a model that can add to one. One that cannot says so here.
    const set = ownPick ?? parseRolePick(env.settings.getModelRoles()[EDIT_ROLE[editOp]] ?? ""), schema = set && (await modelFromFrame(set, env.secrets)).schema;
    const cannot = set && schema && carryProblem(set.id, schema, editOp);
    if (cannot) return { oneTake: null, upTo: null, lines: [], reviewError: `${cannot} ${CARRY_FIX}` };
    if (editOp === "bridge") query = { ...query, durationSec: askedSeconds(schema, BRIDGE_SEC) ?? BRIDGE_SEC };
  }
  // A picked model is priced where it runs, as the job will be: on its own provider, or on the other while that one is down.
  const pickRole = video ? role : carry?.role ?? editRole ?? (query.imageTask === "edit" ? "imageEdit" : "image");
  ownPick = reachablePick(env.settings, pickRole, ownPick) as typeof ownPick;
  const there = otherProviderFor(env.settings, pickRole, ownPick);
  if (there) env = { ...env, settings: env.settings.onProvider(there) };
  const settingsRoles = env.settings.getModelRoles();
  if (query.projectId && !query.jobId && !query.shotIds?.length && ["video", "image"].includes(query.kind)) {
    const caps = await readGenerateCaps({ settings: env.settings, secrets: env.secrets, ...(ownPick ? query.kind === "video" ? { videoPick: encodeRolePick(ownPick.provider, ownPick.id) } : query.imageTask === "edit" ? { imageEditPick: encodeRolePick(ownPick.provider, ownPick.id) } : { imagePick: encodeRolePick(ownPick.provider, ownPick.id) } : {}) });
    const take: Parameters<typeof projectReviewInputs>[0] = { repository: env.repository, ownerId: env.ownerId, projectId: query.projectId, text: query.prompt ?? "", references: query.references ?? [], scope: query.useProject ? "tied" : "own", cap: query.kind === "video" ? caps.videoReferenceMax : query.imageTask === "edit" ? caps.imageEditReferenceMax : caps.imageReferenceMax, selectedIds: query.castIds, startImageAssetId: query.startImageAssetId };
    const references = await projectReviewInputs(take);
    query = { ...query, references, hasReferences: references.length > 0 || await castBehindPicture(take) };
  }
  // In auto mode a new draft is priced on the model the router would pick, so the quote matches what runs.
  if (!ownPick && (query.kind === "video" || query.kind === "reshoot") && !query.jobId && !query.shotIds?.length && env.settings.getRoutingMode() === "auto") {
    const planned = await planAutoRoute({ body: { references: query.references, durationSec: query.durationSec, startImageAssetId: query.startImageAssetId, generateAudio: query.hasAudio === true, photoreal: query.photoreal }, roles: settingsRoles, secrets: env.secrets, dataDir: env.dataDir });
    if (planned && "decision" in planned) ownPick = planned.override;
  }
  // A blocked shot is always priced on the model its own route picks, whatever the routing mode.
  let layoutNote: string | null = null;
  if (!ownPick && query.layout && (query.kind === "video" || query.kind === "reshoot") && !query.jobId && !query.shotIds?.length) {
    const planned = await planAutoRoute({ body: { references: query.references, durationSec: query.layout.durationSec, generateAudio: query.hasAudio === true, photoreal: query.photoreal, layoutClip: query.layout }, roles: settingsRoles, secrets: env.secrets, dataDir: env.dataDir });
    if (!planned || !("decision" in planned)) return { oneTake: null, upTo: null, lines: [], reviewError: "No available model takes a layout clip for this shot. Add a key for a model that takes a guide video, or turn blocking off." };
    ownPick = planned.override; layoutNote = planned.note;
  }
  const imageRole = query.imageTask === "edit" ? "imageEdit" : "image";
  const picked = withModelOverride(settingsRoles, video ? role : editRole ?? imageRole, ownPick);
  // A Planner draft's "up to" counts its HD on the model the shot is finished on, not the default one.
  const roles = role === "videoPreview" && query.finalModel ? { ...picked, videoFinal: query.finalModel } : picked;
  if (!video || !roles[role]) {
    if (query.kind === "image") {
      const caps = await readGenerateCaps({ settings: env.settings, secrets: env.secrets, ...(ownPick ? (imageRole === "imageEdit" ? { imageEditPick: roles.imageEdit } : { imagePick: roles.image }) : {}) });
      const output = query.imageTask === "edit" ? caps.outputs.imageEdit : caps.outputs.image;
      // Priced at the size that will be asked for: the person's choice, else this model's default size.
      const resolution = query.resolution ?? (output.status === "ready" ? output.defaultResolution : "model default");
      const estimate = await estimateFromQuery({ dataDir: env.dataDir, settings: env.settings, query: { ...query, resolution, hasReferences: query.hasReferences || Boolean(query.references?.length) }, roles: { ...roles, image: encodeRolePick(output.model.provider, output.model.version ? `${output.model.id}:${output.model.version}` : output.model.id) } });
      return { ...estimate, review: { output, model: output.model.id, aspectRatio: query.aspectRatio ?? "16:9", resolution, durationSec: 0, faceNote: null, settingsNote: null } };
    }
    return estimateFromQuery({ dataDir: env.dataDir, settings: env.settings, query, ...(editRole && ownPick ? { roles } : {}) });
  }
  if (query.shotIds?.length) {
    const quotes: Estimate[] = [], shotSec: Record<string, number> = {};
    // A Planner draft is priced on the model each shot is really routed to, at the length that model makes. A shot no model
    // can make is named, with its fix, and left out of the sum; it no longer takes the whole price with it.
    const drafts = query.kind === "video", together = query.madeWith ?? query.shotIds;
    const firstShot = drafts ? await env.repository.getShot(query.shotIds[0]!) : null;
    const runs = firstShot ? await routedRuns(env.repository, firstShot.projectId, env.dataDir) : [];
    const refusals = drafts ? await shotRefusals(env.queue, env.ownerId) : null;
    const routing = firstShot ? await refreshShotRoutes({ sending: true, settings: env.settings, secrets: env.secrets, repository: env.repository, storage: env.getStorage(), dataDir: env.dataDir, ownerId: env.ownerId, projectId: firstShot.projectId, only: together, runs }) : null;
    const elsewhere = routing && !ownPick ? await routesTogether({ settings: env.settings, secrets: env.secrets, repository: env.repository, storage: env.getStorage(), dataDir: env.dataDir, ownerId: env.ownerId }, { routing, only: together, asItIs: query.asItIs, refused: refusals }) : null;
    const refused = (routing ? routeRefusal(routing, query.shotIds) : null) ?? query.shotIds.map((id) => elsewhere?.get(id)?.problem).find(Boolean) ?? null;
    const unmakeable = new Set([...(routing?.problems.map(row => row.shotId) ?? []), ...[...elsewhere ?? []].flatMap(([id, row]) => (row.problem ? [id] : []))]);
    // Several drafts of a shot at once: each shot's price holds its own extra ones. A shot the next one carries on from gets none,
    // and nor does one asked for by itself: they are made for a run of the whole film, and where a chosen run ends.
    const everyShot = firstShot ? await projectShots(env.repository, firstShot.projectId) : [], film = query.takeShotsSec?.length ? everyShot : [];
    const carriesOn = (shot: Shot | undefined) => Boolean(shot && shot.index > 0 && shot.cut === "continue"), inRun = (shot: Shot) => together.length === film.length || (carriesOn(shot) && together.includes(film[shot.index - 1]!.id));
    const extraSec = (shot: Shot, seconds: number) => (film.length && !carriesOn(film[shot.index + 1]) && inRun(shot) ? [seconds] : undefined);
    for (const id of query.shotIds) {
      const shot = await env.repository.getShot(id);
      const project = shot ? await env.repository.getProject(shot.projectId) : null;
      if (!shot || project?.ownerId !== env.ownerId) throw invalidInput("That shot was not found.", "Reload the page.");
      // A shot made inside an earlier shot's clip (several blocked shots as one) is paid for there, at the run's length.
      if (unmakeable.has(id) || (drafts && shot.spec?.route?.joined)) continue;
      const generation = shot.latestGenerationId ? await env.repository.getGeneration(shot.latestGenerationId) : null;
      const sent = elsewhere?.get(id), route = !drafts || ownPick ? undefined : sent ? { ...shot.spec?.route, model: sent.model, madeSec: sent.durationSec } : shot.spec?.route;
      // HD of a shot with no draft yet is priced on the model its HD goes to; once there is a draft, on what that draft froze.
      const hdModel = query.kind === "hd" && !ownPick && !generation ? shot.spec?.route?.final?.model : undefined;
      const routed = route?.model ? parseRolePick(route.model) : hdModel ? parseRolePick(hdModel) : null;
      const durationSec = route?.madeSec || shot.durationSec;
      // A layout clip is billed for its cuts too, the whole of a run's where several shots are one clip.
      const leftOut = refusals ? leftOutFor(refusals, shot, project.world) : [];
      const layout = !drafts || !isBlockedShot(shot) ? undefined : runs.find((run) => run.shotIds[0] === id) ?? shot.spec!.scene!;
      // A clip the next one of this run is made from has its last frame looked at first.
      const after = drafts ? everyShot[shot.index + 1] : undefined, lastFrameLook = Boolean(after && together.includes(after.id) && await lastFrameNeeds(env, after, shot, project));
      const quote = await quoteJob(asked, { ...query, shotIds: undefined, lastFrameLook, shots: 1, durationsSec: undefined, durationSec, takeShotsSec: extraSec(shot, durationSec), references: shot.references,
        ...(routed ? { modelOverride: { provider: routed.provider, id: routed.id } } : {}),
        startImageAssetId: shot.startImageAssetId ?? (routed && !isBlockedShot(shot) && !(query.asItIs && (shot.index === 0 || shot.cut !== "continue")) ? PLANNED_PICTURE : null), jobId: query.kind === "hd" ? generation?.jobId : undefined,
        ...(query.kind === "hd" && !isBlockedShot(shot) ? { fitLength: true } : {}),
        // The route has already settled what this shot is made on. Asked again without its frames, a model that takes no pictures
        // of people was passed over for its cast, and the shot was priced on another model than the one it was made on.
        ...(routed && !isBlockedShot(shot) ? { framesShowCast: true } : {}), ...(route?.final?.model ? { finalModel: route.final.model } : {}),
        ...(layout ? { layout: { durationSec: layout.durationSec, cuts: [...(layout.cuts ?? [])] } } : {}), ...(leftOut.length ? { rejectedFaceModels: leftOut } : {}) });
      quotes.push(quote);
      shotSec[id] = quote.review?.durationSec ?? durationSec;
    }
    const lines = routing ? routeLines(routing) : [];
    return { ...combineEstimates(quotes), shotSec, ...(lines.length ? { routeLines: lines } : {}), ...(refused ? { reviewError: `${refused.message} ${refused.fix}` } : {}) };
  }
  const owned = query.jobId ? await env.queue.get(query.jobId) : null;
  if (query.jobId && (!owned || owned.ownerId !== env.ownerId)) throw invalidInput("That clip was not found.", "Reload the page.");
  const frozen = owned?.payload as VideoPayload | RecastPayload | undefined;
  const planned = frozen ? plannedPiecesFrom(frozen, owned?.checkpoint) : { piecePlan: undefined, identityMap: undefined, seed: null };
  const redo = owned?.status === "failed" && Boolean(planned.piecePlan) && query.kind !== "hd" && query.kind !== "recast-hd";
  const sourceId = query.sourceAssetId ?? query.motionGuideAssetId ?? (frozen && "sourceAssetId" in frozen ? frozen.sourceAssetId : undefined)
    ?? (frozen && "motionGuide" in frozen && frozen.motionGuide && typeof frozen.motionGuide === "object" ? frozen.motionGuide.clipAssetId : undefined);
  const source = sourceId ? await env.repository.getAsset(sourceId) : null;
  const recastEstimate = query.kind === "recast" || query.kind === "recast-hd";
  // Recast follows its own model's lengths, source and output alike (`recastLengthLimits`). Other video follows each model's
  // documented lengths, checked where the job is made.
  const durationSec = (recastEstimate && source && source.ownerId === env.ownerId && source.durationSec) || frozen?.durationSec || query.durationSec;
  const recastSetting = env.settings.getRecast().videoModel, recastQuality = query.kind === "recast-hd" ? "final" as const : "draft" as const;
  const recastStarted = recastEstimate && frozen && "faceModel" in frozen ? frozen.faceModel ?? null : null;
  // Only a length that is known is checked: a price asked before any clip is chosen has none.
  if (recastEstimate && ((source && source.ownerId === env.ownerId) || frozen)) {
    const limits = await recastSourceLimits({ settings: env.settings, secrets: env.secrets, pick: recastStarted ?? recastPick({ setting: recastSetting, quality: recastQuality }) });
    const issue = recastLengthIssue(durationSec, limits);
    if (issue) throw invalidInput(issue.message, issue.kind === "short" ? issue.hint : RECAST_TRIM_IN_EDITOR_HINT);
  }
  if (!recastEstimate && !redo) {
    const input = { ...query, ...(frozen ?? {}), quality: role === "videoFinal" ? "final" : "draft", model: undefined,
      faceModel: undefined, durationSec, aspectRatio: frozen && "aspectRatio" in frozen ? frozen.aspectRatio : query.aspectRatio,
      resolution: role === "videoFinal" ? undefined : frozen?.resolution ?? query.resolution,
      rejectedFaceModels: query.rejectedFaceModels ?? frozen?.rejectedFaceModels };
    // A take made on its own pick, or by the router, is finished and re-shot on that same pick.
    const frozenVideo = frozen as { modelOverride?: unknown; routed?: { final?: unknown } } | undefined;
    const frozenPick = parseModelOverride(query.kind === "hd" && frozenVideo?.routed?.final ? frozenVideo.routed.final : frozenVideo?.modelOverride);
    if (!ownPick && otherProviderFor(env.settings, role, reachablePick(env.settings, role, frozenPick))) return quoteJob(asked, { ...query, modelOverride: frozenPick }, verified);
    const reviewRoles = ownPick ? roles : withModelOverride(roles, role, frozenPick);
    const review = verified ?? await reviewVideoInputs({ input, fitLength: query.fitLength === true, inspectMedia: false, roles: reviewRoles, repository: env.repository, storage: env.getStorage(), dataDir: env.dataDir, ownerId: env.ownerId, getKey: kind => env.secrets.getText(kind), roster: env.settings.getModelRoster() });
    const finish = query.kind === "hd" ? await hdFinish(env, query.hdMode, owned, review, reviewRoles) : {}, enlarged = "hdMode" in finish && finish.hdMode === "upscale-draft";
    // A take that was made from a layout clip sends it again, in HD too.
    const scene = (frozen as VideoPayload | undefined)?.layout?.sceneSpec, layout = enlarged ? undefined : query.layout ?? (scene ? { durationSec: scene.durationSec, cuts: [...(scene.cuts ?? [])] } : undefined);
    const estimate = await estimateFromQuery({ dataDir: env.dataDir, settings: env.settings,
      roles: { ...roles, [role]: encodeRolePick(review.provider, review.version ? `${review.model}:${review.version}` : review.model) },
      // The draft is enlarged as long as it is.
      query: { ...query, ...finish, layout, durationSec: layout?.durationSec ?? (enlarged ? durationSec : review.durationSec), resolution: review.resolution, modelRates: { id: review.model, rates: review.rates },
        hasReferences: Boolean(input.references?.length) || query.hasReferences, hasGuide: Boolean(sourceId) || query.hasGuide, hasFrames: Boolean(input.startImageAssetId || input.lastImageAssetId),
        hasAudio: frozen && "generateAudio" in frozen ? frozen.generateAudio : query.hasAudio } });
    const hash = nodeSha256();
    hash.update(new TextEncoder().encode(JSON.stringify([review.provider, review.model, review.version, review.durationSec, review.aspectRatio, review.resolution, estimate.oneTake, estimate.upTo, estimate.lines, estimate.unknownReasons])));
    return { ...estimate, reviewKey: hash.digestHex(), review: { output: review.output, model: review.model, durationSec: review.durationSec, aspectRatio: review.aspectRatio, resolution: review.resolution, faceNote: review.faceNote ?? layoutNote, settingsNote: review.settingsNote } };
  }
  // A take is priced at its own size. HD made from a draft is not that draft: it is made at the size its model makes HD.
  const own = query.kind === "recast-hd" && frozen?.quality !== "final" ? undefined : frozen?.resolution;
  const resolution = own && own !== "model default" ? own
    : (recastEstimate ? await recastResolution({ settings: env.settings, secrets: env.secrets, pick: recastPick({ setting: recastSetting, started: recastStarted, quality: recastQuality }), quality: recastQuality }) : null)
      ?? (role === "videoFinal" ? "1080p" : "480p");
  const checkpoint = (owned?.checkpoint as { videoPieces?: { pieces: Record<string, { checked?: boolean; paid?: { charged?: boolean }; retryMode?: string }> } } | null)?.videoPieces;
  let pieceCalls: EstimateJob["pieceCalls"];
  if (redo && planned.piecePlan) {
    pieceCalls = planned.piecePlan.pieces.filter(piece => !checkpoint?.pieces[String(piece.index)]?.checked).filter(piece => !checkpoint?.pieces[String(piece.index)]?.paid?.charged || checkpoint.pieces[String(piece.index)]?.retryMode === "redo").map(piece => ({ durationSec: piece.callSec, inputDurationSec: source && source.ownerId === env.ownerId ? piece.durationSec : 0, billsInput: Boolean(source && source.ownerId === env.ownerId) }));
  }
  const estimate = await estimateFromQuery({
    dataDir: env.dataDir,
    settings: env.settings,
    // A Recast take already started is priced on its own model, not the one Settings name now.
    recastStarted: (frozen as { faceModel?: { provider: string; id: string } } | undefined)?.faceModel ?? null,
    query: {
      ...query,
      durationSec,
      resolution,
      chunked: Boolean(redo && planned.piecePlan),
      pieceCalls,
      hasReferences: query.hasReferences || Boolean(query.references?.length),
      // A start or end picture is a picture, not a clip: only a source clip can be billed by the second as input.
      hasGuide: query.hasGuide || Boolean(query.sourceAssetId || sourceId),
      hasFrames: Boolean(query.startImageAssetId || query.lastImageAssetId),
      ...(redo && frozen?.quality === "final" ? { kind: owned?.kind === "recast" ? "recast-hd" : "hd", upscale: true } : {}),
    },
  });
  const pick = parseRolePick(roles[role]);
  return {
    ...estimate,
    review: {
      model: frozen?.faceModel?.id ?? pick?.id ?? "",
      durationSec,
      aspectRatio: frozen && "aspectRatio" in frozen ? frozen.aspectRatio : "16:9",
      resolution,
      faceNote: frozen?.faceNote ?? null,
      settingsNote: null,
    },
  };
}
