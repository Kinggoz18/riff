import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseRolePick, REPLICATE_LISTED_RATES, REPLICATE_PAGE_RATES, replicateListedRates, createProviderClient, liveProviderAllowed, listedRateFromRaw, providerPresets, PROVIDER_KINDS, type ListedRate, type ProviderClient, type ProviderKind, type RateTable, RECAST_MODELS, falCallRates, hasListedPrice } from "@riff/core";


const DAY_MS = 86_400_000;
/** Retry sooner while Fal prices are missing (no key yet, or the price lookup failed). */
const RETRY_MS = 5 * 60_000;

export type RatesKeySource = { getKey: (kind: ProviderKind) => string | null | undefined | Promise<string | null | undefined>; extraIds?: () => string[] };
const keySources = new Map<string, RatesKeySource>();

/** Lets live mode fetch Fal prices with the saved key. Replicate prices need no key. */
export function setRatesKeySource(dataDir: string, source: RatesKeySource): void {
  keySources.set(dataDir, source);
}

const memo = new Map<string, CacheFile>();
const pending = new Map<string, Promise<RateTable>>();
/** `live` says whether the prices came from the real providers or from the stand-ins a demo runs on. A file without it is older. */
type CacheFile = { version: 2; fetchedAt: string; live?: boolean; rates: RateTable };

/**
 * Whether saved prices are the ones this run charges by. A demo and a real run can share a data folder: a demo's prices, read
 * by a real run for the rest of the day, left its paid calls with no price or a wrong one.
 */
const fitsThisRun = (saved: { live?: unknown }): boolean => typeof saved.live !== "boolean" || saved.live === liveProviderAllowed();

function cachePath(dataDir: string): string {
  return join(dataDir, "rates-cache.json");
}

function asTable(raw: unknown): RateTable | null {
  if (!raw || typeof raw !== "object") return null;
  const out: RateTable = {};
  for (const [id, row] of Object.entries(raw as Record<string, unknown>)) {
    if (!row || typeof row !== "object") continue;
    const r = row as Partial<ListedRate>;
    if (typeof r.model !== "string") continue;
    const unit = r.unit === "second" || r.unit === "image" || r.unit === "run" ? r.unit : "run";
    const microUsd = typeof r.microUsd === "number" && Number.isInteger(r.microUsd) ? r.microUsd : null;
    const tariffs = r.tariffs && Object.values(r.tariffs).every(value => typeof value === "string") ? r.tariffs : undefined;
    out[id] = { model: r.model, unit, microUsd, tariffs };
  }
  return out;
}

export function readRatesCache(dataDir: string): CacheFile | null {
  const path = cachePath(dataDir);
  if (!existsSync(path)) return null;
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as { version?: unknown; fetchedAt?: unknown; live?: unknown; rates?: unknown };
    if (parsed.version !== 2 || typeof parsed.fetchedAt !== "string" || !fitsThisRun(parsed)) return null;
    const rates = asTable(parsed.rates);
    if (!rates) return null;
    return { version: 2, fetchedAt: parsed.fetchedAt, rates };
  } catch {
    return null;
  }
}

/**
 * Forgets the cached price list, on disk and in memory, so the next estimate reads prices afresh (a service switching its
 * active provider). A refresh already under way still finishes, and is kept.
 */
export function clearRatesCache(dataDir: string): void {
  memo.delete(dataDir);
  rmSync(cachePath(dataDir), { force: true });
}

export function writeRatesCache(dataDir: string, rates: RateTable, at = new Date().toISOString()): CacheFile {
  mkdirSync(dataDir, { recursive: true });
  const stored: CacheFile = { version: 2, fetchedAt: at, live: liveProviderAllowed(), rates };
  writeFileSync(cachePath(dataDir), `${JSON.stringify(stored)}\n`);
  memo.set(dataDir, stored);
  return stored;
}

function addRates(rates: RateTable, id: string, tariffs: Record<string, string>): void {
  rates[id] = { ...listedRateFromRaw(id, tariffs), tariffs };
}

/** Live mode without explicit clients: the Replicate table plus Fal's price list when a key is saved. */
async function liveRates(dataDir: string): Promise<{ rates: RateTable; complete: boolean }> {
  const rates: RateTable = {};
  for (const id of new Set([...Object.keys(REPLICATE_PAGE_RATES), ...Object.keys(REPLICATE_LISTED_RATES)])) addRates(rates, id, replicateListedRates(id));
  const source = keySources.get(dataDir);
  if (!source) return { rates, complete: false };
  // Every provider other than Replicate publishes its prices through `listPrices`, in the tariff keys of the price schema.
  let complete = false;
  const falIds = [...new Set([...providerPresets().filter((p) => p.provider === "fal").map((p) => p.id), ...recastIds("fal"), ...(source.extraIds?.() ?? [])])];
  let falLive: Record<string, Record<string, string>> = {};
  for (const kind of PROVIDER_KINDS) {
    if (kind === "replicate") continue;
    const key = await Promise.resolve(source.getKey(kind)).catch(() => null);
    if (!key) continue;
    const ids = kind === "fal" ? falIds : [...new Set([...providerPresets().filter((p) => p.provider === kind).map((p) => p.id), ...recastIds(kind)])];
    try {
      const client = createProviderClient({ key, kind });
      const prices = (await client.listPrices?.(ids)) ?? {};
      if (kind === "fal") falLive = prices;
      for (const [id, tariffs] of Object.entries(prices)) addRates(rates, id, tariffs);
      complete = true;
    } catch {
      /* One provider's price list failing leaves the others. */
    }
  }
  // A Fal model is priced as a call is (`falCallRates`): from what its page recorded, the price list filling in only a model
  // with none. So the estimate shown is what is held, and a Fal price list that is down leaves every recorded model priced.
  for (const id of falIds) {
    const tariffs = falCallRates(id, falLive[id]);
    if (hasListedPrice(tariffs)) addRates(rates, id, tariffs);
  }
  // A Recast model is called by name, not through a role: its page price stands when the price list gives none.
  for (const id of recastIds("replicate")) if (!rates[id]) addRates(rates, id, replicateListedRates(id));
  return { rates, complete };
}

/** The Recast models on a provider (chosen in Settings): priced like role models although no role names them. */
function recastIds(kind: string): string[] {
  return [...new Set(RECAST_MODELS.filter((row) => row.provider === kind).flatMap((row) => [row.draft, row.final]))];
}

export async function refreshRatesCache(dataDir: string, clients: ProviderClient[]): Promise<RateTable> {
  let rates: RateTable = {};
  let complete = true;
  if (clients.length === 0 && liveProviderAllowed()) {
    ({ rates, complete } = await liveRates(dataDir));
  } else {
    const sources = clients.length > 0 ? clients : PROVIDER_KINDS.map((kind) => createProviderClient({ key: "", kind }));
    for (const client of sources) {
      const listed = await client.listModels();
      for (const model of listed) addRates(rates, model.id, model.rates);
      for (const id of recastIds(client.kind)) if (!rates[id]) { const model = await client.getModel(id).catch(() => null); if (model) addRates(rates, id, model.rates); }
      const missing = listed.filter((model) => Object.keys(model.rates).length === 0).map((model) => model.id);
      if (client.kind !== "replicate" && client.listPrices && missing.length && clients.length > 0) {
        const wanted = providerPresets().filter((p) => p.provider === client.kind).map((p) => p.id);
        const prices = await client.listPrices(wanted).catch(() => ({}) as Record<string, Record<string, string>>);
        for (const [id, tariffs] of Object.entries(prices)) addRates(rates, id, tariffs);
      }
    }
  }
  // An incomplete table is stamped as already old enough to retry in five minutes.
  const fetchedAt = new Date(complete ? Date.now() : Date.now() - DAY_MS + RETRY_MS).toISOString();
  const stored: CacheFile = { version: 2, fetchedAt, live: liveProviderAllowed(), rates };
  // The prices are good for this run whether or not they can be kept: a full disk is no reason for a price to fail.
  try {
    await mkdir(dataDir, { recursive: true });
    const temporary = `${cachePath(dataDir)}.${process.pid}.part`;
    await writeFile(temporary, `${JSON.stringify(stored)}\n`); await rename(temporary, cachePath(dataDir));
  } catch { /* Read again next time. */ }
  memo.set(dataDir, stored);
  return rates;
}

/**
 * The price table for these picks. It is kept by a model's id, and two providers sell some models under one id at two prices: such
 * a model is given the price of the provider it is picked on. The last pick wins where two name one id.
 */
export function ratesForPicks(rates: RateTable, picks: ReadonlyArray<string | null | undefined>, live = liveProviderAllowed()): RateTable {
  if (!live) return rates;
  const own: RateTable = { ...rates };
  for (const raw of picks) {
    const pick = raw ? parseRolePick(raw) : null;
    if (!pick || (pick.provider !== "fal" && pick.provider !== "replicate") || !own[pick.id]) continue;
    const here = { fal: falCallRates(pick.id), replicate: replicateListedRates(pick.id) };
    if (hasListedPrice(here.fal) && hasListedPrice(here.replicate)) addRates(own, pick.id, here[pick.provider]);
  }
  return own;
}

export async function loadRates(dataDir: string, clients: ProviderClient[] = []): Promise<RateTable> {
  let cached = memo.get(dataDir);
  if (!cached) {
    try {
      const parsed = JSON.parse(await readFile(cachePath(dataDir), "utf8")) as CacheFile;
      const rates = asTable(parsed.rates);
      if (parsed.version === 2 && typeof parsed.fetchedAt === "string" && rates && fitsThisRun(parsed)) { cached = { ...parsed, rates }; memo.set(dataDir, cached); }
    } catch { /* No usable cached catalog rates. */ }
  }
  const age = cached ? Date.now() - Date.parse(cached.fetchedAt) : Infinity;
  if (cached && Number.isFinite(age) && age < DAY_MS && Object.keys(cached.rates).length) return cached.rates;
  let refresh = pending.get(dataDir);
  if (!refresh) { refresh = refreshRatesCache(dataDir, clients).finally(() => pending.delete(dataDir)); pending.set(dataDir, refresh); }
  return refresh;
}
