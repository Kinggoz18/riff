// The parts of the Replicate model-page tool (scripts/replicate-model-pages.mjs) that do not touch the network or the disk.
import { capabilitiesFromSchema, inputSchema, MODEL_PAGE_BASE, rolesFor, tierRows, type PageModel, type PageTierRow } from "@riff/core";

/** The Replicate models Riff pins, offers, recommends or tests against. Add a model here, then run the tool. */
export const MODEL_IDS = [
  "alibaba/happywan", "alibaba/qwen-image-3", "alibaba/wan-3", "arielreplicate/robust_video_matting", "black-forest-labs/flux-schnell",
  "black-forest-labs/flux-video-upscale", "bria/remove-background", "bria/video-increase-resolution", "bria/video-remove-background",
  "bytedance/seedance-2.0", "bytedance/seedance-2.0-fast", "bytedance/seedance-2.0-mini", "bytedance/seedream-4.5", "bytedance/seedream-5-pro",
  "bytedance/video-upscaler", "cjwbw/demucs", "cjwbw/depth-anything", "elevenlabs/flash-v2.5", "elevenlabs/music", "elevenlabs/turbo-v2.5", "elevenlabs/v3",
  "google/gemini-3-pro", "google/gemini-omni-1.2-flash", "google/lyria-2", "google/lyria-3.5", "google/nano-banana-2-lite", "google/nano-banana-2.1", "google/nano-banana-3",
  "google/nano-banana-pro", "google/veo-3.1", "google/veo-3.1-fast", "heygen/lipsync-precision", "heygen/lipsync-speed", "kwaivgi/kling-lip-sync",
  "kwaivgi/kling-o1", "kwaivgi/kling-v3-motion-control", "kwaivgi/kling-v3-omni-video", "kwaivgi/kling-v3-video", "kwaivgi/kling-v4-flash",
  "kwaivgi/kling-v4.0", "kwaivgi/kling-v4.5-preview", "lucataco/ace-step", "lucataco/depth-anything-video", "lucataco/moondream2", "lucataco/qwen2-vl-7b-instruct",
  "lucataco/qwen3-vl-8b-instruct", "lucataco/real-esrgan-video", "lucataco/remove-bg", "lucataco/sam3-video", "meta/musicgen", "meta/sam-2-video",
  "minimax/music-01", "minimax/music-1.5", "minimax/music-2.5", "minimax/speech-02-turbo", "minimax/speech-2.8-turbo", "minimax/video-01",
  "mirelo/video-to-sfx-v1", "mirelo/video-to-sfx-v1.5", "openai/gpt-4o-mini", "openai/gpt-5-mini", "openai/gpt-5-nano", "openai/gpt-5.4", "openai/gpt-5.6-sol", "openai/gpt-image-2", "openai/gpt-image-2.6-sunburst",
  "openai/gpt-oss-120b", "prunaai/p-video-upscale", "qwen/qwen-image-2", "recraft-ai/recraft-remove-background", "ryan5453/demucs",
  "stability-ai/stable-audio-2.5", "sync/lipsync-2", "sync/lipsync-2-pro", "tencent/hunyuan-image-3", "topazlabs/video-upscale",
  "wan-video/wan-2.2-animate-replace", "wan-video/wan-2.2-i2v-fast", "wan-video/wan-2.2-t2v-fast", "wan-video/wan-2.7-videoedit",
  "xai/grok-imagine-video-extension", "zsxkib/mmaudio", "zsxkib/seedvr2",
] as const;

/**
 * The Replicate models a service deployment's roster review recommends for a role. Each must have a price the estimator
 * can use; `model-pages.test.ts` checks it.
 */
export const RECOMMENDED_IDS = [
  "alibaba/qwen-image-3", "bria/remove-background", "bria/video-remove-background", "bytedance/seedance-2.0-fast", "bytedance/video-upscaler",
  "cjwbw/demucs", "elevenlabs/music", "elevenlabs/turbo-v2.5", "google/gemini-3-pro", "google/nano-banana-2.1", "google/nano-banana-3", "google/nano-banana-pro",
  "google/gemini-omni-1.2-flash", "kwaivgi/kling-o1", "kwaivgi/kling-v3-motion-control", "kwaivgi/kling-v3-omni-video", "kwaivgi/kling-v4-flash",
  "kwaivgi/kling-v4.0", "kwaivgi/kling-v4.5-preview", "lucataco/depth-anything-video",
  "lucataco/qwen3-vl-8b-instruct", "lucataco/sam3-video", "mirelo/video-to-sfx-v1.5", "openai/gpt-5.6-sol", "openai/gpt-image-2", "openai/gpt-image-2.6-sunburst", "openai/gpt-oss-120b", "stability-ai/stable-audio-2.5",
  "sync/lipsync-2", "topazlabs/video-upscale",
] as const;

/**
 * A fetch for the page tool that can only GET a public model page (`https://replicate.com/{owner}/{name}`): no key, no other
 * host, no other method. It is the tool's own function, not the app's, so the live-call guard (which stops the app's fetch from
 * reaching a provider outside `npm start`) lets these reads through; anything else it is asked for is refused here. It notes the
 * HTTP status of each page, so a page that is gone (404 or 410) is told apart from one that could not be reached.
 */
export function pageOnlyFetch(inner: typeof fetch, statuses: Map<string, number>): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
    const method = (init?.method ?? "GET").toUpperCase();
    const id = url.pathname.replace(/^\//, "");
    if (url.origin !== MODEL_PAGE_BASE || method !== "GET" || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(id) || url.search) {
      throw new Error(`The page tool reads public model pages only; refused ${method} ${url.origin}${url.pathname}.`);
    }
    const headers = new Headers(init?.headers);
    headers.delete("authorization");
    const res = await inner(url.toString(), { ...init, method: "GET", headers });
    statuses.set(id, res.status);
    return res;
  }) as typeof fetch;
}

/** What one run learned about a model: its page, that the page is gone (404 or 410), or that it could not be read. */
export type PageRead = { id: string; page: PageModel | null; status: number | null };

export const pageGone = (status: number | null) => status === 404 || status === 410;

/** One model's record in `.internal/replicate-models/<owner>__<name>.json`: the page as read, or a note that it is gone. */
export type PageRecord = (PageModel & { fetchedAt: string; gone?: undefined }) | { id: string; fetchedAt: string; gone: number };

/** The record to write for a read, or null when nothing should be written (a page that could not be reached keeps its old one). */
export function recordFor(read: PageRead, today: string): PageRecord | null {
  if (read.page) return { fetchedAt: today, ...read.page };
  if (pageGone(read.status)) return { id: read.id, fetchedAt: today, gone: read.status! };
  return null;
}

type Prop = { type?: string | string[]; format?: string; enum?: unknown[] };
type Form = { properties?: Record<string, Prop>; required?: string[] };

const usd = (n: number | null | undefined) => (n === null || n === undefined ? "none" : `$${n}`);

function inputs(page: PageModel): string {
  const form = inputSchema(page.schema) as Form | null;
  const required = new Set(form?.required ?? []);
  return Object.entries(form?.properties ?? {}).map(([name, s]) => {
    const t = Array.isArray(s.type) ? s.type.join("|") : s.type ?? (s.enum ? "enum" : "?");
    return `${name}${required.has(name) ? "*" : ""}:${t}${s.format ? `(${s.format})` : ""}${s.enum && s.enum.length <= 8 ? `[${s.enum.join(",")}]` : ""}`;
  }).join(" ");
}

function outputType(page: PageModel): string {
  const schemas = (page.schema as { components?: { schemas?: Record<string, { type?: string; format?: string; items?: { type?: string; format?: string } }> } } | null)?.components?.schemas;
  const o = schemas?.Output;
  if (!o) return "unknown";
  return o.type === "array" ? `array<${o.items?.type ?? "?"}${o.items?.format ? `(${o.items.format})` : ""}>` : `${o.type ?? "?"}${o.format ? `(${o.format})` : ""}`;
}

/**
 * `.internal/replicate-models/TABLE.md` from every record kept, sorted by id, each with the day it was read. A run over a few
 * ids changes only their rows: the table is built from all the records on disk, not from this run alone.
 */
export function tableMarkdown(records: PageRecord[], today: string): string {
  const rows = [...records].sort((a, b) => a.id.localeCompare(b.id));
  const lines = [
    `# Replicate model pages, last run ${today}`,
    "",
    "Generated by `node scripts/replicate-model-pages.mjs`. Do not edit by hand. A `*` after an input marks it required. Each row says the day its page was read.",
    "",
    "## Cost, hardware and status",
    "| Model | Read | Official | Status | Hardware | GPU $/s | Typical run | Tariff keys Riff reads |",
    "|---|---|---|---|---|---|---|---|",
  ];
  for (const r of rows) {
    if (r.gone !== undefined) { lines.push(`| ${r.id} | ${r.fetchedAt} | | no page (${r.gone}) | | | | |`); continue; }
    const keys = Object.entries(r.rates).map(([k, v]) => `${k}=${v}`).join(", ") || "none";
    lines.push(`| ${r.id} | ${r.fetchedAt} | ${r.official ? "yes" : "no"} | ${r.status ?? "?"} | ${r.hardware ?? "?"} | ${usd(r.hardwareUsdPerSecond)} | ${usd(r.typicalRunUsd)} | ${keys} |`);
  }
  lines.push("", "## Billing notes (the page's own words, where it gives any)", "");
  for (const r of rows) if (r.gone === undefined && r.billingNote) lines.push(`- **${r.id}**: ${r.billingNote.replace(/\n/g, " / ")}`);
  lines.push("", "## Capabilities (what `capabilitiesFromSchema` derives from the page's schema)", "| Model | Roles | In | Out | Duration | Resolutions | Prompt max | Ref images | Clip in |", "|---|---|---|---|---|---|---|---|---|");
  for (const r of rows) {
    if (r.gone !== undefined || !r.schema) { lines.push(`| ${r.id} | no schema | | | | | | | |`); continue; }
    const c = capabilitiesFromSchema(r.schema, r.id);
    const ins = [c.textIn && "text", (c.imageIn || c.imagesIn) && "image", c.videoIn && "video", c.audioIn && "audio"].filter(Boolean).join("+") || "none";
    const dur = c.durationMin !== null || c.durationMax !== null ? `${c.durationMin ?? "?"}-${c.durationMax ?? "?"}s` : "none";
    const clip = c.videoIn ? `${c.sourceClip.min ?? "?"}-${c.sourceClip.max ?? "?"}s, ${c.sourceClip.sizeMb ?? "?"} MB` : "";
    lines.push(`| ${r.id} | ${rolesFor(c).join(", ") || "none"} | ${ins} | ${outputType(r)} | ${dur} | ${c.resolutions.join(", ") || "none"} | ${c.promptMax ?? "none"} | ${c.referenceImageMax ?? "none"} | ${clip} |`);
  }
  lines.push("", "## Form inputs (name:type, `*` required)", "");
  for (const r of rows) if (r.gone === undefined && r.schema) lines.push(`- **${r.id}**, output ${outputType(r)}: ${inputs(r)}`);
  return `${lines.join("\n")}\n`;
}

/** The page-rates file's entries: each model's tariff keys, its tiers for working out a run's cost, and the day it was read. */
export type RatesEntries = { rates: Record<string, Record<string, string>>; tiers: Record<string, PageTierRow[]>; readOn: Record<string, string> };

/**
 * Merge what this run read into the page-rates file's entries. A page read replaces its model's entry (or removes it when the
 * page lists no price Riff reads); a page that is gone removes it; a page that could not be reached keeps its old entry. A full
 * run (`keep` is the tool's list) also drops models no longer on the list; a run over a few ids keeps every other entry.
 */
export function mergeRates(previous: RatesEntries, reads: PageRead[], today: string, keep?: ReadonlySet<string>): RatesEntries {
  const rates = { ...previous.rates };
  const tiers = { ...previous.tiers };
  const readOn = { ...previous.readOn };
  for (const read of reads) {
    if (read.page) {
      if (Object.keys(read.page.rates).length) { rates[read.id] = read.page.rates; readOn[read.id] = today; }
      else { delete rates[read.id]; delete readOn[read.id]; }
      if (read.page.tiers.length) tiers[read.id] = tierRows(read.page.tiers);
      else delete tiers[read.id];
    } else if (pageGone(read.status)) {
      delete rates[read.id]; delete tiers[read.id]; delete readOn[read.id];
    }
  }
  if (keep) for (const id of Object.keys({ ...rates, ...tiers })) if (!keep.has(id)) { delete rates[id]; delete tiers[id]; delete readOn[id]; }
  const sorted = <T>(row: Record<string, T>) => Object.fromEntries(Object.entries(row).sort(([a], [b]) => a.localeCompare(b)));
  return { rates: sorted(rates), tiers: sorted(tiers), readOn: sorted(readOn) };
}

/** The text of `packages/core/src/provider/replicate/page-rates.ts`. */
export function ratesModule(entries: RatesEntries, today: string): string {
  return [
    `// Generated by scripts/replicate-model-pages.mjs (last run ${today}) from each model's public page. Do not edit by hand.`,
    "// Hand-kept rates in listed-prices.ts win over these where both name a key.",
    'import type { PageTierRow } from "./page.js";',
    "",
    "/** Each model's tariff keys, as the estimator reads them. */",
    "export const REPLICATE_PAGE_RATES: Record<string, Record<string, string>> = {",
    ...Object.entries(entries.rates).map(([id, rates]) => `  ${JSON.stringify(id)}: ${JSON.stringify(rates)},`),
    "};",
    "",
    "/** Each model's page tiers, each price for one unit of what Replicate counts, for working out what a run cost (`costFromMetrics`). */",
    "export const REPLICATE_PAGE_TIERS: Record<string, PageTierRow[]> = {",
    ...Object.entries(entries.tiers).map(([id, rows]) => `  ${JSON.stringify(id)}: ${JSON.stringify(rows)},`),
    "};",
    "",
    "/** The day each model's prices were read from its page. */",
    "export const REPLICATE_PAGE_READ_ON: Record<string, string> = {",
    ...Object.entries(entries.readOn).map(([id, day]) => `  ${JSON.stringify(id)}: ${JSON.stringify(day)},`),
    "};",
    "",
  ].join("\n");
}

/**
 * The pinned models' schemas, kept in the repository as fal's are. A page read replaces its model's copy; a page not read keeps
 * the earlier copy; a model that is no longer pinned is dropped.
 */
export function mergeSnapshot(previous: Record<string, unknown>, reads: PageRead[], pinned: ReadonlySet<string>): Record<string, unknown> {
  const snapshot = { ...previous };
  for (const read of reads) if (pinned.has(read.id) && read.page?.schema) snapshot[read.id] = read.page.schema;
  return Object.fromEntries(Object.entries(snapshot).filter(([id]) => pinned.has(id)).sort(([a], [b]) => a.localeCompare(b)));
}

/**
 * Every file one run writes, as paths relative to the repository and their text, from what it read and what was kept before.
 * Empty when no page was read (no network, or the page layout changed): then nothing is rewritten, so a failed run never leaves
 * an empty table, price file or snapshot behind. A run over a few ids (`full` false) merges its rows into what was kept.
 */
export function pageToolWrites(opts: {
  reads: PageRead[];
  /** The records kept before this run, by model id. */
  kept: Record<string, PageRecord>;
  rates: RatesEntries;
  snapshot: Record<string, unknown>;
  pinned: ReadonlySet<string>;
  full: boolean;
  today: string;
}): Array<{ file: string; text: string }> {
  if (!opts.reads.some((read) => read.page)) return [];
  const records = { ...opts.kept };
  const writes: Array<{ file: string; text: string }> = [];
  for (const read of opts.reads) {
    const record = recordFor(read, opts.today);
    if (!record) continue;
    records[read.id] = record;
    writes.push({ file: `.internal/replicate-models/${read.id.replace("/", "__")}.json`, text: `${JSON.stringify(record, null, 1)}\n` });
  }
  writes.push({ file: ".internal/replicate-models/TABLE.md", text: tableMarkdown(Object.values(records), opts.today) });
  const entries = mergeRates(opts.rates, opts.reads, opts.today, opts.full ? new Set<string>(MODEL_IDS) : undefined);
  writes.push({ file: "packages/core/src/provider/replicate/page-rates.ts", text: ratesModule(entries, opts.today) });
  writes.push({ file: "packages/core/src/provider/replicate/schema-snapshot.json", text: `${JSON.stringify(mergeSnapshot(opts.snapshot, opts.reads, opts.pinned))}\n` });
  return writes;
}
