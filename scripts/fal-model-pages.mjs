#!/usr/bin/env node
// Reads the public Fal model pages Riff uses and records what a call costs, as the page states it. No key, no paid call: one
// plain GET of each page, and nothing else.
//   node scripts/fal-model-pages.mjs                  (every Fal model Riff pins, offers or names)
//   node scripts/fal-model-pages.mjs owner/name/...   (a few: their rows are merged into what is kept)
// Writes `.internal/fal-models/` (one JSON per model, TABLE.md) and packages/core/src/provider/fal/page-rates.ts, which the fal
// adapter prices a call from, so a call never waits on fal's price list. When no page could be read it writes nothing and exits 1.
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { rolldown } from "rolldown";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "node_modules/.cache/riff-fal-model-pages/main.mjs");
mkdirSync(dirname(out), { recursive: true });
const bundle = await rolldown({ input: join(root, "packages/local/src/provider/fal-model-pages-main.ts"), platform: "node", logLevel: "silent" });
await bundle.write({ file: out, format: "esm", codeSplitting: false });
await bundle.close();
const run = spawnSync(process.execPath, [out, ...process.argv.slice(2)], { stdio: "inherit", cwd: root });
process.exit(run.status ?? 1);
