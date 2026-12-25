import { FAL_PAGE_BASE, readFalModelPage } from "./fal/page.js";
import type { ActiveProvider } from "../deployment.js";
import { MODEL_LISTS, type NewListedModel } from "./new-models-list.js";
import { refuseLiveFetch } from "./live-mode.js";
import { MODEL_PAGE_BASE, readModelPage } from "./replicate/page.js";
import { capabilitiesFromSchema, inputProps, nestedMaxItems, type JsonSchema, type OpenApiSchema } from "./schema.js";
import { imageSizeTiers } from "./image-size.js";
import { START_FRAME_KEYS, END_FRAME_KEYS } from "./face.js";
import { falListedRates, replicateListedRates } from "./listed-prices.js";

/**
 * What a model Riff does not have yet makes, takes and costs, read from its own public page. No key and no paid call: plain GETs of
 * public pages, for a model that `new-models-list.ts` found.
 */

export type NewModelFacts = {
  title: string;
  url: string;
  /** What it makes. Null where its page does not settle it. */
  kind: "Video" | "Pictures" | "Sound" | "Words" | null;
  /** What it makes and takes, a line each, from its own schema. */
  takes: string[];
  /** Its price in words. Null when its page gives none Riff can read: it is then said to need checking, never guessed. */
  price: string | null;
  /** True where the provider itself marks it for commercial use. Null where only its maker's terms can say. */
  commercial: true | null;
  /** The day its provider published it, "2026-12-14". */
  published: string | null;
};

const REFERENCE_PICTURES = ["reference_images", "reference_image_urls", "image_urls", "image_input", "input_images", "images", "image_references"];
const REFERENCE_CLIPS = ["reference_videos", "reference_video_urls", "video_urls", "video_references"];
const RECORDINGS = ["reference_audio_urls", "audio_urls", "audio_references", "reference_audios"];

const words = (prop: JsonSchema): string => [prop.description ?? "", ...[...(prop.anyOf ?? []), ...(prop.oneOf ?? [])].map(words)].join(" ");
/** The most a list field takes: the number it lists, else the one its words state. */
function most(props: Record<string, JsonSchema>, keys: readonly string[], what: RegExp): number | null {
  for (const key of keys) {
    const prop = props[key];
    if (!prop) continue;
    const said = [...words(prop).matchAll(/\b(?:up to|maximum of|max(?:imum)?|1 to)\s+(\d{1,3})\s+(?:reference\s+)?([a-z]+)/gi)].find((hit) => what.test(hit[2]!));
    const n = nestedMaxItems(prop) ?? (said ? Number(said[1]) : null);
    if (n) return n;
  }
  return null;
}

/** What a provider's own category says a model makes: "image-to-video" is video. */
export function kindOfCategory(category: string | null): NewModelFacts["kind"] {
  const makes = /(?:^|-to-)(video|image|audio|speech|music|text)$/.exec(category ?? "")?.[1];
  return !makes ? (category === "llm" || category === "vision" ? "Words" : null) : makes === "video" ? "Video" : makes === "image" ? "Pictures" : makes === "text" ? "Words" : "Sound";
}

/**
 * What a model makes and takes, from the schemas of its endpoints, richest first. `said`: what its provider says it makes, which
 * wins. A schema alone settles video and pictures only where it names a length, a size or a price for one; many answer with a bare
 * link that could be anything, and then the kind is left out.
 */
export function takesOf(schemas: ReadonlyArray<{ id: string; schema: OpenApiSchema }>, said: NewModelFacts["kind"] = null, rates: Record<string, string> = {}): Pick<NewModelFacts, "kind" | "takes"> {
  const read = schemas.map(({ id, schema }) => ({ schema, props: inputProps(schema), caps: capabilitiesFromSchema(schema, id) }));
  const makes = (test: (caps: (typeof read)[number]["caps"]) => boolean) => read.some((row) => test(row.caps));
  const perPicture = Object.keys(rates).some((key) => key.startsWith("usd_per_image")), sized = read.some((row) => imageSizeTiers(row.schema).length > 0);
  const kind = said ?? (makes((caps) => caps.videoOut) ? "Video" : makes((caps) => caps.imageOut) && (perPicture || sized) ? "Pictures" : makes((caps) => caps.textOut) ? "Words" : null);
  if (kind !== "Video" && kind !== "Pictures") return { kind, takes: [] };
  const top = (n: Array<number | null>) => Math.max(0, ...n.map((row) => row ?? 0));
  const props = Object.assign({}, ...read.map((row) => row.props)) as Record<string, JsonSchema>;
  const pictures = top(read.map((row) => most(row.props, REFERENCE_PICTURES, /^(?:images?|pictures?|stills?)$/i)));
  const takes: string[] = [];
  if (kind === "Video") {
    const out = read.map((row) => row.caps.output);
    const least = out.flatMap((row) => row.min ?? row.durations[0] ?? []), longest = top(out.flatMap((row) => [row.max, ...row.durations]));
    const sizes = out.flatMap((row) => (row.resolutions === "none" ? [] : row.resolutions)).sort((a, b) => lines(b) - lines(a));
    const length = longest ? (least.length ? `${Math.max(1, Math.min(...least))} to ${longest} s` : `Up to ${longest} s`) : "";
    const size = sizes[0] ? `up to ${sizes[0].toUpperCase().replace("P", "p")}` : "";
    if (length || size) takes.push([length, size].filter(Boolean).join(", "));
    const clips = most(props, REFERENCE_CLIPS, /^(?:videos?|clips?)$/i), sounds = most(props, RECORDINGS, /^(?:files?|audios?|recordings?|clips?)$/i);
    const beside = [pictures && `${pictures} ${pictures === 1 ? "picture" : "pictures"}`, clips && `${clips} ${clips === 1 ? "clip" : "clips"}`, sounds && `${sounds} ${sounds === 1 ? "recording" : "recordings"}`].filter(Boolean);
    if (beside.length) takes.push(beside.join(", "));
    const starts = START_FRAME_KEYS.some((key) => key in props), ends = END_FRAME_KEYS.some((key) => key in props);
    if (starts || ends) takes.push(starts && ends ? "Start and end picture" : starts ? "Start picture" : "End picture");
  } else {
    const tiers = read.map((row) => imageSizeTiers(row.schema)).sort((a, b) => b.length - a.length)[0] ?? [];
    if (tiers.length) takes.push(tiers.length > 1 ? `${tiers[0]} to ${tiers.at(-1)}` : tiers[0]!);
    if (pictures) takes.push(`${pictures} ${pictures === 1 ? "picture" : "pictures"}`);
  }
  return { kind, takes };
}

/** A size's lines, to rank them: "2k" over "1080p", "4k" over both. */
function lines(size: string): number {
  const n = Number.parseFloat(size);
  return /k$/i.test(size) ? n * 720 : n || 0;
}

const usd = (n: number) => `$${Number(n.toPrecision(4))}`;
/** A model's rates as one plain price, at the size people make most; null where they hold none for one call. */
export function priceInWords(rates: Record<string, string>): string | null {
  const at = (key: string) => (Number(rates[key]) > 0 ? Number(rates[key]) : null);
  for (const size of ["720p", "768p", "1080p", "480p"]) { const n = at(`usd_per_second_${size}`); if (n) return `${usd(n)} a second at ${size}`; }
  const second = at("usd_per_second"); if (second) return `${usd(second)} a second`;
  for (const size of ["2k", "1080p", "1k"]) { const n = at(`usd_per_image_${size}`); if (n) return `${usd(n)} a picture at ${size.toUpperCase().replace("P", "p")}`; }
  const image = at("usd_per_image"); if (image) return `Up to ${usd(image)} a picture`;
  const letters = at("usd_per_character"); if (letters) return `${usd(letters * 1000)} per 1,000 characters`;
  const run = at("usd_per_run"); return run ? `${usd(run)} a run` : null;
}

/** The endpoints read for what a model takes: the one for references, and the one that starts from a picture. */
function worthReading({ endpoints }: NewListedModel): string[] {
  const order = [/\/reference-to-video$/, /\/image-to-video$/, /\/edit$/, /\/text-to-(?:video|image)$/];
  const rank = (id: string) => { const at = order.findIndex((task) => task.test(id)); return at < 0 ? order.length : at; };
  return [...endpoints].sort((a, b) => rank(a) - rank(b)).slice(0, 2);
}

const FAL_SCHEMA = "https://fal.ai/api/openapi/queue/openapi.json";
/** "bytedance/seedance-2.6/flash" as a name, for a page that gives none. */
const nameFromId = (id: string) => id.split("/").slice(1).join(" ").replace(/[-_]+/g, " ").replace(/\b\p{L}/gu, (letter) => letter.toUpperCase()).replace(/\bGpt\b/g, "GPT");

/** Reads a new model's own public page. Whatever it does not say is left out, and null means no page could be read. */
export async function readNewModel(provider: ActiveProvider, listed: NewListedModel, opts: { fetch: typeof fetch; timeoutMs: number }): Promise<NewModelFacts | null> {
  const ids = worthReading(listed), first = ids[0] ?? listed.model;
  if (provider === "replicate") {
    const page = await readModelPage(first, opts);
    if (!page) return null;
    const rates = { ...page.rates, ...replicateListedRates(first) };
    return { title: nameFromId(listed.model), url: `${MODEL_PAGE_BASE}/${first}`, ...takesOf(page.schema ? [{ id: first, schema: page.schema }] : [], null, rates), price: priceInWords(rates), commercial: null, published: null };
  }
  const [pages, schemas] = await Promise.all([
    Promise.all(ids.map(async (id) => ({ id, page: (await readFalModelPage(id, opts)).page }))),
    Promise.all(ids.map(async (id) => ({ id, schema: await json(`${FAL_SCHEMA}?endpoint_id=${encodeURIComponent(id)}`, opts) }))),
  ]);
  const page = pages.find((row) => row.page)?.page ?? null;
  if (!page) return null;
  const said = kindOfCategory(page.category), takes = takesOf(schemas.flatMap((row) => (row.schema ? [{ id: row.id, schema: row.schema }] : [])), said);
  const price = pages.map((row) => priceInWords({ ...(row.page?.rates ?? {}), ...falListedRates(row.id) })).find(Boolean) ?? null;
  return {
    // Its title names the task too ("HappyWan Image to Video"), which is one of several.
    title: page.title?.replace(/[\s([]+(?:text|image|reference|video)[\s-]to[\s-](?:video|image)\)?$|\s+(?:edit|image editing)$/i, "").trim() || nameFromId(listed.model),
    url: `${FAL_PAGE_BASE}/${first}`,
    ...takes,
    // A category of its own ("vision tools", "3d") is not words, whatever its schema looks like.
    kind: takes.kind === "Words" ? said : takes.kind,
    price,
    commercial: page.licence === "commercial" ? true : null,
    published: page.published,
  };
}

async function json(url: string, opts: { fetch: typeof fetch; timeoutMs: number }): Promise<OpenApiSchema | null> {
  try {
    refuseLiveFetch(opts.fetch, url);
    const res = await opts.fetch(url, { signal: AbortSignal.timeout(opts.timeoutMs) });
    const body = res.ok ? ((await res.json()) as unknown) : null;
    return body && typeof body === "object" && !Array.isArray(body) ? (body as OpenApiSchema) : null;
  } catch { return null; }
}

/** One provider's list page, or null when it cannot be read. */
export async function readModelList(provider: ActiveProvider, opts: { fetch: typeof fetch; timeoutMs: number }): Promise<string | null> {
  try {
    refuseLiveFetch(opts.fetch, MODEL_LISTS[provider].url);
    const res = await opts.fetch(MODEL_LISTS[provider].url, { signal: AbortSignal.timeout(opts.timeoutMs) });
    return res.ok ? await res.text() : null;
  } catch { return null; }
}
