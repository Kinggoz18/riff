// Run through scripts/fal-model-pages.mjs. Reads each public Fal model page and records what a call costs.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { FAL_PAGE_RATES, FAL_PAGE_READ_ON, readFalModelPage } from "@riff/core";
import { falModelIds, falPageGone, falPageOnlyFetch, falPageToolWrites, type FalPageRead, type FalPageRecord } from "./fal-model-pages.js";

const root = process.cwd();
const given = process.argv.slice(2);
const dir = join(root, ".internal/fal-models");
const today = new Date().toISOString().slice(0, 10);
const say = (line: string) => process.stdout.write(`${line}\n`); // A command-line tool reports on its standard output.

const kept: Record<string, FalPageRecord> = {};
try {
  for (const name of readdirSync(dir).filter((file) => file.endsWith(".json"))) {
    try { const record = JSON.parse(readFileSync(join(dir, name), "utf8")) as FalPageRecord; if (record?.id) kept[record.id] = record; } catch { /* not a record */ }
  }
} catch { /* first run */ }

const ids: readonly string[] = given.length ? given : falModelIds();
const statuses = new Map<string, number>();
const pageFetch = falPageOnlyFetch(fetch, statuses);
const reads: FalPageRead[] = [];
for (const id of ids) {
  const got = await readFalModelPage(id, { fetch: pageFetch, timeoutMs: 30_000 });
  const status = got.status ?? statuses.get(id) ?? null;
  reads.push({ id, page: got.page, status });
  say(got.page ? `ok ${id} ${Object.keys(got.page.rates).length} rate keys${got.page.deprecated ? " (deprecated)" : ""}` : `-- ${id} (${status === null ? "not reached" : `HTTP ${status}`})`);
  await new Promise((r) => setTimeout(r, 1000));
}

const writes = falPageToolWrites({ reads, kept, rates: { rates: FAL_PAGE_RATES, readOn: FAL_PAGE_READ_ON }, full: !given.length, today });
if (!writes.length) {
  say(`0/${reads.length} pages read; nothing written. Check the network, then run again.`);
  process.exit(1);
}
for (const { file, text } of writes) {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), text);
}
const read = reads.filter((r) => r.page).length;
const gone = reads.filter((r) => !r.page && falPageGone(r.status)).map((r) => r.id);
const missed = reads.filter((r) => !r.page && !falPageGone(r.status)).map((r) => r.id);
const unpriced = reads.filter((r) => r.page && !Object.keys(r.page.rates).length).map((r) => r.id);
say(`${read}/${reads.length} pages read; wrote .internal/fal-models (JSON and TABLE.md) and packages/core/src/provider/fal/page-rates.ts.`);
if (gone.length) say(`No page (retired or renamed): ${gone.join(", ")}`);
if (missed.length) say(`Not reached, kept as they were: ${missed.join(", ")}`);
if (unpriced.length) say(`Read, but the page lists no price Riff reads (needs a hand-kept entry in listed-prices.ts): ${unpriced.join(", ")}`);
