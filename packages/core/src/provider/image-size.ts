import { collectEnum, inputProps, schemaScalar, type JsonSchema, type OpenApiSchema } from "./schema.js";

/**
 * Picture sizes, read from each model's own schema. A model that lists size tiers ("1K", "2K", "4K", "1080p", "2048x2048")
 * is asked for the smallest tier that makes at least a full HD picture (long edge 1920 pixels), and for its largest tier
 * when none reaches that. A model that lists no tiers is left to its own default. The person's own choice always wins.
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

function tierField(props: Record<string, JsonSchema>): { key: string; tiers: string[] } | null {
  for (const key of IMAGE_SIZE_KEYS) {
    if (!props[key]) continue;
    const tiers = [...new Set(collectEnum(props[key]).filter((v): v is string => sizeTierEdge(v) !== null))];
    if (tiers.length) return { key, tiers };
  }
  return null;
}

/** The size tiers a picture model's schema lists, in its own spelling; empty when it lists none. */
export function imageSizeTiers(schema: OpenApiSchema | null | undefined): string[] {
  return tierField(inputProps(schema))?.tiers ?? [];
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
  const field = tierField(inputProps(schema));
  const body = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const sent = field ? body[field.key] : undefined;
  return typeof sent === "string" && field!.tiers.includes(sent) ? sent : undefined;
}

/**
 * The size tier a request with this size would carry (the person's choice, else the default), for a price shown before
 * the call. It reads the schema the same way the request does, so the price shown is the price held.
 */
export function pricedImageSize(schema: OpenApiSchema | null | undefined, chosen?: string | null): string | undefined {
  const field = tierField(inputProps(schema));
  if (!field) return undefined;
  const wanted = chosen && chosen !== "model default" ? chosen : defaultSizeTier(field.tiers);
  if (!wanted) return undefined;
  const sent = schemaScalar(inputProps(schema)[field.key], wanted);
  return typeof sent === "string" && field.tiers.includes(sent) ? sent : undefined;
}

/**
 * Whether a built picture request is at the model's default size or smaller (the size `defaultImageSize` picks). A model
 * that lists no size tiers is always at its default. A request that names no listed size on a model that lists some is
 * not: the model then makes a size Riff did not choose.
 */
export function atDefaultImageSize(schema: OpenApiSchema | null | undefined, input: unknown): boolean {
  const field = tierField(inputProps(schema));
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
