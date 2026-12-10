// Run through scripts/replicate-model-pages.mjs. Reads each public Replicate model page and writes what it carries.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { providerPresets, readModelPage, REPLICATE_PAGE_RATES, REPLICATE_PAGE_READ_ON, REPLICATE_PAGE_TIERS } from "@riff/core";
import { MODEL_IDS, pageGone, pageOnlyFetch, pageToolWrites, type PageRead, type PageRecord } from "./model-pages.js";

const root = process.cwd();
const given = process.argv.slice(2);
const dir = join(root, ".internal/replicate-models");
const today = new Date().toISOString().slice(0, 10);
const say = (line: string) => process.stdout.write(`${line}\n`); // A command-line tool reports on its standard output.

const kept: Record<string, PageRecord> = {};
try {
  for (const name of readdirSync(dir).filter((file) => file.endsWith(".json"))) {
    try { const record = JSON.parse(readFileSync(join(dir, name), "utf8")) as PageRecord; if (record?.id) kept[record.id] = record; } catch { /* not a record */ }
  }
} catch { /* first run */ }

// A full run reads the tool's list and every model with a record already kept, so no row of the table is left stale.
const ids: readonly string[] = given.length ? given : [...new Set([...MODEL_IDS, ...Object.keys(kept)])].sort();

// The tool only GETs public model pages, so it reads them with live page reads allowed (`pageOnlyFetch` refuses anything else).
const statuses = new Map<string, number>();
const pageFetch = pageOnlyFetch(fetch, statuses);
const reads: PageRead[] = [];
for (const id of ids) {
  const page = await readModelPage(id, { fetch: pageFetch, timeoutMs: 30_000 });
  const status = statuses.get(id) ?? null;
  reads.push({ id, page, status });
  say(page ? `ok ${id} ${page.status ?? "?"} ${Object.keys(page.rates).length} rate keys` : `-- ${id} (${status === null ? "not reached" : `HTTP ${status}`})`);
  await new Promise((r) => setTimeout(r, 1000));
}

const snapshotFile = join(root, "packages/core/src/provider/replicate/schema-snapshot.json");
let snapshot: Record<string, unknown> = {};
try { snapshot = JSON.parse(readFileSync(snapshotFile, "utf8")) as Record<string, unknown>; } catch { /* first run */ }
const pinned = new Set(providerPresets().filter((p) => p.provider === "replicate").map((p) => p.id));
const writes = pageToolWrites({ reads, kept, rates: { rates: REPLICATE_PAGE_RATES, tiers: REPLICATE_PAGE_TIERS, readOn: REPLICATE_PAGE_READ_ON }, snapshot, pinned, full: !given.length, today });
if (!writes.length) {
  say(`0/${reads.length} pages read; nothing written. Check the network, then run again.`);
  process.exit(1);
}
for (const { file, text } of writes) {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), text);
}

const read = reads.filter((r) => r.page).length;
const gone = reads.filter((r) => !r.page && pageGone(r.status)).map((r) => r.id);
const missed = reads.filter((r) => !r.page && !pageGone(r.status)).map((r) => r.id);
say(`${read}/${reads.length} pages read; wrote .internal/replicate-models (JSON and TABLE.md), page-rates.ts and the pinned schema snapshot.`);
if (gone.length) say(`No page (retired or renamed): ${gone.join(", ")}`);
if (missed.length) say(`Not reached, kept as they were: ${missed.join(", ")}`);
const unlisted = [...pinned].filter((id) => !(MODEL_IDS as readonly string[]).includes(id));
if (unlisted.length) say(`Pinned but not in MODEL_IDS (add them): ${unlisted.join(", ")}`);
