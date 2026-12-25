#!/usr/bin/env node
// Says which picture, video, sound and language models Fal and Replicate have added since the last look. No key, no paid call: one
// plain GET of each provider's public list.
//   node scripts/new-models.mjs          (what is new since the last look, then remembers it)
//   node scripts/new-models.mjs --keep   (the same, and remembers nothing, so the next look says it again)
// It loads a TypeScript file as it is, which Node does from 22.18.
// Remembers what it saw in `.internal/new-models.json`. A list that cannot be read, or that comes back far shorter than last time,
// is left as it was and said, so a bad page never makes every model new. Exits 1 when a list could not be read.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { LISTS, look } from "./new-models-list.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const file = join(root, ".internal/new-models.json");
let seen = {};
try { seen = JSON.parse(readFileSync(file, "utf8")); } catch { /* first look */ }

const pages = Object.fromEntries(await Promise.all(Object.entries(LISTS).map(async ([provider, list]) => {
  const res = await fetch(list.url, { signal: AbortSignal.timeout(30_000) }).catch(() => null);
  return [provider, res?.ok ? await res.text().catch(() => null) : null];
})));
const presets = JSON.parse(readFileSync(join(root, "packages/core/src/provider/presets.json"), "utf8"));
const result = look(pages, seen, presets.map((row) => `${row.provider}:${row.id}`));
console.log(result.lines.join("\n"));
if (!process.argv.includes("--keep")) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(result.seen, null, 1)}\n`);
}
process.exit(result.failed ? 1 : 0);
