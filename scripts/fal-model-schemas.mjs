#!/usr/bin/env node
// Records the input/output schema of every fal model Riff pins, from fal's public schema page (no key, no paid call).
//   node scripts/fal-model-schemas.mjs [owner/name ...]     (no ids: every fal model in presets.json)
// Writes packages/core/src/provider/fal/schema-snapshot.json. The fal adapter reads it only when fal's own page is down and
// nothing was read earlier in the run, so a job is not stopped by a listing outage. A model that fal no longer lists is dropped.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "packages/core/src/provider/fal/schema-snapshot.json");
const presets = JSON.parse(readFileSync(join(root, "packages/core/src/provider/presets.json"), "utf8"));
const rows = Array.isArray(presets) ? presets : presets.presets ?? [];
const given = process.argv.slice(2);
const ids = given.length ? given : [...new Set(rows.filter((r) => r.provider === "fal").map((r) => r.id))].sort();
let snapshot = {};
try { snapshot = JSON.parse(readFileSync(out, "utf8")); } catch { /* first run */ }

/** What a model says of the cost it reports back is no part of a request, and Riff never reads it: the notes are left out. */
function withoutUsageNotes(body) {
  for (const [name, schema] of Object.entries(body.components?.schemas ?? {})) {
    if (/Usage$/.test(name)) for (const field of Object.values(schema.properties ?? {})) delete field.description;
  }
  return body;
}

let read = 0;
for (const id of ids) {
  let res = null;
  for (let attempt = 0; attempt < 3 && !(res && res.ok); attempt++) {
    try { res = await fetch(`https://fal.ai/api/openapi/queue/openapi.json?endpoint_id=${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(30_000) }); } catch { res = null; }
    if (!res || !res.ok) await new Promise((r) => setTimeout(r, 1500));
  }
  if (res?.ok) {
    const body = await res.json().catch(() => null);
    if (body && typeof body === "object") { snapshot[id] = withoutUsageNotes(body); read += 1; console.log(`ok ${id}`); continue; }
  }
  if (res?.status === 404) { delete snapshot[id]; console.log(`gone ${id}`); continue; }
  console.log(`-- ${id} (${res ? res.status : "no answer"}; kept the earlier copy)`);
}
writeFileSync(out, `${JSON.stringify(Object.fromEntries(Object.entries(snapshot).sort(([a], [b]) => a.localeCompare(b))))}\n`);
console.log(`${read}/${ids.length} read; wrote ${out}`);
