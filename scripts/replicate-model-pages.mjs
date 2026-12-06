#!/usr/bin/env node
// Reads the public Replicate model pages Riff uses and records what the API does not give: what a run costs, the form's
// inputs and output, and whether the model is online. No key, no paid call: one plain GET of each page.
//   node scripts/replicate-model-pages.mjs [owner/name ...]     (no ids: the list in the tool)
// Writes `.internal/replicate-models/` (one JSON per model, TABLE.md), refreshes packages/core/src/provider/replicate/page-rates.ts,
// and keeps the pinned models' schemas in replicate/schema-snapshot.json.
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { rolldown } from "rolldown";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "node_modules/.cache/riff-model-pages/main.mjs");
mkdirSync(dirname(out), { recursive: true });
const bundle = await rolldown({ input: join(root, "packages/local/src/provider/model-pages-main.ts"), platform: "node", logLevel: "silent" });
await bundle.write({ file: out, format: "esm", codeSplitting: false });
await bundle.close();
const run = spawnSync(process.execPath, [out, ...process.argv.slice(2)], { stdio: "inherit", cwd: root });
process.exit(run.status ?? 1);
