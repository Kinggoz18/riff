import { grown, KLING_NAME_GROWS } from "../harness/shot-list.js";
import { resolveVideoModel } from "./video-route.js";
import { invalidInput } from "../errors.js";
import type { Json } from "../json.js";
import type { ImageSlot } from "../references/expand.js";
import type { ReferenceRole } from "../types.js";

export type { ImageSlot };
import { attachSchema } from "./client.js";
import type { CatalogModel } from "./models.js";
import { loadRoleModel, type RolePick } from "../router/role.js";
import type { ProviderClient } from "./types.js";
import { ROLE_LABELS, type ModelRole } from "./roles.js";
import { planFaceRoute, realFacesOf } from "./real-faces.js";
import { capabilitiesFromSchema, declaredMaxLength, inputProps, nestedMaxItems, roleMatches, type JsonSchema, type ModelCapabilities, type OpenApiSchema } from "./schema.js";

export const FACE_ROLES = ["image", "imageEdit", "videoPreview", "videoFinal", "qaVision", "describe"] as const;

export type FaceRole = (typeof FACE_ROLES)[number];

export function roleTakesFaces(role: ModelRole): role is FaceRole {
  return (FACE_ROLES as readonly string[]).includes(role);
}

export function capsTakeFaces(caps: ModelCapabilities): boolean {
  return caps.imageIn || caps.imagesIn;
}

export function missingFaceRole(role: ModelRole): { message: string; hint: string } {
  return {
    message: `${ROLE_LABELS[role]} needs a model that accepts faces.`,
    hint: "Pick one in Settings.",
  };
}

export type VisualNeed = {
  identity: ImageSlot[];
  hasPhotorealFace?: boolean;
  splitStyle?: boolean;
  startUrl?: string;
  lastUrl?: string;
  guideUrl?: string;
  sourceUrl?: string;
  requested?: boolean;
  /** The cast pictures are drawn in the film's style (not a live-action film): they are not real faces. */
  drawnCast?: boolean;
  /** A planned shot whose first or last frame shows everyone in it: its cast pictures add to a model that takes them, and are not needed by one that does not. */
  framesShowCast?: boolean;
};

export function emptyVisualNeed(): VisualNeed {
  return { identity: [] };
}

export function hasVisualNeed(need: VisualNeed): boolean {
  return need.hasPhotorealFace === true || need.requested === true || need.identity.length > 0 || Boolean(need.startUrl || need.lastUrl || need.guideUrl || need.sourceUrl);
}

export function visualRoute(need: VisualNeed): "standard" | "visual" {
  return hasVisualNeed(need) ? "visual" : "standard";
}

/** Fields a model takes a start frame in, and an end frame in, by the names providers use. */
export const START_FRAME_KEYS = ["start_image", "start_image_url", "first_frame", "first_frame_image", "start_frame", "image", "image_url"] as const;
const START_KEYS = START_FRAME_KEYS;
export const END_FRAME_KEYS = ["last_frame", "last_frame_image", "end_image", "end_image_url"] as const;
const LAST_KEYS = END_FRAME_KEYS;
const GUIDE_KEYS = [
  "reference_video",
  "reference_videos",
  "video_urls",
  "reference_video_urls",
  "reference_video_url",
  "start_video",
  "source_video",
  "input_video",
  "video",
  "video_url",
  "media",
] as const;
const SOURCE_KEYS = ["source_video", "video", "input_video", "video_url", "reference_video", "reference_videos", "video_urls", "reference_video_urls"] as const;
const VIDEO_ARRAY_KEYS = ["reference_videos", "video_urls", "reference_video_urls"];
const AUDIO_KEYS = ["audio_url", "audio", "input_audio", "audio_file", "vocals"] as const;
const IDENTITY_MANY = [
  "reference_images",
  "reference_image_urls",
  "image_input",
  "input_images",
  "images",
  "image_urls",
  "image_references",
] as const;
const IDENTITY_ONE = ["subject_reference", "input_image", "init_image", "image", "image_url", "media"] as const;
/** The field that takes each picture with a name of its own, which the prompt then calls it by ("@image1"). */
const NAMED_IMAGES = "image_references";
const namedImage = (n: number) => `image${n}`;
const WEIGHT_ONE = ["reference_strength", "ip_adapter_scale", "identity_scale"] as const;
const WEIGHT_MANY = ["image_weights", "reference_weights"] as const;
const STYLE_ROLES: ReadonlySet<ReferenceRole> = new Set(["style", "colour"]);
const STYLE_MANY = "style_reference_images";
const IDENTITY_URL_MANY = IDENTITY_MANY;

export function schemaHasImageWeights(schema: OpenApiSchema | null | undefined): boolean {
  const props = inputProps(schema);
  return WEIGHT_MANY.some((key) => key in props);
}

function firstFree(props: Record<string, unknown>, used: Set<string>, keys: readonly string[]): string | null {
  for (const key of keys) {
    if (key in props && !used.has(key)) return key;
  }
  return null;
}

export function schemaTakesVisuals(schema: OpenApiSchema | null | undefined, need: VisualNeed): boolean {
  if (!hasVisualNeed(need)) return true;
  const props = inputProps(schema);
  const names = new Set(Object.keys(props));
  const caps = capabilitiesFromSchema(schema);
  // A motion-control element locks the appearance subject; it cannot add another subject.
  if ("character_orientation" in props && identityGroups(need.identity).length > 1) return false;
  if (need.startUrl) {
    if (!START_KEYS.some((key) => names.has(key)) && !caps.imageIn && !caps.imagesIn) return false;
  }
  if (need.lastUrl && !LAST_KEYS.some((key) => names.has(key))) return false;
  if (need.identity.length > 0) {
    if (caps.referenceImageMax !== null && need.identity.length > caps.referenceImageMax) return false;
    const probe: Record<string, Json> = {};
    assignStartImage(probe, props, need.startUrl);
    try { assignIdentityImages(probe, props, need.identity, need.splitStyle); } catch { return false; }
    for (const [key, value] of Object.entries(probe)) {
      const max = nestedMaxItems(props[key] as JsonSchema | undefined);
      if (Array.isArray(value) && typeof max === "number" && value.length > max) return false;
    }
  } else if (need.requested) {
    if (!capsTakeFaces(caps)) return false;
  }
  if (need.guideUrl && !caps.acceptsReferenceVideo && !caps.videoIn) return false;
  if (need.sourceUrl && !caps.videoIn) return false;
  return true;
}

export function assignStartImage(input: { [key: string]: Json }, props: Record<string, unknown>, url: string | undefined): string | null {
  if (!url) return null;
  const key = firstFree(props, new Set(Object.keys(input)), START_KEYS);
  if (!key) return null;
  input[key] = url;
  return key;
}

export function assignLastImage(input: { [key: string]: Json }, props: Record<string, unknown>, url: string | undefined): string | null {
  if (!url) return null;
  const key = firstFree(props, new Set(Object.keys(input)), LAST_KEYS);
  if (!key) return null;
  input[key] = url;
  return key;
}

export function assignGuideVideo(input: { [key: string]: Json }, props: Record<string, unknown>, url: string | undefined): string | null {
  if (!url) return null;
  const key = firstFree(props, new Set(Object.keys(input)), GUIDE_KEYS);
  if (!key) return null;
  input[key] = VIDEO_ARRAY_KEYS.includes(key) ? [url] : url;
  return key;
}

export function assignSourceVideo(input: { [key: string]: Json }, props: Record<string, unknown>, url: string | undefined): string | null {
  if (!url) return null;
  const key = firstFree(props, new Set(Object.keys(input)), SOURCE_KEYS);
  if (!key) {
    for (const arrayKey of VIDEO_ARRAY_KEYS) {
      if (!(arrayKey in props)) continue;
      const videos = input[arrayKey];
      input[arrayKey] = [...(Array.isArray(videos) ? videos : []), url];
      return arrayKey;
    }
    return null;
  }
  input[key] = VIDEO_ARRAY_KEYS.includes(key) ? [url] : url;
  return key;
}

export function assignAudio(input: { [key: string]: Json }, props: Record<string, unknown>, url: string | undefined): string | null {
  if (!url) return null;
  const key = firstFree(props, new Set(Object.keys(input)), AUDIO_KEYS.filter((name) => name !== "audio" || (props.audio as { type?: string })?.type !== "boolean"));
  if (!key) {
    if ("reference_audio_urls" in props) { input.reference_audio_urls = [url]; return "reference_audio_urls"; }
    return null;
  }
  input[key] = url;
  return key;
}

function isStyleSlot(slot: ImageSlot): boolean {
  return STYLE_ROLES.has(slot.role);
}

function assignUrlSlots(
  input: { [key: string]: Json },
  props: Record<string, unknown>,
  used: Set<string>,
  slots: ImageSlot[],
  many: readonly string[],
): string | null {
  if (slots.length === 0) return null;
  const urls = slots.map((row) => row.url);
  if (slots.length > 1 || firstFree(props, used, many)) {
    const key = firstFree(props, used, many);
    if (key) {
      input[key] = key === NAMED_IMAGES ? urls.map((image_url, i) => ({ image_url, ref_name: namedImage(i + 1) })) : urls;
      return key;
    }
  }
  if (slots.length > 1) return null;
  const one = firstFree(props, used, slots.some(isStyleSlot) ? IDENTITY_ONE.filter(key => key !== "subject_reference") : IDENTITY_ONE);
  if (!one) return null;
  input[one] = urls[0] ?? "";
  return one;
}

export type ReferenceSemantics = { slots: ImageSlot[]; note: string | null };

const ONE_STRENGTH_NOTE = "This model uses one reference strength.";

export function assertReferenceSemantics(
  schema: OpenApiSchema | null | undefined,
  slots: ImageSlot[],
): ReferenceSemantics {
  if (slots.length === 0) return { slots, note: null };
  const strengths = new Set(slots.map((row) => row.strength));
  if (strengths.size <= 1 || schemaHasImageWeights(schema)) return { slots, note: null };
  const identity = slots.find((row) => row.role === "identity") ?? slots[0];
  const strength = identity?.strength ?? 1;
  return {
    slots: slots.map((row) => ({ ...row, strength })),
    note: ONE_STRENGTH_NOTE,
  };
}

function identityGroups(slots: ImageSlot[]): ImageSlot[][] {
  const groups: ImageSlot[][] = [];
  const index = new Map<string, number>();
  for (const slot of slots) {
    if (slot.role !== "identity") continue;
    const key = slot.characterSource ?? slot.url;
    const at = index.get(key);
    if (at === undefined) {
      index.set(key, groups.length);
      groups.push([slot]);
    } else {
      groups[at]!.push(slot);
    }
  }
  return groups;
}

/** The Library person each character element shows, in the order the elements are sent. */
export function elementSources(slots: ImageSlot[]): string[] {
  return identityGroups(orderReferenceSlots(slots).filter((row) => row.role === "identity")).map((group) => group[0]!.characterSource ?? "");
}

function assignIdentityElements(
  input: { [key: string]: Json },
  props: Record<string, unknown>,
  slots: ImageSlot[],
): string | null {
  if (!("elements" in props)) return null;
  const identity = orderReferenceSlots(slots).filter((row) => row.role === "identity");
  if (identity.length === 0) return null;
  input.elements = identityGroups(identity).map((group) => {
    const frontal = group[0]!.url;
    const extra = group.slice(1).map((row) => row.url);
    return {
      frontal_image_url: frontal,
      reference_image_urls: extra.length > 0 ? extra : [frontal],
    };
  });
  return "elements";
}

export function assignIdentityImages(
  input: { [key: string]: Json },
  props: Record<string, unknown>,
  slots: ImageSlot[],
  splitStyle?: boolean,
): string | null {
  if (slots.length === 0) return null;
  slots = orderReferenceSlots(slots);
  const used = new Set(Object.keys(input));
  const elementKey = assignIdentityElements(input, props, slots);
  if (elementKey) used.add(elementKey);
  const styleSlots = slots.filter(isStyleSlot);
  const otherSlots = elementKey ? slots.filter((row) => row.role !== "identity" && !isStyleSlot(row)) : slots.filter((row) => !isStyleSlot(row));
  const restSlots = elementKey ? slots.filter((row) => row.role !== "identity") : slots;
  const styleFree = STYLE_MANY in props && !used.has(STYLE_MANY);
  const identityFree =
    firstFree(props, new Set([...used, STYLE_MANY]), IDENTITY_URL_MANY) ??
    firstFree(props, new Set([...used, STYLE_MANY]), IDENTITY_ONE);
  if (splitStyle === true && styleSlots.length && !styleFree) throw invalidInput("This model cannot keep the reference layout.", "Pick a model with separate style references in Settings.");
  const canSplit = splitStyle !== false && styleSlots.length > 0 && styleFree && (otherSlots.length === 0 || Boolean(identityFree) || Boolean(elementKey));
  if (canSplit) {
    input[STYLE_MANY] = styleSlots.map((row) => row.url);
    used.add(STYLE_MANY);
    const leftover = otherSlots.filter((row) => !isStyleSlot(row));
    const key =
      leftover.length > 0 ? assignUrlSlots(input, props, used, leftover, IDENTITY_URL_MANY) : elementKey ?? STYLE_MANY;
    if (!key) throw invalidInput("This model cannot take these references.", "Pick a model that accepts their roles in Settings.");
    assignIdentityWeights(input, props, leftover.length > 0 ? leftover : styleSlots);
    return key;
  }
  const mapped = elementKey ? restSlots.filter((row) => row.role !== "identity") : restSlots;
  if (mapped.length === 0 && elementKey) {
    assignIdentityWeights(input, props, slots.filter((row) => row.role === "identity"));
    return elementKey;
  }
  const key = assignUrlSlots(input, props, used, mapped, IDENTITY_MANY) ?? elementKey;
  if (!key) throw invalidInput("This model cannot take these references.", "Pick a model that accepts their roles in Settings.");
  assignIdentityWeights(input, props, mapped.length > 0 ? mapped : slots);
  return key;
}

function assignIdentityWeights(input: { [key: string]: Json }, props: Record<string, unknown>, slots: ImageSlot[]): void {
  const used = new Set(Object.keys(input));
  const many = firstFree(props, used, WEIGHT_MANY);
  if (many) {
    input[many] = slots.map((row) => row.strength);
    return;
  }
  const one = firstFree(props, used, WEIGHT_ONE);
  if (!one) return;
  const identity = slots.find((row) => row.role === "identity") ?? slots[0];
  if (identity) input[one] = identity.strength;
}

async function firstCatalogMatch(opts: {
  role: ModelRole;
  client: ProviderClient;
  pick: RolePick;
  match: (model: CatalogModel) => boolean;
  offered?: readonly RolePick[] | null;
}): Promise<CatalogModel | null> {
  if (opts.offered) {
    for (const row of opts.offered) {
      if (row.provider !== opts.pick.provider || row.id === opts.pick.id) continue;
      const model = await loadRoleModel(opts.client, row).catch(() => null);
      if (model && opts.match(model)) return model;
    }
    return null;
  }
  const listed = await opts.client.listModels();
  let probed = 0;
  for (const hit of listed) {
    let model = hit;
    if (!hit.schema) {
      if (probed >= 8) continue;
      probed += 1;
      try {
        const loaded = await opts.client.getModel(hit.id);
        const version = loaded.versionId ? await opts.client.getVersion(hit.id, loaded.versionId) : null;
        model = version ? attachSchema(loaded, version.schema, version.id) : loaded;
      } catch {
        continue;
      }
    }
    if (!roleMatches(opts.role, model.caps)) continue;
    if (!opts.match(model)) continue;
    return model;
  }
  return null;
}

function asPick(model: CatalogModel, fallback: RolePick): RolePick {
  return { provider: model.provider ?? fallback.provider, id: model.id, version: model.versionId };
}

export async function ensureFaceCapable(opts: {
  role: ModelRole;
  client: ProviderClient;
  pick: RolePick;
  model: CatalogModel;
  need: VisualNeed;
  rejectedIds?: readonly string[];
  /** The models a service offers for the role (`rosterModels`): nothing else is ever used in their place. */
  offered?: readonly RolePick[] | null;
}): Promise<{ pick: RolePick; model: CatalogModel; note: string | null }> {
  if (opts.role === "videoPreview" || opts.role === "videoFinal") return resolveVideoModel({ ...opts, need: { visual: opts.need, quality: opts.role === "videoFinal" ? "final" : "draft" } });
  if (!hasVisualNeed(opts.need) && !opts.rejectedIds?.length) return { pick: opts.pick, model: opts.model, note: null };
  const photoreal = opts.need.hasPhotorealFace === true || Boolean(opts.rejectedIds?.length) || opts.need.identity.some((row) => row.role === "identity");
  let pick = opts.pick;
  let model = opts.model;
  let note: string | null = null;
  if (photoreal) {
    const route = planFaceRoute({
      provider: pick.provider,
      id: pick.id,
      role: opts.role,
      hasPhotorealFace: true,
      rejectedIds: opts.rejectedIds,
      offered: opts.offered,
    });
    if (route.blocked) throw invalidInput(route.blocked.message, route.blocked.hint);
    if (route.pick.id !== pick.id) {
      try {
        const loaded = await opts.client.getModel(route.pick.id);
        const version = route.pick.version ? await opts.client.getVersion(route.pick.id, route.pick.version) : loaded.versionId ? await opts.client.getVersion(route.pick.id, loaded.versionId) : null;
        pick = { provider: route.pick.provider, id: route.pick.id, version: version?.id ?? route.pick.version };
        model = version ? attachSchema(loaded, version.schema, version.id) : loaded;
        note = route.note;
      } catch {
        throw invalidInput(`The face model ${route.pick.id} could not be loaded.`, "Check the model in Settings, then try again.");
      }
    }
    if (realFacesOf(pick.provider, pick.id).value === "no") {
      const copy = route.blocked ?? { message: "No model on this key can take real faces.", hint: "Pick another in Settings, or edit the inputs." };
      throw invalidInput(copy.message, copy.hint);
    }
  }
  if (schemaTakesVisuals(model.schema, opts.need)) return { pick, model, note };
  const hit = await firstCatalogMatch({
    role: opts.role,
    client: opts.client,
    pick,
    offered: opts.offered,
    match: (row) =>
      schemaTakesVisuals(row.schema, opts.need) &&
      !(opts.rejectedIds ?? []).includes(row.id) &&
      (!photoreal || realFacesOf(row.provider ?? pick.provider, row.id).value !== "no"),
  });
  if (hit) return { pick: asPick(hit, pick), model: hit, note };
  const copy = missingFaceRole(opts.role);
  throw invalidInput(copy.message, copy.hint);
}

export async function ensureWeightCapable(opts: {
  role: ModelRole;
  client: ProviderClient;
  pick: RolePick;
  model: CatalogModel;
  need: VisualNeed;
  rejectedIds?: readonly string[];
  /** The models a service offers for the role: one with weights is looked for only among them. */
  offered?: readonly RolePick[] | null;
}): Promise<{ pick: RolePick; model: CatalogModel }> {
  const strengths = new Set(opts.need.identity.map((row) => row.strength));
  if (strengths.size <= 1) return { pick: opts.pick, model: opts.model };
  if (schemaHasImageWeights(opts.model.schema) && schemaTakesVisuals(opts.model.schema, opts.need)) {
    return { pick: opts.pick, model: opts.model };
  }
  const hit = await firstCatalogMatch({
    role: opts.role,
    client: opts.client,
    pick: opts.pick,
    offered: opts.offered,
    match: (model) => schemaTakesVisuals(model.schema, opts.need) && schemaHasImageWeights(model.schema) && !(opts.rejectedIds ?? []).includes(model.id) && (!(opts.need.hasPhotorealFace || opts.rejectedIds?.length || opts.need.identity.some(row => row.role === "identity")) || realFacesOf(model.provider ?? opts.pick.provider, model.id).value !== "no"),
  });
  if (hit) return { pick: asPick(hit, opts.pick), model: hit };
  return { pick: opts.pick, model: opts.model };
}

/** Keep characters together before style and the remaining roles. */
export function orderReferenceSlots(slots: ImageSlot[]): ImageSlot[] {
  const groups = new Map<string, number>();
  for (const slot of slots) if (slot.role === "identity") {
    const key = slot.characterSource ?? slot.url;
    if (!groups.has(key)) groups.set(key, groups.size);
  }
  const rank = (slot: ImageSlot) => slot.role === "identity" ? 0 : isStyleSlot(slot) ? 1 : 2;
  return [...slots].sort((a, b) => rank(a) - rank(b) || (a.role === "identity" && b.role === "identity" ? groups.get(a.characterSource ?? a.url)! - groups.get(b.characterSource ?? b.url)! : 0));
}

/**
 * Which pictures a model with room for `cap` gets, as indexes into `slots` in their original order.
 * Every character keeps its first view (the face) before any character gets a second; then one style picture, then the
 * second views, then one setting picture, then the rest as attached. `crowded` marks non-character pictures with people in
 * them: they go last, because their faces can bleed into the cast.
 */
export function fitReferenceSlots(slots: readonly ImageSlot[], cap: number, crowded: ReadonlySet<number> = new Set()): number[] {
  const limit = Number.isFinite(cap) ? Math.max(0, Math.floor(cap)) : slots.length;
  if (slots.length <= limit) return slots.map((_, i) => i);
  const groups = new Map<string, number[]>();
  slots.forEach((slot, i) => {
    if (slot.role !== "identity") return;
    const key = slot.characterSource ?? slot.url;
    groups.set(key, [...(groups.get(key) ?? []), i]);
  });
  const views = (n: number) => [...groups.values()].flatMap((list) => list[n] === undefined ? [] : [list[n]!]);
  const others = slots.map((slot, i) => ({ slot, i })).filter(({ slot }) => slot.role !== "identity");
  const style = others.filter(({ slot }) => isStyleSlot(slot)).map(({ i }) => i);
  const setting = others.filter(({ slot, i }) => slot.role === "scene" && !crowded.has(i)).map(({ i }) => i);
  const deepest = Math.max(0, ...[...groups.values()].map((list) => list.length));
  const order = [
    ...views(0),
    ...style.slice(0, 1),
    ...views(1),
    ...setting.slice(0, 1),
    ...Array.from({ length: Math.max(0, deepest - 2) }, (_, n) => views(n + 2)).flat(),
    ...others.filter(({ i }) => !crowded.has(i)).map(({ i }) => i),
    ...others.filter(({ i }) => crowded.has(i)).map(({ i }) => i),
  ];
  const keep = [...new Set(order)].slice(0, limit);
  return keep.sort((a, b) => a - b);
}

/** How setting pictures are named to the model: the place only, so the people in it are not taken for the cast. */
export const SETTING_USE = "setting only: take the place, light and colour, not its people, faces or clothes";
const OLD_SETTING_USE = "scene only";

/** A legend written before setting pictures were named this way, so drafts made then still match on HD and reshoots. */
export function legacyLegend(legend: string): string {
  return legend.split(SETTING_USE).join(OLD_SETTING_USE);
}

export function imageReferenceLabel(schema: OpenApiSchema | null | undefined, n: number, description = "", modelId?: string): string {
  if (modelId === "kwaivgi/kling-v3-omni-video") return `<<<image_${n}>>>`;
  if (modelId === "kwaivgi/kling-v4.0") return `@image_${n}`;
  if (NAMED_IMAGES in inputProps(schema)) return `@${namedImage(n)}`;
  const text = `${JSON.stringify(schema ?? {})} ${description}`;
  if (/@image_(?:\d|\{)/i.test(text)) return `@image_${n}`;
  return /<<<image_(?:1|\d|\{)/i.test(text) ? `<<<image_${n}>>>` : /@image(?:1|\d|\{)/i.test(text) ? `@image${n}` : /<image_(?:1|\d|\{)/i.test(text) ? `<image_${n}>` : /\bimage_1\b/i.test(text) ? `image_${n}` : `Image ${n}`;
}

/** What a picture, or a clip, makes of the people it is sent: more than one of somebody, nobody's face, or only a part of them. */
export type PictureUse = { copies?: boolean; faceless?: boolean; part?: boolean };
const howOften = (still: PictureUse) => (still.copies ? "Draw as many of them as the words say, in this shot's own poses and place" : still.part ? "Draw only the part of them that the words show, in this shot's own pose and place" : "Draw them once, in this shot's own pose and place");

/**
 * How a person's and a product's picture are named to a picture model for a Planner still: one strict job each. Given a
 * bare "identity" or "object only", a picture model blended the pictures: one object's parts on another, a person
 * drawn twice.
 */
export const STILL_IDENTITY_USE = (who: string, still: PictureUse = {}) => `only who ${who} is: the ${still.faceless ? "" : "face, "}hair, skin tone, build and clothes.${still.faceless ? " Their face is not seen here." : ""} ${howOften(still)}`;
/** The same where they do not look as in it here (`Changed`): the picture gives the face alone, or it wins over the words. */
export const STILL_CHANGED_USE = (who: string, still: PictureUse = {}) => `${still.faceless ? `${who} as they look otherwise: take nothing from it, since their face is not seen here` : `only whose face ${who} has: take the face from it and nothing else`}. The body, size, colours, hair and clothes here are as the words say. ${howOften(still)}`;
export const STILL_OBJECT_USE = "only this object: copy its shape, colour, material and parts as they are, and draw it once, as a separate object; never merge it with another object";

/** `before`: pictures this request sends that the model counts ahead of these (`picturesBeforeReferences`), such as a start frame. */
export function referenceLegend(schema: OpenApiSchema | null | undefined, slots: ImageSlot[], description = "", splitStyle?: boolean, modelId?: string, hideNames = false, strict = false, before = 0, /** Names of those who look different here. */ changed: readonly string[] = [], use: PictureUse = {}): string {
  return legendParts(schema, slots, description, splitStyle, modelId, hideNames, strict, before, changed, use).legend;
}

/**
 * The label each character goes by in the model's own prompt syntax (`<<<image_1>>>`, `@image_1`, `@Element1`, `Image 1`),
 * keyed by the name the person gave them. A name with no picture in this request has no handle.
 */
export function referenceHandles(schema: OpenApiSchema | null | undefined, slots: ImageSlot[], description = "", splitStyle?: boolean, modelId?: string, before = 0): Map<string, string> {
  return legendParts(schema, slots, description, splitStyle, modelId, true, false, before).named;
}

function legendParts(schema: OpenApiSchema | null | undefined, slots: ImageSlot[], description: string, splitStyle: boolean | undefined, modelId: string | undefined, hideNames: boolean, strict = false, before = 0, changed: readonly string[] = [], use: PictureUse = {}): { legend: string; named: Map<string, string> } {
  slots = orderReferenceSlots(slots);
  const handles = new Map<string, string>();
  const things = new Map<string, string>();
  const thing = (slot: ImageSlot, label: string) => { const name = slot.role === "object" ? slot.character?.trim().toLowerCase() : ""; if (name && !things.has(name)) things.set(name, label); };
  const who = (key: string) => hideNames ? "this character" : characters.get(key);
  const looksOther = (key: string) => { const name = slots.find((slot) => slot.role === "identity" && (slot.characterSource ?? slot.url) === key)?.character?.trim().toLowerCase(); return Boolean(name) && changed.some((row) => row.trim().toLowerCase() === name); };
  const identityUse = (key: string) => strict ? (looksOther(key) ? STILL_CHANGED_USE : STILL_IDENTITY_USE)(who(key) ?? "this character", use) : `identity of ${who(key)}, keep ${use.faceless ? "hair, build, clothes" : "face"} and features`;
  const otherUse = (role: string) => strict && role === "object" ? STILL_OBJECT_USE : `${role} only`;
  const finish = (legend: string) => {
    const named = new Map<string, string>();
    for (const [key, handle] of handles) {
      const name = slots.find(slot => slot.role === "identity" && (slot.characterSource ?? slot.url) === key)?.character?.trim().toLowerCase();
      if (name && !named.has(name)) named.set(name, handle);
    }
    // A pictured thing (a product, a prop) goes by its own picture's label too, never by a word meant for people.
    for (const [name, handle] of things) if (!named.has(name)) named.set(name, handle);
    return { legend, named };
  };
  const characters = new Map<string, string>();
  let unnamed = 0;
  for (const slot of slots) if (slot.role === "identity") {
    const key = slot.characterSource ?? slot.url;
    if (!characters.has(key)) characters.set(key, slot.character?.trim() || `Character ${String.fromCharCode(65 + unnamed++)}`);
  }
  const nameCounts = new Map<string, number>();
  for (const name of characters.values()) nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1);
  const nameNumbers = new Map<string, number>();
  for (const [key, name] of characters) {
    if ((nameCounts.get(name) ?? 0) < 2) continue;
    const number = (nameNumbers.get(name) ?? 0) + 1;
    nameNumbers.set(name, number);
    characters.set(key, `${name} (${number})`);
  }
  const props = inputProps(schema);
  const text = `${JSON.stringify(schema ?? {})} ${description}`;
  const useElements = "elements" in props && slots.some((row) => row.role === "identity");
  const motionAppearance = "character_orientation" in props && ("image" in props || "image_url" in props);
  const imageLabel = (n: number) => imageReferenceLabel(schema, n + before, description, modelId);
  const elementLabel = (n: number) => /@element(?:1|\d|\{)/i.test(text) ? `@Element${n}` : `Element ${n}`;
  const split = splitStyle !== false && STYLE_MANY in props && slots.some(isStyleSlot);
  if (useElements) {
    const lines: string[] = [];
    let elementN = 0;
    let imageN = 0;
    const seen = new Set<string>();
    for (const slot of slots) {
      if (slot.role === "identity") {
        const key = slot.characterSource ?? slot.url;
        if (seen.has(key)) continue;
        seen.add(key);
        if (motionAppearance && imageN === 0 && elementN === 0) {
          imageN += 1;
          handles.set(key, imageLabel(imageN));
          lines.push(`${imageLabel(imageN)}: ${identityUse(key)}.`);
          continue;
        }
        elementN += 1;
        handles.set(key, elementLabel(elementN));
        lines.push(`${elementLabel(elementN)}: ${identityUse(key)}.`);
        continue;
      }
      imageN += 1;
      const prefix = split && isStyleSlot(slot) ? (imageLabel(imageN).startsWith("Image ") ? "Style " : "Style ref ") : "";
      const use = isStyleSlot(slot) ? "style only, use its look, not its content" : slot.role === "scene" ? SETTING_USE : otherUse(slot.role);
      thing(slot, imageLabel(imageN));
      lines.push(`${prefix}${imageLabel(imageN)}: ${use}.`);
    }
    return finish(lines.join(" "));
  }
  const groups = split ? [slots.filter(s => !isStyleSlot(s)), slots.filter(isStyleSlot)] : [slots];
  const legend = groups.flatMap(group => {
    const lines: string[] = [];
    for (let i = 0; i < group.length;) {
      const slot = group[i]!;
      let end = i + 1;
      while (end < group.length && group[end]!.role === slot.role && (slot.role !== "object" || (group[end]!.character ?? "") === (slot.character ?? "")) && (slot.role !== "identity" || (group[end]!.characterSource ?? group[end]!.url) === (slot.characterSource ?? slot.url))) end++;
      const first = imageLabel(i + 1);
      const range = end === i + 1 ? first : first.startsWith("Image ") ? `${first}–${end + before}` : `${first}–${imageLabel(end)}`;
      const prefix = split && isStyleSlot(slot) ? (first.startsWith("Image ") ? "Style " : "Style ref ") : "";
      if (slot.role === "identity" && !handles.has(slot.characterSource ?? slot.url)) handles.set(slot.characterSource ?? slot.url, first);
      thing(slot, first);
      const use = slot.role === "identity" ? identityUse(slot.characterSource ?? slot.url) : isStyleSlot(slot) ? "style only, use its look, not its content" : slot.role === "scene" ? SETTING_USE : otherUse(slot.role);
      lines.push(`${prefix}${range}: ${use}.`);
      i = end;
    }
    return lines;
  }).join(" ");
  return finish(legend);
}

/**
 * The prompt with its legend, within the model's limit. Every step before this one sized its additions by an estimate of
 * what follows; only here is the whole prompt known. So when it is too long, the lines Riff added (`droppable`, most
 * important first) go from the end until it fits. Only words that are too long on their own are refused. `nameGrows` is what
 * each name gains on its way to the model: Riff's lines make room for that too, and nothing is refused for it.
 */
export function withReferenceLegend(prompt: string, legend: string, cap: number, droppable: readonly string[] = [], nameGrows = 0): string {
  const join = (words: string) => (!legend || words.endsWith(legend) ? words : `${words}\n\n${legend}`);
  let words = prompt;
  const lines = droppable.map((line) => line.trim()).filter(Boolean);
  const counted = (text: string) => text.length + grown(text, nameGrows);
  while (counted(join(words)) > cap && lines.length) {
    const line = lines.pop()!;
    if (words.includes(line)) words = words.replace(line, "").replace(/[ \t]{2,}/g, " ").replace(/ +\n/g, "\n").trim();
  }
  const next = join(words);
  if (next.length > cap) throw invalidInput("The prompt is too long for Camera and Style.", "Shorten it and try again.");
  return next;
}

export function bindReferencePrompt(input: Record<string, Json>, schema: OpenApiSchema | null | undefined, slots: ImageSlot[], cap: number, legend?: string, droppable: readonly string[] = []): void {
  if (!slots.length) return;
  if (!("prompt" in input)) throw invalidInput("This model cannot describe reference roles.", "Pick a model with a prompt in Settings.");
  const max = declaredMaxLength(inputProps(schema).prompt as JsonSchema | undefined) ?? undefined;
  // The model's own limit when it lists one; Riff's only when it does not.
  input.prompt = withReferenceLegend(String(input.prompt), legend ?? referenceLegend(schema, orderReferenceSlots(slots)), max ?? cap, droppable, "multi_prompt" in inputProps(schema) ? KLING_NAME_GROWS : 0);
}
