import { refuseLiveFetch } from "../live-mode.js";
import { falTariff } from "../listed-prices.js";

/**
 * Reads what a public Fal model page (`https://fal.ai/models/{endpoint}`) says a call costs, with no key and no paid call.
 *
 * Fal's own price list needs the account's key and, for a model billed by what it uses (a partner's tokens, "units"), gives
 * nothing Riff can turn into a price for one call. The page carries two things in the data it is drawn from:
 *   - the endpoint's billing record (`endpointBilling`: a unit and a price for it);
 *   - the price line people read on the page (`pricingInfoOverride`), such as "$0.04 per generated image at 1K resolution".
 * The price line is what a person pays, so it wins; the billing record counts only where its unit is one Riff can read.
 */

export const FAL_PAGE_BASE = "https://fal.ai/models";

export type FalPageModel = {
  id: string;
  title: string | null;
  /** The billing record's unit ("images", "seconds", "units" …) and its price, as the page gives them. */
  billingUnit: string | null;
  billingUsd: number | null;
  /** The page's price line, as plain text. Null when the page has none. */
  note: string | null;
  licence: string | null;
  deprecated: boolean;
  /** What Fal lists it as: "image-to-video", "text-to-audio". Null when the page does not say. */
  category: string | null;
  /** The day Fal published it, "2026-12-14". Null when the page does not say. */
  published: string | null;
  /** The price line, else the billing record, as Riff's tariff keys; empty when neither gives a price Riff can read. */
  rates: Record<string, string>;
};

const ID = /^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+$/;

/** The page's embedded data, with the escaping of its streamed payload taken off, so its fields read as plain JSON. */
function unescaped(html: string): string {
  return html.replace(/\\\\"/g, '"').replace(/\\"/g, '"');
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function jsonString(raw: string): string | null {
  try {
    const value = JSON.parse(raw) as unknown;
    return typeof value === "string" ? value : null;
  } catch {
    return null;
  }
}

/** The page's own model record for `endpoint`: the `model` object beside `"endpointId":"<endpoint>"`. */
function modelRecord(text: string, endpoint: string): string | null {
  const head = new RegExp(`"endpointId":"${escapeRe(endpoint)}","model":\\{"id":"${escapeRe(endpoint)}",`).exec(text);
  if (!head) return null;
  const at = head.index + head[0].indexOf("{");
  // The record ends where the page's model data or the next model's record begins.
  const rest = text.slice(at + 1);
  const end = rest.search(/"modelData":|\{"id":"[^"]+","(?:discovery|modelId)":/);
  return text.slice(at, end < 0 ? at + 8000 : at + 1 + end);
}

function field(record: string, name: string): string | null {
  const m = new RegExp(`"${name}":("(?:[^"\\\\]|\\\\.)*")`).exec(record);
  if (!m) return null;
  const value = jsonString(m[1]!);
  return value && value !== "$undefined" ? value : null;
}

/** The page's price line as plain text: no bold marks, line breaks as spaces. */
export function plainNote(note: string): string {
  return note.replace(/\*\*/g, "").replace(/\\n|\n/g, " ").replace(/\s+/g, " ").trim();
}

const AMOUNT = /\$\s*([0-9]+(?:\.[0-9]+)?)/g;

type Unit = "image" | "second" | "run" | "character" | "skip";

/** What one price in a price line is for, from the words around it; null when they do not say. */
function unitOf(words: string): { unit: Unit; per: number } | null {
  const w = words.toLowerCase();
  // A price by the token or for a million of something is a rate, not the price of one call: Riff cannot price one call from it.
  if (/tokens?\b|per\s*1m\b|per\s+million|\bmillion\b/.test(w)) return { unit: "skip", per: 1 };
  // Sizes in pixels or frames need the output's size or frame rate, which a price line does not give.
  if (/megapixel|\bmp\b|pixels?\b|frames?\b/.test(w)) return { unit: "skip", per: 1 };
  const characters = /(?:per|each|every)\s+(?:([0-9][0-9,]*)\s*(k)?\s+)?characters?\b/.exec(w);
  if (characters) return { unit: "character", per: (characters[1] ? Number(characters[1].replace(/,/g, "")) : 1) * (characters[2] ? 1000 : 1) };
  const block = /\b(?:per|each|every)\s+([0-9]+(?:\.[0-9]+)?)\s*(s|secs?|seconds?|mins?|minutes?)\b/.exec(w);
  if (block) return { unit: "second", per: Number(block[1]) * (block[2]!.startsWith("m") ? 60 : 1) };
  if (/\b(?:per|each|every|a)\s+(?:(?:output|generated)\s+)?(?:(?:audio|video|sound)\s+)?minute\b|\/\s*min\b/.test(w)) return { unit: "second", per: 60 };
  if (/\b(?:per|each|every|a)\s+second\b|\/\s*s(?:ec)?\b|\bper\s+sec\b/.test(w)) return { unit: "second", per: 1 };
  if (/\b(?:per|each|every|an?)\s+(?:(?:generated|output|edited|resulting|processed)\s+)?(?:images?|pictures?|photos?)\b/.test(w)) return { unit: "image", per: 1 };
  if (/\b(?:per|each|every|an?)\s+(?:(?:generated|output)\s+)?(?:requests?|runs?|generations?|calls?|videos?|clips?|pieces?|songs?|tracks?)\b/.test(w)) return { unit: "run", per: 1 };
  return null;
}

const SIZE = /\b([0-9]{3,4}p|[1-8]k)\b/gi;

/**
 * The output size a price names, lower case: the first in the words after it, up to the next comma ("$0.04 per image at 1K,"),
 * else the last in the words before it ("Upscaling to 1080p costs $0.0072/s"). Null when it names none.
 */
function sizeOf(after: string, before: string): string | null {
  const next = [...(after.split(/[,;]/)[0] ?? "").matchAll(SIZE)][0];
  if (next) return next[1]!.toLowerCase();
  const last = [...before.matchAll(SIZE)].pop();
  return last ? last[1]!.toLowerCase() : null;
}

/** Whether a price is for output with sound: "audio on", "with audio"; "audio off" and "without audio" are not. */
function withAudio(words: string): boolean {
  const w = words.toLowerCase();
  if (/audio\s*(?:off|disabled)|without\s+(?:audio|sound)|no\s+(?:audio|sound)/.test(w)) return false;
  return /audio\s*(?:on|enabled)|with\s+(?:audio|sound)|\bvoice\s+on\b/.test(w);
}

/**
 * A page's price line as tariff keys. Each dollar amount is read with the words after it (to the next amount), else the words
 * before it, else the unit of the amount before it in the same sentence. Worked examples are not prices. Where several prices land on one key the top one is kept, so an estimate never under-reports: an image price
 * gets a bare `usd_per_image` at the top of its range, written first, and one per size it names; a price per second gets a
 * bare key only where it names no size.
 */
export function falRatesFromNote(note: string | null | undefined): Record<string, string> {
  if (!note) return {};
  // Worked examples ("For example, a 5s video costs $0.56", "For $1 you can run it about 4 times") are not prices.
  const text = plainNote(note)
    .replace(/\b(?:for example|for instance|e\.g\.)[^.!?]*[.!?]?/gi, " ")
    .replace(/\bfor \$\s*[0-9.]+,?\s+you can[^.!?]*[.!?]?/gi, " ");
  const best = new Map<string, number>();
  const put = (key: string, usd: number) => { if (Number.isFinite(usd) && usd > 0 && (!best.has(key) || usd > best.get(key)!)) best.set(key, usd); };
  for (const sentence of text.split(/(?<=[.!?;])\s+(?=[A-Z0-9(])/)) {
    // Prices matched to a list elsewhere in the sentence ("($0.07, $0.14 for 1080p, 2K respectively)") cannot be read in place.
    if (/\brespectively\b/i.test(sentence)) continue;
    const amounts = [...sentence.matchAll(AMOUNT)];
    let previous: { unit: Unit; per: number } | null = null;
    amounts.forEach((m, i) => {
      const start = m.index!;
      const end = start + m[0].length;
      const before = sentence.slice(i === 0 ? 0 : amounts[i - 1]!.index! + amounts[i - 1]![0].length, start);
      const after = sentence.slice(end, i + 1 < amounts.length ? amounts[i + 1]!.index! : sentence.length);
      const unit = unitOf(after) ?? unitOf(before) ?? previous;
      previous = unit;
      if (!unit || unit.unit === "skip") return;
      const usd = Number(m[1]) / unit.per;
      const size = sizeOf(after, before);
      if (unit.unit === "image") {
        put("usd_per_image", usd);
        if (size) put(`usd_per_image_${size}`, usd);
      } else if (unit.unit === "second") {
        put(`usd_per_second${size ? `_${size}` : ""}${withAudio(after) ? "_audio" : ""}`, usd);
      } else if (unit.unit === "character") {
        put("usd_per_character", usd);
      } else {
        put("usd_per_run", usd);
      }
    });
  }
  // A price per second with sound and none without is the price for every second (sound is the only way it is offered).
  if (best.has("usd_per_second_audio") && !best.has("usd_per_second")) put("usd_per_second", best.get("usd_per_second_audio")!);
  const keys = [...best.keys()].sort((a, b) => (a === "usd_per_image" ? -1 : b === "usd_per_image" ? 1 : a.localeCompare(b)));
  return Object.fromEntries(keys.map((key) => [key, String(Number(best.get(key)!.toPrecision(10)))]));
}

/** Reads a Fal model page. Null when the page has no record for `endpoint` (a page layout Riff does not know, or no such model). */
export function parseFalModelPage(html: string, endpoint: string): FalPageModel | null {
  if (!ID.test(endpoint)) return null;
  const text = unescaped(html);
  const record = modelRecord(text, endpoint);
  if (!record) return null;
  const billing = new RegExp(`"endpointBilling":\\{"endpoint":"${escapeRe(endpoint)}","billing_unit":"([^"]*)","price":([0-9.eE+-]+)`).exec(text);
  const billingUnit = billing ? billing[1]! : null;
  const billingUsd = billing && Number.isFinite(Number(billing[2])) ? Number(billing[2]) : null;
  const raw = field(record, "pricingInfoOverride");
  const note = raw ? plainNote(raw) : null;
  return {
    id: endpoint,
    title: field(record, "title"),
    billingUnit,
    billingUsd,
    note,
    licence: field(record, "licenseType"),
    deprecated: /"deprecated":true/.test(record),
    category: field(record, "category"),
    published: /^\d{4}-\d{2}-\d{2}/.exec(field(record, "publishedAt") ?? "")?.[0] ?? null,
    rates: falPageRates(endpoint, note, billingUnit, billingUsd),
  };
}

/**
 * A page's tariff keys: its price line's where it has one, else its billing record's. A price line Riff cannot read leaves the
 * model unpriced rather than falling back on the billing record, which then is only a base unit of a price that depends on
 * more (Luma's lists $0.03 a second for clips that cost $0.144 to $0.432 a second). A billing record by the token, the pixel
 * or a partner's "unit" says nothing of one call, and neither does a price of zero (a model billed by compute time).
 */
export function falPageRates(endpoint: string, note: string | null, billingUnit: string | null, billingUsd: number | null): Record<string, string> {
  if (note) return falRatesFromNote(note);
  if (!billingUnit || billingUsd === null || billingUsd <= 0 || /^units?$/i.test(billingUnit)) return {};
  return falTariff({ endpointId: endpoint, unitPrice: billingUsd, unit: billingUnit, currency: "USD" });
}

/** One GET of the public page. No key is sent. Null on any failure: a page is a record of a price, never a reason to stop. */
export async function readFalModelPage(endpoint: string, opts: { fetch: typeof fetch; timeoutMs: number; signal?: AbortSignal }): Promise<{ page: FalPageModel | null; status: number | null }> {
  if (!ID.test(endpoint)) return { page: null, status: null };
  const timeout = AbortSignal.timeout(opts.timeoutMs);
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
  try {
    refuseLiveFetch(opts.fetch, `${FAL_PAGE_BASE}/${endpoint}`);
    const res = await opts.fetch(`${FAL_PAGE_BASE}/${endpoint}`, { method: "GET", headers: { Accept: "text/html" }, signal });
    if (!res.ok) return { page: null, status: res.status };
    return { page: parseFalModelPage(await res.text(), endpoint), status: res.status };
  } catch {
    return { page: null, status: null };
  }
}
