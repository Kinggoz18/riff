#!/usr/bin/env node
// The bench: `npm run bench` plans, blocks and compiles the golden set offline and writes what would be sent. It makes no request.
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { rolldown } from "rolldown";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "node_modules/.cache/riff-bench/bench.mjs");
mkdirSync(dirname(out), { recursive: true });
const bundle = await rolldown({ input: join(root, "packages/local/src/bench/main.ts"), platform: "node", logLevel: "silent" });
await bundle.write({ file: out, format: "esm", codeSplitting: false });
await bundle.close();

const child = spawn(process.execPath, [out, ...process.argv.slice(2)], { stdio: "inherit", cwd: root, env: process.env });
child.on("exit", (code) => process.exit(code ?? 0));
