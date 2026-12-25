import { collectEnum, inputProps, normalizeOpenApi, schemaScalar, type JsonSchema, type OpenApiSchema } from "./schema.js";
import { ASPECT_RATIOS, type AspectRatio } from "../types.js";

/**
 * Picture sizes, read from each model's own schema. The aspect picked always decides the shape; the size decides how big.
 * - A model that lists size tiers ("1K", "2K", "4K", "1080p", "2048x2048") is asked for the smallest tier that makes at
 *   least a full HD picture (long edge 1920 pixels), and for its largest tier when none reaches that.
 * - A model whose size field takes its own `{ width, height }` (often beside shape presets such as "square_hd") is sent
 *   the width and height of the aspect picked, at one of Riff's sizes (HD, Full HD, 2K, 4K) inside the limits its schema
 *   states; full HD by default. Its presets are never sent: they are small (1024 on the long edge) and would override the
 *   aspect picked.
 * - A model whose size field names shapes only is sent the preset of the shape picked, the larger of two alike.
 * - An aspect field that lists exact frames ("1152x2048") is sent the frame of the shape picked at full HD or above.
 * A model with none of these is left to its own default. The person's own choice always wins.
 *
 * An edit of a picture the person picked no shape for keeps that picture's own shape (`keptShapeInput`): the width and height
 * of that shape where the size field takes them, else the nearest shape the model lists, else its "match the input" or "auto"
 * value where it offers one and no listed shape is close.
 */

/** The long edge of a full HD picture, 1920 × 1080: the size a picture is made at unless the person picks another. */
export const FHD_LONG_EDGE = 1920;

/** The fields a picture model names its size in, in the order Riff fills them (`buildImageInput`). */
export const IMAGE_SIZE_KEYS = ["resolution", "size", "image_size"] as const;

/**
 * The long edge in pixels of a size a model lists: "1K" is 1024 and "2K" 2048 (a picture model's K is 1024 pixels),
 * "1080p" is a 16:9 frame 1080 high, "2048x1152" its larger side. Null for a value that names no size ("auto",
 * "square_hd", "match_input_image").
 */
export function sizeTierEdge(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const v = value.trim().toLowerCase();
  const k = /^(\d+(?:\.\d+)?)\s*k$/.exec(v);
  if (k) return Math.round(Number(k[1]) * 1024);
  const p = /^(\d{3,4})p$/.exec(v);
  if (p) return Math.round((Number(p[1]) * 16) / 9);
  const wh = /^(\d{3,5})\s*[x×*]\s*(\d{3,5})$/.exec(v);
  if (wh) return Math.max(Number(wh[1]), Number(wh[2]));
  return null;
}

/**
 * Sizes Riff offers for a model that takes a picture's own width and height (`{ width, height }`): each names the long edge,
 * as the matching 16:9 frame's height, and the shape comes from the aspect picked. Only those inside the model's stated
 * limits are offered.
 */
export const CUSTOM_SIZE_TIERS = [
  { value: "720p", label: "HD", edge: 1280 },
  { value: "1080p", label: "Full HD", edge: 1920 },
  { value: "1440p", label: "2K", edge: 2560 },
  { value: "2160p", label: "4K", edge: 3840 },
] as const;

/** A size field that takes a picture's own width and height, with the limits its schema lists or states in words. */
export type CustomSize = { key: string; maxEdge: number; minPixels: number; maxPixels: number; multiple: number; maxRatio: number | null };

/** Size presets named by shape ("landscape_16_9", "portrait_4_3", "square_hd"), with the shape each makes. */
const PRESET_SHAPES: Record<string, { ratio: number; rank: number }> = {
  square_hd: { ratio: 1, rank: 2 }, square: { ratio: 1, rank: 1 },
  landscape_16_9: { ratio: 16 / 9, rank: 1 }, portrait_16_9: { ratio: 9 / 16, rank: 1 },
  landscape_4_3: { ratio: 4 / 3, rank: 1 }, portrait_4_3: { ratio: 3 / 4, rank: 1 },
};

function alternatives(prop: JsonSchema | undefined, schemas: Record<string, JsonSchema>): JsonSchema[] {
  if (!prop) return [];
  const resolve = (node: JsonSchema): JsonSchema => {
    const ref = (node as { $ref?: string }).$ref;
    const name = typeof ref === "string" ? ref.split("/").pop() : undefined;
    return name && schemas[name] ? { ...schemas[name], ...node, $ref: undefined } as JsonSchema : node;
  };
  return [prop, ...(prop.anyOf ?? []), ...(prop.oneOf ?? []), ...(prop.allOf ?? [])].map(resolve);
}

function numberIn(text: string, pattern: RegExp): number | null {
  const m = pattern.exec(text);
  return m ? Number(m[1]!.replace(/,/g, "")) : null;
}

/** The field that takes `{ width, height }`, read from the schema: its listed maximums and the limits its words state. */
export function customSizeField(schema: OpenApiSchema | null | undefined): CustomSize | null {
  const schemas = (normalizeOpenApi(schema).components?.schemas ?? {}) as Record<string, JsonSchema>;
  const props = inputProps(schema);
  for (const key of IMAGE_SIZE_KEYS) {
    const object = alternatives(props[key], schemas).find((alt) => alt.properties?.width && alt.properties?.height);
    if (!object) continue;
    const listed = Math.min(...[object.properties!.width!.maximum, object.properties!.height!.maximum].filter((n): n is number => typeof n === "number"), Infinity);
    const words = `${props[key]!.description ?? ""}`;
    // "Total number of pixels must be between 512x512 and 2048x2048", or "total pixels between 655,360 and 8,294,400".
    const area = /between\s+(\d+)\s*x\s*(\d+)\s+and\s+(\d+)\s*x\s*(\d+)/i.exec(words);
    const counted = /pixels\s+between\s+([\d,]+)\s+and\s+([\d,]+)/i.exec(words);
    // Where the model states no most pixels, a size never asks for more than Riff's largest size it can make, as a 16:9 frame
    // (a square 4K is then 2880 × 2880, not 3840 × 3840).
    const largest = [...CUSTOM_SIZE_TIERS].reverse().find((t) => t.edge <= Math.min(listed, numberIn(words, /max(?:imum)?\s+edge\s+(\d+)/i) ?? Infinity));
    const maxPixels = area ? Number(area[3]) * Number(area[4]) : counted ? Number(counted[2]!.replace(/,/g, "")) : largest ? (largest.edge * largest.edge * 9) / 16 : Infinity;
    const minPixels = area ? Number(area[1]) * Number(area[2]) : counted ? Number(counted[1]!.replace(/,/g, "")) : 0;
    const maxEdge = Math.min(listed, numberIn(words, /max(?:imum)?\s+edge\s+(\d+)/i) ?? Infinity);
    const multiple = numberIn(words, /multiples?\s+of\s+(\d+)/i) ?? 16;
    const maxRatio = numberIn(words, /aspect\s+ratio\s*<=?\s*(\d+(?:\.\d+)?)\s*:\s*1/i);
    return { key, maxEdge, minPixels, maxPixels, multiple, maxRatio };
  }
  return null;
}

/** The custom sizes a model can make: those whose 16:9 frame fits its longest edge and its most pixels. */
function customTiers(custom: CustomSize): string[] {
  return CUSTOM_SIZE_TIERS.filter((t) => t.edge <= custom.maxEdge && (t.edge * t.edge * 9) / 16 <= custom.maxPixels).map((t) => t.value);
}

function ratioOf(aspect: string): number {
  const m = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(aspect.trim());
  return m ? Number(m[1]) / Number(m[2]) : 16 / 9;
}

/**
 * Width and height for a custom size at an aspect: the long edge the size names, the short edge from the aspect, both
 * rounded to the multiple the model asks for, and scaled down to fit its most pixels and its longest edge.
 */
export function customDimensions(custom: CustomSize, aspect: string, size: string): { width: number; height: number } {
  const tier = CUSTOM_SIZE_TIERS.find((t) => t.value === size) ?? CUSTOM_SIZE_TIERS[1];
  let ratio = ratioOf(aspect);
  if (custom.maxRatio) ratio = Math.min(Math.max(ratio, 1 / custom.maxRatio), custom.maxRatio);
  const round = (n: number) => Math.max(custom.multiple, Math.round(n / custom.multiple) * custom.multiple);
  const floor = (n: number) => Math.max(custom.multiple, Math.floor(n / custom.multiple) * custom.multiple);
  let long = Math.min(tier.edge, custom.maxEdge);
  const dims = (edge: number, f: (n: number) => number) => (ratio >= 1 ? { width: f(edge), height: f(edge / ratio) } : { width: f(edge * ratio), height: f(edge) });
  let out = dims(long, round);
  if (out.width * out.height > custom.maxPixels) {
    long = long * Math.sqrt(custom.maxPixels / (out.width * out.height));
    out = dims(long, floor);
  }
  // A very long or very tall shape can fall under the fewest pixels the model takes: it is made bigger, never sent too small.
  if (out.width * out.height < custom.minPixels) {
    long = long * Math.sqrt(custom.minPixels / (out.width * out.height));
    const ceil = (n: number) => Math.max(custom.multiple, Math.ceil(n / custom.multiple) * custom.multiple);
    out = dims(Math.min(long, custom.maxEdge), ceil);
  }
  return out;
}

/** The shape preset an aspect asks for: the one closest in shape, the larger of two alike (square_hd over square). */
export function presetForAspect(presets: readonly string[], aspect: string): string | null {
  const want = ratioOf(aspect);
  const known = presets.filter((p) => PRESET_SHAPES[p]);
  if (!known.length) return null;
  const score = (p: string) => Math.abs(Math.log(PRESET_SHAPES[p]!.ratio / want));
  return [...known].sort((a, b) => score(a) - score(b) || PRESET_SHAPES[b]!.rank - PRESET_SHAPES[a]!.rank)[0]!;
}

/** The width over height a shape preset makes; null for a name that is not one. */
export function presetRatio(preset: string): number | null {
  return PRESET_SHAPES[preset]?.ratio ?? null;
}

/** The aspects a list of shape presets makes exactly. */
export function presetAspects(presets: readonly string[], aspects: readonly string[]): string[] {
  return aspects.filter((aspect) => { const p = presetForAspect(presets, aspect); return p !== null && Math.abs(Math.log(presetRatio(p)! / ratioOf(aspect))) < 0.01; });
}

/** The shape presets a size field lists, when it names sizes by shape rather than by size. */
export function shapePresets(schema: OpenApiSchema | null | undefined, key = "image_size"): string[] {
  return collectEnum(inputProps(schema)[key]).filter((v): v is string => typeof v === "string" && Boolean(PRESET_SHAPES[v]));
}

/** Plain words for a size Riff offers: "Full HD" for a custom size, the model's own "2K" or "1080p" otherwise. */
export function sizeLabel(value: string, custom = false): string {
  return custom ? CUSTOM_SIZE_TIERS.find((t) => t.value === value)?.label ?? value : value;
}

function tierField(props: Record<string, JsonSchema>, schema?: OpenApiSchema | null): { key: string; tiers: string[]; custom: CustomSize | null } | null {
  for (const key of IMAGE_SIZE_KEYS) {
    if (!props[key]) continue;
    const tiers = [...new Set(collectEnum(props[key]).filter((v): v is string => sizeTierEdge(v) !== null))];
    if (tiers.length) return { key, tiers, custom: null };
  }
  const custom = schema ? customSizeField(schema) : null;
  if (custom) { const tiers = customTiers(custom); if (tiers.length) return { key: custom.key, tiers, custom }; }
  return null;
}

/**
 * The field a picture model is sized by, with the sizes Riff offers for it: tiers it lists ("2K"), or Riff's own sizes
 * where it takes a width and height (`custom` then holds its limits). Null for a model that offers no size.
 */
export function imageSizeField(schema: OpenApiSchema | null | undefined): { key: string; tiers: string[]; custom: CustomSize | null } | null {
  return tierField(inputProps(schema), schema);
}

/**
 * Whether a size field is left out of a request: the model is sized by the tiers another field lists, with an aspect field for
 * the shape, and this field, of an exact width and height, would override both.
 */
export function overridesSizeTier(schema: OpenApiSchema | null | undefined, key: string): boolean {
  const field = imageSizeField(schema);
  return Boolean(field && !field.custom && field.key !== key && inputProps(schema).aspect_ratio && customSizeField(schema)?.key === key);
}

/**
 * For an aspect field that lists exact frames beside its shapes ("16:9", "2048x1152", "3840x2160"): the frame of the shape
 * picked that the model is sent, the smallest at full HD or above, else the largest of that shape. Null when the field lists
 * no frame of that shape, and the shape itself is sent.
 */
export function aspectFrame(schema: OpenApiSchema | null | undefined, aspect: string): string | null {
  const want = ratioOf(aspect);
  const frames = collectEnum(inputProps(schema).aspect_ratio).flatMap((value) => {
    const m = typeof value === "string" ? /^(\d{3,5})x(\d{3,5})$/.exec(value.trim()) : null;
    if (!m) return [];
    const width = Number(m[1]), height = Number(m[2]);
    return Math.abs(Math.log(width / height / want)) < 0.01 ? [{ value: value as string, edge: Math.max(width, height) }] : [];
  });
  if (!frames.length) return null;
  const atLeast = frames.filter((f) => f.edge >= FHD_LONG_EDGE).sort((a, b) => a.edge - b.edge)[0];
  return (atLeast ?? frames.sort((a, b) => b.edge - a.edge)[0]!).value;
}

/** The size tiers a picture model's schema lists (or the custom sizes it can make), in Riff's values; empty when none. */
export function imageSizeTiers(schema: OpenApiSchema | null | undefined): string[] {
  return tierField(inputProps(schema), schema)?.tiers ?? [];
}

/** The default among listed tiers: the smallest at or above full HD, else the largest. Null when none is listed. */
export function defaultSizeTier(tiers: readonly string[]): string | null {
  const sized = tiers.flatMap((value) => { const edge = sizeTierEdge(value); return edge === null ? [] : [{ value, edge }]; });
  if (!sized.length) return null;
  const atLeast = sized.filter((t) => t.edge >= FHD_LONG_EDGE).sort((a, b) => a.edge - b.edge)[0];
  return (atLeast ?? sized.sort((a, b) => b.edge - a.edge)[0]!).value;
}

/** The size a picture model is asked for when the person names none; null when its schema lists no tiers. */
export function defaultImageSize(schema: OpenApiSchema | null | undefined): string | null {
  return defaultSizeTier(imageSizeTiers(schema));
}

/**
 * The size tier a built request carries, read from the model input Riff built, to price that call: undefined when the
 * request names no size the model lists as a tier (the model then makes its own default, priced at the listed top).
 */
export function requestedImageSize(schema: OpenApiSchema | null | undefined, input: unknown): string | undefined {
  const field = tierField(inputProps(schema), schema);
  const body = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const sent = field ? body[field.key] : undefined;
  if (field?.custom) {
    // A width and height: the smallest offered size whose long edge holds it.
    const dims = sent && typeof sent === "object" ? (sent as { width?: unknown; height?: unknown }) : null;
    if (typeof dims?.width !== "number" || typeof dims.height !== "number") return undefined;
    const long = Math.max(dims.width, dims.height);
    return CUSTOM_SIZE_TIERS.find((t) => field.tiers.includes(t.value) && t.edge >= long)?.value;
  }
  return typeof sent === "string" && field!.tiers.includes(sent) ? sent : undefined;
}

/**
 * The size tier a request with this size would carry (the person's choice, else the default), for a price shown before
 * the call. It reads the schema the same way the request does, so the price shown is the price held.
 */
export function pricedImageSize(schema: OpenApiSchema | null | undefined, chosen?: string | null): string | undefined {
  const field = tierField(inputProps(schema), schema);
  if (!field) return undefined;
  const wanted = chosen && chosen !== "model default" ? chosen : defaultSizeTier(field.tiers);
  if (!wanted) return undefined;
  // A custom size is asked for as one of Riff's own sizes; a size the model does not take falls back to the default.
  if (field.custom) return field.tiers.includes(wanted) ? wanted : defaultSizeTier(field.tiers) ?? undefined;
  const sent = schemaScalar(inputProps(schema)[field.key], wanted);
  return typeof sent === "string" && field.tiers.includes(sent) ? sent : undefined;
}

/**
 * Whether a built picture request is at the model's default size or smaller (the size `defaultImageSize` picks). A model
 * that lists no size tiers is always at its default. A request that names no listed size on a model that lists some is
 * not: the model then makes a size Riff did not choose.
 */
export function atDefaultImageSize(schema: OpenApiSchema | null | undefined, input: unknown): boolean {
  const field = tierField(inputProps(schema), schema);
  if (!field) return true;
  const sent = requestedImageSize(schema, input);
  const fallback = defaultSizeTier(field.tiers);
  if (!sent || !fallback) return false;
  return sizeTierEdge(sent)! <= sizeTierEdge(fallback)!;
}

/** Whether a size chosen on screen is at most the default among the sizes a model lists (true when it lists none). */
export function withinDefaultSize(sizes: readonly string[], value: string | null | undefined): boolean {
  const fallback = defaultSizeTier(sizes);
  if (!fallback) return true;
  const edge = sizeTierEdge(value);
  return edge !== null && sizes.includes(value!) && edge <= sizeTierEdge(fallback)!;
}

/** A picture's own width and height in pixels. */
export type PictureShape = { width: number; height: number };

/**
 * How far a listed shape may be from a picture's own and still be sent for it: 3% in width over height. Further off, a model
 * that offers to match the input picture is asked to, so the picture is neither squeezed nor cropped.
 */
export const SHAPE_FIT = 0.03;

/** The values a field lists that ask the model to make the input picture's own shape, in the order Riff prefers them. */
const MATCH_INPUT_VALUES = ["match_input_image", "match_input", "auto"] as const;

/** Width over height of a listed shape: "16:9", or an exact frame "2048x1152". Null for words ("auto", "square_hd"). */
export function shapeRatio(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const m = /^(\d+(?:\.\d+)?)\s*[:x×]\s*(\d+(?:\.\d+)?)$/.exec(value.trim());
  return m && Number(m[1]) > 0 && Number(m[2]) > 0 ? Number(m[1]) / Number(m[2]) : null;
}

function apart(a: number, b: number): number {
  return Math.abs(Math.log(a / b));
}

function fits(a: number, b: number): boolean {
  return apart(a, b) <= Math.log(1 + SHAPE_FIT);
}

/** Riff's aspect nearest a picture's own shape, to record with the job and show; the model is sent the shape itself. */
export function nearestAspectRatio(shape: PictureShape): AspectRatio {
  const want = shape.width / shape.height;
  return [...ASPECT_RATIOS].sort((a, b) => apart(shapeRatio(a)!, want) - apart(shapeRatio(b)!, want))[0]!;
}

/**
 * The listed value for a shape: of the listed shapes nearest it, an exact frame at full HD or above (the smallest such), else
 * the largest frame, else the shape itself ("16:9"). Null when the list names no shape.
 */
function nearestListed(values: readonly unknown[], want: number): { value: string; fits: boolean } | null {
  const shaped = values.flatMap((value) => { const ratio = shapeRatio(value); return ratio === null ? [] : [{ value: value as string, ratio }]; });
  if (!shaped.length) return null;
  const best = [...shaped].sort((a, b) => apart(a.ratio, want) - apart(b.ratio, want))[0]!;
  const same = shaped.filter((item) => apart(item.ratio, best.ratio) < 0.01);
  const frames = same.flatMap((item) => { const m = /^(\d+)\s*x\s*(\d+)$/.exec(item.value.trim()); return m ? [{ value: item.value, edge: Math.max(Number(m[1]), Number(m[2])) }] : []; });
  const frame = frames.filter((f) => f.edge >= FHD_LONG_EDGE).sort((a, b) => a.edge - b.edge)[0] ?? [...frames].sort((a, b) => b.edge - a.edge)[0];
  const named = same.find((item) => item.value.includes(":"));
  return { value: frame?.value ?? named?.value ?? best.value, fits: fits(best.ratio, want) };
}

function matchInputValue(values: readonly unknown[]): string | null {
  return MATCH_INPUT_VALUES.find((value) => values.includes(value)) ?? null;
}

/**
 * The size and shape fields of a picture edit that keeps the source picture's own shape, read from the model's schema:
 * - a size field that takes a width and height gets the picture's shape at the size asked (`size`, a value the field
 *   offers; its default otherwise);
 * - an aspect field gets the listed shape nearest the picture's, as its exact frame where it lists frames, when that is
 *   within `SHAPE_FIT`; else its "match the input" or "auto" value where it lists one; else the nearest listed shape;
 * - a separate yes-or-no "match the input" field is turned on when no listed shape is close;
 * - a size field that names shapes ("portrait_4_3") gets the nearest preset, or its "auto" when none is close.
 * Only fields the schema lists are set, and only with values it lists. Size tiers ("2K") are left to the caller.
 */
export function keptShapeInput(schema: OpenApiSchema | null | undefined, shape: PictureShape, size: string): Record<string, string | boolean | { width: number; height: number }> {
  const props = inputProps(schema);
  const want = shape.width / shape.height;
  const out: Record<string, string | boolean | { width: number; height: number }> = {};
  let close = false;
  const aspectField = props.aspect_ratio;
  if (aspectField) {
    const listed = collectEnum(aspectField);
    if (!listed.length) {
      // A free field: Riff's aspect nearest the picture.
      const value = nearestAspectRatio(shape);
      out.aspect_ratio = value;
      close = fits(shapeRatio(value)!, want);
    } else {
      const near = nearestListed(listed, want);
      const match = matchInputValue(listed);
      close = Boolean(near?.fits);
      if (near?.fits) out.aspect_ratio = near.value;
      else if (match) out.aspect_ratio = match;
      else if (near) out.aspect_ratio = near.value;
    }
  }
  const field = imageSizeField(schema);
  if (field?.custom) {
    out[field.key] = customDimensions(field.custom, `${shape.width}:${shape.height}`, field.tiers.includes(size) ? size : defaultSizeTier(field.tiers) ?? "1080p");
    close = true;
  }
  const presets = shapePresets(schema);
  if (presets.length && !(field?.custom && field.key === "image_size") && !overridesSizeTier(schema, "image_size")) {
    const preset = presetForAspect(presets, `${shape.width}:${shape.height}`)!;
    const auto = matchInputValue(collectEnum(props.image_size));
    const near = fits(presetRatio(preset)!, want);
    out.image_size = near || !auto ? preset : auto;
    close = close || near;
  }
  const matchField = props.match_input_image;
  if (!close && matchField && (matchField.type === "boolean" || collectEnum(matchField).includes(true))) out.match_input_image = true;
  return out;
}
