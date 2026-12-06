#!/usr/bin/env node
// Layout library intake: turns CC0 model packs into the layout library's data file and catalogue. Run by us, never at render.
//   node scripts/layout-intake.mjs [intake folder] [config.json]
// Each pack is one folder under the intake folder with its licence file beside the models. See packages/local/src/blocking/intake.
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { rolldown } from "rolldown";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "node_modules/.cache/riff-layout-intake/main.mjs");
mkdirSync(dirname(out), { recursive: true });
const bundle = await rolldown({ input: join(root, "packages/local/src/blocking/intake/main.ts"), platform: "node", logLevel: "silent" });
await bundle.write({ file: out, format: "esm", codeSplitting: false });
await bundle.close();
const run = spawnSync(process.execPath, [out, ...process.argv.slice(2)], { stdio: "inherit", cwd: root });
process.exit(run.status ?? 1);
