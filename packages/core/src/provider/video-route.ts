import { invalidInput } from "../errors.js";
import { learnedEndFrameRoom } from "./learned-limits.js";
import { loadRoleModel, type RolePick } from "../router/role.js";
import { pickResolutions } from "../draft/pick.js";
import { schemaTakesVisuals, type VisualNeed } from "./face.js";
import { declaredMaxLength, inputProps, resolutionPixels, type SourceClipLimits } from "./schema.js";
import { FALLBACK_MAX_SEC } from "./output-settings.js";
import { faceSwapMessage, modelIdKey, realFacesOf, shortModelName } from "./real-faces.js";
import { providerPresets } from "./presets.js";
import { fitDurationToModel } from "../planner/fit.js";
import { taskEndpoint, taskTwin, type CatalogModel } from "./models.js";
import type { ProviderClient } from "./types.js";

export type VideoSource = { durationSec: number; bytes?: number; width?: number | null; height?: number | null; fps?: number | null };
export type VideoNeed = {
  visual: VisualNeed;
  quality: "draft" | "final";
  resolution?: string;
  sources?: VideoSource[];
  durationSec?: number;
  allowSplit?: boolean;
  /** Generate pieces share one seed. Recast chains last frames, so a seedless split is allowed. */
  requireSeed?: boolean;
};
export type VideoRouteError = { message: string; hint: string };

/**
 * How many reference pictures this video model takes, from its own schema: the listed maximum, one for a single image field,
 * and the guide-clip limit when a guide or source clip goes too. Infinity when the model lists no limit (or takes elements).
 */
export function videoReferenceRoom(model: CatalogModel, withClip: boolean, withEndFrame = false): number {
  const guide = withClip ? model.caps.output.referenceSettings?.maxReferenceImages : undefined;
  const beside = withEndFrame ? referencesWithEndFrame(model) ?? Infinity : Infinity;
  // Elements carry several pictures each; only a stated with-clip total limits them.
  if ("elements" in inputProps(model.schema)) return Math.min(guide ?? Infinity, beside);
  // A model with no picture field takes none; one with a single picture field takes one there; a list with no limit takes any.
  const ordinary = model.caps.referenceImageMax ?? (model.caps.imagesIn ? null : model.caps.imageIn ? 1 : 0);
  return Math.min(ordinary ?? Infinity, guide ?? Infinity, beside);
}

/**
 * Whether this clip is sent its frames and none of its cast's pictures: the model takes no reference pictures, the clip starts
 * from a picture, and its frames already show everyone in it (`framesShowCast`, set for a planned shot). The pictures of the
 * cast would only repeat what the first frame shows, so they are no reason to leave the model the person chose.
 */
export function sendsFramesAlone(model: CatalogModel, visual: Pick<VisualNeed, "startUrl" | "framesShowCast" | "guideUrl" | "sourceUrl">): boolean {
  return Boolean(visual.framesShowCast && visual.startUrl) && videoReferenceRoom(model, Boolean(visual.guideUrl || visual.sourceUrl)) === 0;
}

/** An endpoint that animates a picture and makes nothing from words alone, told by the name providers give the task. */
const animatesPictureOnly = (id: string) => /\/image-to-video$/.test(modelIdKey(id));

/**
 * The same model's endpoint for these inputs, where a provider splits one model by task (`taskTwin`): words alone go to
 * `text-to-video`, a start picture to `image-to-video`, and pictures of a cast or a clip to follow, with no start picture, to
 * `reference-to-video` where the model has one. Null when the picked endpoint already takes them.
 */
export function endpointForInputs(id: string, visual: Partial<Pick<VisualNeed, "startUrl" | "lastUrl" | "identity" | "guideUrl" | "sourceUrl">>): string | null {
  const split = taskEndpoint(id, visual.startUrl || visual.lastUrl ? "image-to-video" : visual.identity?.length || visual.guideUrl || visual.sourceUrl ? "reference-to-video" : "text-to-video");
  if (split) return split === modelIdKey(id) ? null : split;
  return Boolean(visual.startUrl || visual.lastUrl) === animatesPictureOnly(id) ? null : taskTwin(id);
}

/**
 * How many reference pictures this model takes beside a first and a last frame: what its own refusal has taught while the
 * app runs, else what is recorded for it; null when nothing limits it. At 0 a clip with both frames is sent the frames
 * alone: they already show who is in the shot, at its start and at its end.
 */
export function referencesWithEndFrame(model: CatalogModel): number | null {
  return learnedEndFrameRoom(model.id) ?? model.caps.output.referenceSettings?.maxWithEndFrame ?? null;
}

/** A clip's length as people read it: one decimal, or two where one would make it look the same as the limit it missed. */
const lasts = (sec: number, limit: number) => { const short = Number(sec.toFixed(1)); return short === limit ? Number(sec.toFixed(2)) : short; };

/** Validate the inputs that will be sent, independently from output duration. */
export function videoModelProblem(model: CatalogModel, need: VideoNeed): string | null {
  // A model's own documented lengths decide (checked below). Riff's 30 s applies only where the model publishes none.
  const outputLimits = model.caps.output;
  const publishedLongest = outputLimits.max ?? (outputLimits.durations.length ? Math.max(...outputLimits.durations) : null);
  if (publishedLongest === null && (need.durationSec ?? 0) > FALLBACK_MAX_SEC) return `publishes no longest output, so Riff allows up to ${FALLBACK_MAX_SEC} s`;
  if (model.caps.sourceClip.max === null && model.caps.sourceClip.totalMax === null && (need.sources ?? []).some((clip) => clip.durationSec > FALLBACK_MAX_SEC)) return `publishes no clip length, so Riff allows reference clips up to ${FALLBACK_MAX_SEC} s`;
  const props = inputProps(model.schema);
  // A clip that starts from words alone has nothing for an endpoint that only animates a picture.
  if (animatesPictureOnly(model.id) && !need.visual.startUrl && !need.visual.lastUrl) return "needs a start picture";
  if (need.visual.startUrl && !["start_image", "start_image_url", "first_frame", "first_frame_image", "start_frame", "image", "image_url"].some(key => key in props)) return "does not accept a start frame";
  const imageCap = videoReferenceRoom(model, Boolean(need.visual.guideUrl || need.visual.sourceUrl));
  const framesAlone = sendsFramesAlone(model, need.visual);
  if (!framesAlone && Number.isFinite(imageCap) && need.visual.identity.length > imageCap) return imageCap === 0 ? taskEndpoint(model.id, "reference-to-video") ? "takes a start picture or reference pictures, not both" : "takes no reference pictures" : `accepts ${imageCap} reference images; this request has ${need.visual.identity.length}`;
  const clips = need.sources ?? [];
  const source = model.caps.sourceClip;
  if (need.visual.sourceUrl && source.count === 0) return "does not accept a source clip";
  if (need.visual.guideUrl && source.count === 0 && !model.caps.acceptsReferenceVideo && !model.caps.videoIn) {
    return "does not accept a motion guide";
  }
  if (!schemaTakesVisuals(model.schema, framesAlone ? { ...need.visual, identity: [] } : need.visual)) return `does not accept these inputs (${need.visual.identity.length} reference images)`;
  if (source.count === 0) {
    if (need.durationSec !== undefined) {
      const output = model.caps.output;
      if (!need.allowSplit && output.min !== null && need.durationSec < output.min) return `needs at least ${output.min} s of output; this request has ${need.durationSec} s`;
      if (!need.allowSplit && output.max !== null && need.durationSec > output.max) return `accepts output up to ${output.max} s; this request has ${need.durationSec} s`;
    }
    return null;
  }
  if (source.count !== null && clips.length > source.count) return `accepts ${source.count} source clips; this request has ${clips.length}`;
  const excluded = model.caps.output.referenceSettings?.excludedResolutions ?? [];
  if (clips.length && need.resolution && excluded.includes(need.resolution)) return `does not accept source clips at ${need.resolution}`;
  for (const clip of clips) {
    if (source.min !== null && clip.durationSec < source.min) return `needs clips of at least ${source.min} s and this one is ${lasts(clip.durationSec, source.min)} s`;
    if (!need.allowSplit && source.max !== null && clip.durationSec > source.max) return `takes clips up to ${source.max} s and this one is ${lasts(clip.durationSec, source.max)} s`;
    if (!need.allowSplit && source.sizeMb !== null && clip.bytes !== undefined && clip.bytes >= source.sizeMb * 1_000_000) return `needs source clips under ${source.sizeMb} MB; this clip is ${(clip.bytes / 1_000_000).toFixed(1)} MB`;
    if (source.minFps !== null && clip.fps !== null && clip.fps !== undefined && clip.fps < source.minFps) return `needs at least ${source.minFps} fps; this clip is ${clip.fps} fps`;
    if (source.pxArea && clip.width && clip.height) {
      const area = clip.width * clip.height;
      if (area < source.pxArea[0] || area > source.pxArea[1]) return `needs source dimensions between ${source.pxArea.map(a => a.toLocaleString("en-US")).join(" and ")} pixels in area; this clip is ${clip.width}×${clip.height} px`;
    }
    if (source.pxRange && clip.width && clip.height) {
      const side = Math.min(clip.width, clip.height);
      if (side < source.pxRange[0] || Math.max(clip.width, clip.height) > source.pxRange[1]) return `needs source dimensions within ${source.pxRange.join("–")} px; this clip is ${clip.width}×${clip.height} px`;
    }
  }
  const total = clips.reduce((sum, clip) => sum + clip.durationSec, 0);
  if (!need.allowSplit && source.totalMax !== null && total > source.totalMax) return `accepts ${source.totalMax} s of source video total; this request has ${total} s`;
  const output = model.caps.output;
  const multiple = (need.durationSec ?? 0) > (output.max ?? Infinity) || clips.some(clip => clip.durationSec > Math.min(source.max ?? Infinity, source.totalMax ?? Infinity) || (source.sizeMb !== null && clip.bytes !== undefined && clip.bytes >= source.sizeMb * 1_000_000));
  if (need.allowSplit && multiple && need.requireSeed !== false && !("seed" in props)) return "has no seed input for fixed-seed pieces";

  if (need.durationSec !== undefined) {
    if (!need.allowSplit && output.min !== null && need.durationSec < output.min) return `needs at least ${output.min} s of output; this request has ${need.durationSec} s`;
    if (!need.allowSplit && output.max !== null && need.durationSec > output.max) return `accepts output up to ${output.max} s; this request has ${need.durationSec} s`;
  }
  return null;
}

/**
 * Whether a step that works on a finished clip or a line of words (lip sync, sound, upscale, a video edit, a voice) can take
 * what it is about to be sent, read from that step's own model: the clip's length, size, frame rate and dimensions, and the
 * longest text it takes. Null when it can, or when the model publishes no such limit. These steps run on clips whose length
 * follows the model each shot was routed to, so a limit is checked before the step is queued, not found when it runs.
 */
export function stepInputProblem(model: CatalogModel, input: { clip?: VideoSource | null; text?: string | null }): string | null {
  const source = model.caps.sourceClip;
  const clip = input.clip;
  if (clip) {
    if (source.min !== null && clip.durationSec < source.min) return `needs clips of at least ${source.min} s and this one is ${lasts(clip.durationSec, source.min)} s`;
    const longest = source.max ?? source.totalMax;
    if (longest !== null && clip.durationSec > longest) return `takes clips up to ${longest} s and this one is ${lasts(clip.durationSec, longest)} s`;
    if (source.sizeMb !== null && clip.bytes !== undefined && clip.bytes >= source.sizeMb * 1_000_000) return `takes clips under ${source.sizeMb} MB; this clip is ${(clip.bytes / 1_000_000).toFixed(1)} MB`;
    if (source.minFps !== null && clip.fps !== null && clip.fps !== undefined && clip.fps < source.minFps) return `needs at least ${source.minFps} fps; this clip is ${clip.fps} fps`;
    if (source.pxArea && clip.width && clip.height && (clip.width * clip.height < source.pxArea[0] || clip.width * clip.height > source.pxArea[1])) return `takes clips of ${source.pxArea.map(a => a.toLocaleString("en-US")).join("–")} pixels in area; this clip is ${clip.width}×${clip.height} px (${(clip.width * clip.height).toLocaleString("en-US")})`;
    if (source.pxRange && clip.width && clip.height && (Math.min(clip.width, clip.height) < source.pxRange[0] || Math.max(clip.width, clip.height) > source.pxRange[1])) return `takes clips within ${source.pxRange.join("–")} px; this clip is ${clip.width}×${clip.height} px`;
  }
  const text = input.text?.trim();
  if (text) {
    const props = inputProps(model.schema);
    const room = declaredMaxLength((props.text ?? props.prompt) as Parameters<typeof declaredMaxLength>[0]);
    if (room !== null && text.length > room) return `takes up to ${room} characters; this line has ${text.length}`;
  }
  return null;
}

/**
 * The size a finished clip is sent to a model at: its own where the model takes it, else the nearest size of the same shape
 * that it takes, in whole even pixels as video needs. A model's clips are rarely the round size they are named for (Kling
 * 4.5's 720p is 1284×716), and the next model refused one for four missing pixels. Null when the size is not known, or when
 * no size of that shape fits the model's limits; the clip then stands as it is, and `stepInputProblem` says why. `shrink`
 * false never makes a clip smaller, for a step whose whole point is its size (Upscale).
 */
export function clipSizeFor(source: Pick<SourceClipLimits, "pxRange" | "pxArea">, clip: { width?: number | null; height?: number | null }, opts: { shrink?: boolean } = {}): { width: number; height: number } | null {
  const { width, height } = clip;
  if (!width || !height) return null;
  let least = 0, most = Infinity;
  if (source.pxRange) { least = Math.max(least, source.pxRange[0] / Math.min(width, height)); most = Math.min(most, source.pxRange[1] / Math.max(width, height)); }
  if (source.pxArea) { least = Math.max(least, Math.sqrt(source.pxArea[0] / (width * height))); most = Math.min(most, Math.sqrt(source.pxArea[1] / (width * height))); }
  if (least <= 1 && most >= 1) return { width, height };
  if (least > most || (most < 1 && opts.shrink === false)) return null;
  // Rounded away from the limit that was missed, so the rounding never lands outside it again.
  const even = (side: number) => (least > 1 ? Math.ceil(side * least / 2 - 1e-6) : Math.floor(side * most / 2 + 1e-6)) * 2;
  const sized = { width: even(width), height: even(height) };
  const area = sized.width * sized.height;
  const fits = (!source.pxRange || (Math.min(sized.width, sized.height) >= source.pxRange[0] && Math.max(sized.width, sized.height) <= source.pxRange[1]))
    && (!source.pxArea || (area >= source.pxArea[0] && area <= source.pxArea[1]));
  return fits ? sized : null;
}

export function assertVideoModel(model: CatalogModel, pick: RolePick, need: VideoNeed, inputHint = "Change the inputs or model in Settings."): void {
  const faces = need.visual.hasPhotorealFace || (!need.visual.drawnCast && need.visual.identity.some(slot => slot.role === "identity"));
  if (faces && realFacesOf(pick.provider, pick.id).value === "no") throw invalidInput(`${shortModelName(pick.id)} can't take real faces.`, "Choose another model in Settings.");
  const problem = videoModelProblem(model, need);
  if (problem) throw invalidInput(`${shortModelName(pick.id)} ${problem}.`, inputHint);
}

/**
 * Keep an eligible selected pin. Search only when it is blocked, rejected, or cannot take the inputs.
 *
 * `fitLength` routes first and fits afterwards: the model is chosen by what the request sends (a start frame, pictures, a
 * clip, real faces), and the length is then fitted to the chosen model's own lengths. Without it a length the first model
 * made and the second does not left no model at all. `reason` says in plain words why the selected model was left;
 * `durationSec` is the length the chosen model will be asked for.
 *
 * `offered`: the models a service offers for this step, where it chooses them (`rosterModels`). A request the selected model
 * cannot take then moves only to one of those, never to a model the service does not offer or has turned off.
 */
export async function resolveVideoModel(opts: { client: ProviderClient; pick: RolePick; model: CatalogModel; need: VideoNeed; rejectedIds?: readonly string[]; fitLength?: boolean; offered?: readonly RolePick[] | null }) {
  const need: VideoNeed = opts.fitLength ? { ...opts.need, durationSec: undefined } : opts.need;
  const lengthOn = (model: CatalogModel) => (opts.fitLength && opts.need.durationSec !== undefined ? fitDurationToModel(opts.need.durationSec, model.caps.output) : opts.need.durationSec);
  // A refusal is taken for a real face only where there can be one: in a drawn film it left nothing but the models that take them.
  const faces = need.visual.hasPhotorealFace || (!need.visual.drawnCast && (need.visual.identity.some(slot => slot.role === "identity") || Boolean(opts.rejectedIds?.length)));
  const rejected = new Set((opts.rejectedIds ?? []).map(modelIdKey));
  // One model split over endpoints by task is one choice: the endpoint that takes these inputs is used, and nothing has moved.
  const sendsReferences = Boolean(need.visual.identity.length || need.visual.guideUrl || need.visual.sourceUrl);
  const twin = sendsReferences && !taskEndpoint(opts.pick.id, "reference-to-video") ? null : endpointForInputs(opts.pick.id, need.visual);
  if (twin && !rejected.has(twin) && !rejected.has(opts.pick.id)) {
    const pick: RolePick = { provider: opts.pick.provider, id: twin, version: null };
    const model = await loadRoleModel(opts.client, pick).catch(() => null);
    if (model && !videoModelProblem(model, need) && !(faces && realFacesOf(pick.provider, pick.id).value === "no")) return { pick, model, note: null as string | null, reason: null as string | null, durationSec: lengthOn(model) };
  }
  const currentFaces = realFacesOf(opts.pick.provider, opts.pick.id).value;
  const currentProblem = videoModelProblem(opts.model, need);
  const kept = { pick: opts.pick, model: opts.model, note: null as string | null, reason: null as string | null, durationSec: lengthOn(opts.model) };
  if (!rejected.has(opts.pick.id) && (currentFaces !== "no" || !faces) && !currentProblem) return kept;
  const candidates: Array<{ pick: RolePick; model: CatalogModel; rank: number[] }> = [];
  const problems: string[] = [];
  const pins: RolePick[] = [opts.pick, ...(opts.offered ?? providerPresets().filter(pin => pin.role === "videoPreview" || pin.role === "videoFinal")).filter(pin => pin.provider === opts.pick.provider)];
  const seen = new Set<string>();
  for (const pin of pins) {
    if (seen.has(pin.id) || rejected.has(pin.id) || (faces && realFacesOf(pin.provider, pin.id).value === "no")) continue;
    seen.add(pin.id);
    try {
      // A model split over endpoints by task is tried on the one that takes these inputs, never refused for its twin.
      const other = pin.id === opts.pick.id ? null : endpointForInputs(pin.id, need.visual);
      if (other && rejected.has(other)) continue;
      const model = pin.id === opts.pick.id ? opts.model : await loadRoleModel(opts.client, other ? { provider: pin.provider, id: other, version: null } : pin);
      const problem = videoModelProblem(model, need);
      if (problem) { problems.push(`${shortModelName(pin.id)} ${problem}.`); continue; }
      const picks = pickResolutions(model.caps);
      const size = need.quality === "draft" ? picks.draftResolution : picks.finalResolution;
      const target = need.quality === "draft" ? "480p" : need.resolution;
      const facesValue = realFacesOf(pin.provider, pin.id).value;
      candidates.push({
        pick: other ? { provider: pin.provider, id: other, version: null } : { provider: pin.provider, id: pin.id, version: pin.version },
        model,
        rank: [
          facesValue === "yes" ? 0 : 1,
          target && size === target ? 0 : 1,
          pin.id === opts.pick.id ? 0 : 1,
          need.quality === "draft" ? resolutionPixels(size) || Infinity : -(resolutionPixels(size) || 0),
        ],
      });
    } catch { problems.push(`${shortModelName(pin.id)} could not load its input schema.`); }
  }
  candidates.sort((a, b) => { for (let i = 0; i < a.rank.length; i++) { if (a.rank[i] !== b.rank[i]) return a.rank[i]! - b.rank[i]!; } return a.pick.id.localeCompare(b.pick.id); });
  const hit = candidates[0];
  if (!hit) {
    const where = opts.offered ? "here" : "on this key";
    throw invalidInput(problems.join(" ") || (faces ? `No model ${where} has verified real-face support for these inputs.` : `No model ${where} accepts these inputs.`), opts.offered ? "Choose another model, or change what goes with it." : "Change the inputs or model in Settings.");
  }
  if (hit.pick.id === opts.pick.id) return { ...kept, pick: hit.pick, model: hit.model };
  // Why the selected model was left, in the words of what it cannot do, so the move is never just "cannot take these inputs".
  const from = shortModelName(opts.pick.id);
  const reason = faces && currentFaces === "no" ? `${from} can't take real faces` : currentProblem ? `${from} ${currentProblem}` : rejected.has(opts.pick.id) ? `${from} refused ${faces ? "these faces" : "this shot"}` : `${from} cannot take these inputs`;
  const note = faces && currentFaces === "no" ? faceSwapMessage(opts.pick.id, hit.pick.id) : `${reason}, so this take uses ${shortModelName(hit.pick.id)}`;
  return { pick: hit.pick, model: hit.model, note, reason, durationSec: lengthOn(hit.model) };
}
