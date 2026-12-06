#!/usr/bin/env node
// Riff's local MCP server over stdio. The calling app launches this script and speaks MCP on stdin and stdout.
// Nothing listens on a port. Logs go to stderr so stdout stays clean protocol.
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { rolldown } from "rolldown";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "node_modules/.cache/riff-mcp/mcp.mjs");
mkdirSync(dirname(out), { recursive: true });

const NATIVE = ["better-sqlite3", "sharp", "playwright", "onnxruntime-node", "ffmpeg-static", "ffprobe-static", "@mediapipe/tasks-vision", "@aws-sdk/client-s3", "@aws-sdk/s3-request-presigner"];
const bundle = await rolldown({
  input: join(root, "packages/local/src/mcp/main.ts"),
  platform: "node",
  external: (id) => NATIVE.some((name) => id === name || id.startsWith(`${name}/`)),
  logLevel: "silent",
  plugins: [{
    name: "raw-sql",
    resolveId(source, importer) { return source.endsWith("?raw") && importer ? resolve(dirname(importer), source) : null; },
    load(id) { return id.endsWith("?raw") ? `export default ${JSON.stringify(readFileSync(id.slice(0, -4), "utf8"))};` : null; },
  }],
});
await bundle.write({ file: out, format: "esm", codeSplitting: false });
await bundle.close();

const child = spawn(process.execPath, [out], { stdio: ["inherit", "inherit", "inherit"], cwd: root, env: process.env });
child.on("exit", (code) => process.exit(code ?? 0));
