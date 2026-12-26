import { offeredPictureEndpoint } from "../provider/picture-endpoint.js";
import {
  inputPictureRateListed,
  inputVideoRateListed,
  RECAST_MODELS,
  EDIT_OPS,
  IDEA_PASSES,
  EDIT_ROLE,
  recastPick,
  encodeRolePick,
  createProviderClient,
  cutoutPickIn,
  type ModelRoster,
  estimate,
  listedRateFromRaw,
  liveProviderAllowed,
  parseRolePick,
  pickResolutions,
  layoutBilledSeconds,
  type Estimate,
  type EstimateJob,
  type EstimateSettings,
  type ProviderClient,
  type RateTable,
  FAL_SCHEMA_SNAPSHOT,
  REPLICATE_SCHEMA_SNAPSHOT,
  pricedImageSize,
  sizeTierEdge,
} from "@riff/core";
import type { SettingsStore } from "../settings/settings-store.js";
import { loadRates, ratesForPicks } from "./rates-cache.js";
import { loadRoutingPolicy } from "../settings/routing-policy.js";

export type EstimateQuery = {
  kind: string;
  chunked?: boolean;
  pieceCalls?: import("@riff/core").EstimateJob["pieceCalls"];
  modelRates?: { id: string; rates: Record<string, string> };
  resolution?: string;
  durationSec: number;
  /** An edit's clip, in seconds, where `durationSec` is something else (Extend's seconds added). */
  clipSec?: number;
  shots: number;
  durationsSec?: number[];
  count: number;
  /** A voiceover's words in characters, all lines together, for a voice billed by the character. */
  characters?: number;
  packs: number;
  motionGuide: string;
  upscale: boolean;
  missing: boolean;
  hasReferences?: boolean;
  hasGuide?: boolean;
  /** A start or end picture goes with the request. */
  hasFrames?: boolean;
  hasAudio?: boolean;
  describe?: boolean;
  /** Stills: two are made and one vision check picks the better. */
  pickBest?: boolean;
  /** Blocked shot draft with the look-and-revise pass: up to two vision calls after the plan call. */
  reviseScene?: boolean;
  /** A Planner plan, which is reviewed after planning unless the review is switched off. */
  planReview?: boolean;
  /** A plan: how many times it looks at pictures it was given. A one-step recast: how many shots of its clip are looked at. */
  looks?: number;
  /** Planner pictures, each looked at once after it is made unless the check is switched off. */
  pictureCheck?: boolean;
  /** A clip the next shot is made from: its last frame is looked at once, for somebody in it. */
  lastFrameLook?: boolean;
  /** Avatar sheet: one cheap check compares the sheet with the source photo. */
  likeness?: boolean;
  /** HD only: "upscale-draft" bills the upscale alone. */
  hdMode?: "rerender" | "upscale-draft";
  /** Generative edit: which one. */
  op?: string;
  /** A blocked shot: the layout clip's length and cuts. Billed per shot at the model's minimum, plus its request fee. */
  layout?: { durationSec: number; cuts: number[] };
  /** Planner drafts: the lengths of the shots that get extra takes. */
  takeShotsSec?: number[];
};

function roleId(roles: Record<string, string>, key: string): string {
  return parseRolePick(roles[key] ?? "")?.id ?? "";
}

async function quotedUpscaleModel(
  opts: { clients?: ProviderClient[] },
  roles: Record<string, string>,
  query: EstimateQuery,
): Promise<string | null> {
  if (!query.upscale && query.hdMode !== "upscale-draft") return null;
  const id = roleId(roles, "upscale") || null;
  if (query.hdMode === "upscale-draft") return id;
  const pick = parseRolePick(roles.videoFinal ?? "");
  if (!pick || !id) return id;
  if (liveProviderAllowed() && !opts.clients?.length) return id;
  try {
    const client = opts.clients?.[0] ?? createProviderClient({ key: "fake", kind: pick.provider });
    const model = await client.getModel(pick.id);
    return pickResolutions(model.caps).needsUpscale ? id : null;
  } catch {
    return id;
  }
}

export function estimateSettingsFrom(settings: SettingsStore): EstimateSettings {
  const qa = settings.getQa();
  const recast = settings.getRecast();
  const budget = settings.getBudget();
  return {
    autoReshoot: qa.autoReshoot,
    maxReshoots: qa.maxReshoots,
    autoRetry: recast.autoRetry,
    maxRetries: budget.perJobRetries,
    perJobCalls: budget.perJobCalls,
  };
}

export function jobFromQuery(query: EstimateQuery, roles: Record<string, string>, roster: ModelRoster | null = null): EstimateJob {
  const preview = roleId(roles, "videoPreview");
  const final = roleId(roles, "videoFinal");
  const image = roleId(roles, "image");
  const planner = roleId(roles, "planner");
  const qa = roleId(roles, "qaVision");
  const upscale = query.upscale || query.hdMode === "upscale-draft" ? roleId(roles, "upscale") : null;
  const motionGuide =
    query.motionGuide === "advanced" || query.motionGuide === "advanced-face" ? query.motionGuide : "fast";
  const durationSec = Number.isFinite(query.durationSec) ? Math.max(0, query.durationSec) : 4;
  switch (query.kind) {
    case "edit": {
      const op = EDIT_OPS.find((o) => o === query.op) ?? "fix";
      const count = Math.max(1, query.count);
      const characters = Number.isFinite(query.characters) && (query.characters ?? 0) > 0 ? Math.ceil(query.characters! / count) : undefined;
      const model = roleId(roles, EDIT_ROLE[op]);
      // The clip goes to the model with every edit of a clip; the seconds of Extend and Bridge are the ones added, so their clip is the query's own.
      // Each edit asks for one output (a sound model is asked for one sample), so one is quoted.
      const clip = op === "speech" || op === "music" ? 0 : op === "extend" || op === "bridge" ? query.clipSec ?? 0 : durationSec;
      return { kind: "edit", model, durationSec, perRun: op === "speech", count, ...(query.durationsSec?.length ? { durationsSec: query.durationsSec } : {}), ...(op === "speech" && characters ? { characters } : {}), ...(clip > 0 ? { inputDurationSec: clip } : {}) };
    }
    case "matte":
      return { kind: "matte", durationSec, model: cutoutPickIn(roster, parseRolePick(roles.image ?? "")?.provider ?? "replicate", "video")?.id ?? "" };
    case "cutout":
      return { kind: "image", count: 1, model: cutoutPickIn(roster, parseRolePick(roles.image ?? "")?.provider ?? "replicate", "image")?.id ?? "" };
    case "image":
    case "still":
      return { kind: "image", count: Math.max(1, query.count), model: image };
    // Improving a picture runs on the picture edit model, so it is priced on that model.
    case "image-edit":
      return { kind: "image", count: 1, model: roleId(roles, "imageEdit") };
    case "style-previews":
      return { kind: "style-previews", packs: Math.max(1, query.packs), model: image };
    case "plan":
      return { kind: "plan", model: planner, count: Math.max(1, query.count), repair: true };
    case "qa":
      return { kind: "qa", model: qa };
    case "reshoot":
      return { kind: "reshoot", durationSec, previewModel: preview };
    case "hd":
      return { kind: "hd", durationSec, shots: Math.max(1, query.shots), durationsSec: query.durationsSec, finalModel: final, upscaleModel: upscale, skipRender: query.hdMode === "upscale-draft" };
    case "recast":
    case "recast-hd":
      return {
        kind: "recast",
        quality: query.kind === "recast-hd" ? "final" : "draft",
        durationSec,
        previewModel: preview,
        finalModel: final,
        motionGuide,
        depthModel: roleId(roles, "depth"),
        segmentModel: roleId(roles, "segment"),
        stemModel: roleId(roles, "stemSplit"),
        describeModel: roleId(roles, "describe"),
        upscaleModel: upscale,
      };
    default:
      return {
        kind: "video",
        durationSec,
        shots: Math.max(1, query.shots), durationsSec: query.durationsSec,
        previewModel: preview,
        finalModel: final,
        upscaleModel: upscale,
      };
  }
}

function imageRoleFor(kind: string): "image" | "imageEdit" {
  return kind === "image-edit" ? "imageEdit" : "image";
}

/**
 * The size tier a picture request will name, read from the model's recorded schema the way the request reads its live one
 * (`pricedImageSize`). A model with no recorded schema is priced at the size asked when that names a tier. Undefined
 * leaves the model's top listed price.
 */
function pictureSize(query: EstimateQuery, role: "image" | "imageEdit" | null, roles: Record<string, string>): string | undefined {
  if (!role) return undefined;
  const pick = parseRolePick(roles[role] ?? "");
  if (!pick) return undefined;
  const schema = (pick.provider === "fal" ? FAL_SCHEMA_SNAPSHOT : pick.provider === "replicate" ? REPLICATE_SCHEMA_SNAPSHOT : {})[pick.id];
  if (schema) return pricedImageSize(schema, query.resolution);
  return query.resolution && sizeTierEdge(query.resolution) !== null ? query.resolution : undefined;
}

export async function estimateFromQuery(opts: {
  dataDir: string;
  settings: SettingsStore;
  clients?: ProviderClient[];
  query: EstimateQuery;
  roles?: Record<string, string>;
  /** Recast: the model a take already runs on. Absent prices the model Settings name for a new take. */
  recastStarted?: { provider: string; id: string } | null;
}): Promise<Estimate> {
  const rates: RateTable = { ...(await loadRates(opts.dataDir, opts.clients ?? [])) };
  if (opts.query.missing) {
    for (const key of Object.keys(rates)) delete rates[key];
  }
  if (opts.query.modelRates && !opts.query.missing) rates[opts.query.modelRates.id] = { ...listedRateFromRaw(opts.query.modelRates.id, opts.query.modelRates.rates), tariffs: opts.query.modelRates.rates };
  const selected = opts.roles ?? opts.settings.getModelRoles();
  // Recast prices the model the take runs on (or the one Settings name), its draft and its HD.
  const recastAt = (quality: "draft" | "final") => { const pick = recastPick({ setting: opts.settings.getRecast().videoModel, started: opts.recastStarted as never, quality }); return encodeRolePick(pick.provider, pick.id); };
  // A picture with pictures attached runs on its model's own endpoint for them, which has its own price.
  const imagePick = opts.query.hasReferences && (opts.query.kind === "image" || opts.query.kind === "still") ? parseRolePick(selected.image ?? "") : null;
  const withPictures = imagePick ? offeredPictureEndpoint({ ...imagePick, version: null }, opts.settings.getModelRoster()) : null;
  const roles = opts.query.kind.startsWith("recast") ? { ...selected, videoPreview: recastAt("draft"), videoFinal: recastAt("final") }
    : withPictures ? { ...selected, image: encodeRolePick(withPictures.provider, withPictures.id) } : selected;
  const job = jobFromQuery(opts.query, roles, opts.settings.getModelRoster());
  // A layout clip is billed per shot at the model's minimum length plus a flat request fee, both read from the routing policy.
  if (opts.query.layout && (job.kind === "video" || job.kind === "reshoot" || job.kind === "hd")) {
    const model = job.kind === "hd" ? job.finalModel : job.previewModel;
    const pick = parseRolePick(job.kind === "hd" ? roles.videoFinal ?? "" : roles.videoPreview ?? "");
    const row = pick ? loadRoutingPolicy(opts.dataDir).policy.models[`${pick.provider}:${model}`] : undefined;
    if (row?.minShotSec) job.durationSec = layoutBilledSeconds(opts.query.layout, row.minShotSec);
    if (row?.requestUsd) job.fixedUsd = [{ label: "Request fee", usd: row.requestUsd }];
    // A model with no listed per-shot terms may bill the layout clip's seconds as input too; say so instead of guessing.
    if (!row?.minShotSec) job.unknownTerms = [...(job.unknownTerms ?? []), "The layout clip's seconds may be billed as input on this model"];
    if (row?.generatedReferenceUsd && !opts.query.hasReferences) job.fixedUsd = [...(job.fixedUsd ?? []), { label: "Reference picture made for you", usd: row.generatedReferenceUsd }];
  }
  if ("upscaleModel" in job) job.upscaleModel = await quotedUpscaleModel(opts, roles, opts.query);
  job.pieceCalls = opts.query.pieceCalls;
  job.chunked = opts.query.chunked;
  job.resolution = opts.query.resolution;
  // A picture is priced at the size its request will name: the person's choice, else the model's full HD tier.
  if (job.kind === "image" || job.kind === "style-previews") job.resolution = pictureSize(opts.query, job.kind === "image" && opts.query.kind === "cutout" ? null : imageRoleFor(opts.query.kind), roles);
  if (job.kind === "video" || job.kind === "hd" || job.kind === "reshoot") job.generateAudio = opts.query.hasAudio === true;
  // Several drafts of a shot at once: every extra take is priced, and checked.
  if (job.kind === "video" && opts.query.takeShotsSec?.length) { job.takes = opts.settings.getQa().draftTakes; job.takeShotsSec = opts.query.takeShotsSec; }
  // Every draft is checked when the setting is on, so its price is shown with or without pictures. Recast keeps its own rule.
  const checked = opts.query.hasReferences || (job.kind !== "recast" && opts.settings.getQa().checkEveryDraft);
  if (checked && ["video", "reshoot", "recast"].includes(job.kind)) job.qaModel = job.kind === "recast" && job.quality === "final" ? undefined : roleId(roles, "qaVision");
  if (opts.settings.getAutoTagNewItems() && ["video", "image", "hd", "reshoot"].includes(job.kind)) job.tagModel = roleId(roles, "describe");
  // A whole film is planned: one call that writes it, or one for each step (Settings, Quality), then the review. A set of
  // alternatives is one writing call each. Any other planning call (a layout, a direction made shorter) is a short one.
  if (job.kind === "plan" && opts.query.reviseScene !== true && (opts.query.planReview === true || opts.query.count > 1)) {
    const qa = opts.settings.getQa(), one = opts.query.count <= 1;
    job.film = { checks: one && (qa.planInPasses || qa.planReview) ? 1 : 0 };
    if (one && qa.planInPasses) { job.count = IDEA_PASSES.length - 1; job.repair = 1; }
  }
  if (job.kind === "plan" && opts.query.reviseScene === true) job.prepare = [...job.prepare ?? [], { label: "Checking the scene", model: roleId(roles, "qaVision"), calls: 2 }];
  if (job.kind === "image" && opts.query.pickBest === true && opts.query.count >= 2) job.prepare = [...job.prepare ?? [], { label: "Choosing", model: roleId(roles, "qaVision"), calls: 1 }];
  // Pictures that are each made on their own, as a film's are, are each tagged on their own too.
  if (job.kind === "image" && opts.query.pictureCheck === true) job.jobs = Math.max(1, opts.query.count);
  // One checking call per Planner picture (Settings, Quality). A remake after a fault is not known ahead and is not priced.
  if (job.kind === "image" && opts.query.pictureCheck === true && opts.settings.getQa().pictureCheck) job.prepare = [...job.prepare ?? [], { label: "Checking the pictures", model: roleId(roles, "qaVision"), calls: Math.max(1, opts.query.count) }];
  if (job.kind === "video" && opts.query.lastFrameLook === true) job.prepare = [...job.prepare ?? [], { label: "Checking the last frame", model: roleId(roles, "qaVision"), calls: 1 }];
  if (job.kind === "image" && opts.query.likeness === true) job.prepare = [...job.prepare ?? [], { label: "Likeness", model: roleId(roles, "qaVision"), calls: 1 }];
  // What is sent decides what is unknown. A source clip or a guide clip may be billed by the second as input, and that
  // is not worked out here. Pictures sent with a request are unknown only when the model's own rates charge for them:
  // a take with cast pictures on a model that lists a price a second is priced like any other take.
  const videoModel = job.kind === "video" || job.kind === "reshoot" ? job.previewModel : job.kind === "hd" ? job.finalModel : null;
  const picturesBilled = Boolean((opts.query.hasReferences || opts.query.hasFrames) && videoModel && inputPictureRateListed(rates[videoModel]?.tariffs ?? {}));
  // A one-step recast sends its clip whole, once: where its model lists a price for each second sent, that part is worked out.
  const oneStep = job.kind === "recast" ? RECAST_MODELS.find((row) => row.direct && [row.draft, row.final].includes(job.quality === "final" ? job.finalModel : job.previewModel)) : undefined;
  if (job.kind === "recast" && oneStep && inputVideoRateListed(rates[job.quality === "final" ? oneStep.final : oneStep.draft]?.tariffs ?? {})) job.sentSec = job.durationSec;
  const sentPriced = job.kind === "recast" && job.sentSec !== undefined;
  if (!job.pieceCalls && !sentPriced && (job.kind === "recast" || opts.query.hasGuide || picturesBilled)) {
    job.unknownTerms = [job.kind === "recast" || opts.query.hasGuide ? "The clip sent with this may be billed by the second as input; that part is not worked out" : "This model charges for each picture sent; that part is not worked out"];
  }
  // A recast is checked for who is in it: each of its pieces, or each shot of a clip recast in one step, which has at least one.
  if (job.kind === "recast" && job.quality === "draft" && opts.query.hasReferences) {
    const looks = oneStep && !job.pieceCalls ? opts.query.looks ?? 1 : job.pieceCalls?.length;
    if (looks) job.prepare = [...job.prepare ?? [], { label: "Replacement checks", model: roleId(roles, "qaVision"), calls: looks }];
    else job.unknownTerms = [...job.unknownTerms ?? [], "Replacement-check calls depend on the model's piece length"];
  }
  if (job.kind === "recast" && !opts.query.hasAudio) job.stemModel = null;
  // The pictures a plan is given are looked at before it is written.
  if (job.kind === "plan" && opts.query.looks) job.prepare = [...job.prepare ?? [], { label: "Looking at the pictures", model: roleId(roles, "describe"), calls: opts.query.looks }];
  // The picture's own role last: it is the one this estimate is about.
  const picks = [...Object.values(roles), ...(job.kind === "image" || job.kind === "style-previews" ? [roles[imageRoleFor(opts.query.kind)]] : [])];
  return estimate(job, opts.query.missing ? rates : ratesForPicks(rates, picks), estimateSettingsFrom(opts.settings));
}
