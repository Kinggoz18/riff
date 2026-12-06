import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { runIntake, writeIntake, type IntakeConfig } from "./intake.js";

/** `node scripts/layout-intake.mjs <intake folder> <config.json>` from the repo root. */
const [intake = ".artifacts/layout-library-intake", configPath = ".internal/layout-packs.json"] = process.argv.slice(2);
const config = JSON.parse(await readFile(resolve(configPath), "utf8")) as IntakeConfig;
const result = await runIntake(resolve(intake), config);
await writeIntake(result, {
  publicLayoutDir: resolve("apps/web/public/layout"),
  cataloguePath: resolve("packages/core/src/blocking/packs-catalogue.ts"),
  reportDir: resolve(".artifacts/layout-library-out"),
});
process.stdout.write(`${result.catalogue.assets.length} props, ${result.catalogue.clips.length} clips${result.catalogue.figures ? ", jointed figure" : ""}. Data: apps/web/public/layout/${result.catalogue.data}. Report: .artifacts/layout-library-out/report.md\n`);
if (result.refused.length) process.stdout.write(`Refused ${result.refused.length}:\n${result.refused.map((r) => `  ${r}`).join("\n")}\n`);
