#!/usr/bin/env node
// Riff's local MCP server over stdio. The calling app launches this script and speaks MCP on stdin and stdout.
// Nothing listens on a port. Messages go to stderr so stdout stays clean protocol.
//
//   node scripts/mcp.mjs                 serve MCP on stdin and stdout (what an AI app runs)
//   node scripts/mcp.mjs --check         start once, list the tools and exit
//   node scripts/mcp.mjs --print [app]   how each AI app adds Riff, with this install's paths filled in
//                                        (claude-code, claude-desktop, cursor, codex, vscode, antigravity)
//
// Run it with node, not npm run, which prints a banner on stdout. It works from any folder.
const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 13)) {
  process.stderr.write(`Riff needs Node 22.13 or newer, and ${process.execPath} is ${process.versions.node}. Use the full path of a newer node as the command.\n`);
  process.exit(1);
}

const { spawn } = await import("node:child_process");
const { mkdirSync, readFileSync, renameSync } = await import("node:fs");
const { dirname, join, resolve } = await import("node:path");
const { fileURLToPath } = await import("node:url");
const { dataDir, ensureLayout, repoRoot } = await import("./lib.mjs");

const stop = (line) => {
  process.stderr.write(`${line}\n`);
  process.exit(1);
};

const launcher = fileURLToPath(import.meta.url);
const data = dataDir();
const printing = process.argv[2] === "--print";

// The first launch may come before Riff has ever run: make the data folder the same way npm start does.
if (!printing) {
  try {
    ensureLayout(data);
  } catch {
    stop(`Riff could not create its data folder at ${data}. Check that the folder can be written, or set RIFF_DATA_DIR to one that can.`);
  }
}

let rolldown;
try {
  ({ rolldown } = await import("rolldown"));
} catch {
  stop(`Riff's packages are not installed. Run npm ci in ${repoRoot}, then try again.`);
}

const out = join(repoRoot, "node_modules/.cache/riff-mcp/mcp.mjs");
// Several apps may start Riff at once: each writes its own file and moves it into place, so none reads a half-written one.
const staging = `${out}.${process.pid}.tmp`;
mkdirSync(dirname(out), { recursive: true });

const NATIVE = ["better-sqlite3", "sharp", "playwright", "onnxruntime-node", "ffmpeg-static", "ffprobe-static", "@mediapipe/tasks-vision", "@aws-sdk/client-s3", "@aws-sdk/s3-request-presigner"];
const bundle = await rolldown({
  input: join(repoRoot, "packages/local/src/mcp/main.ts"),
  platform: "node",
  external: (id) => NATIVE.some((name) => id === name || id.startsWith(`${name}/`)),
  logLevel: "silent",
  plugins: [{
    name: "raw-sql",
    resolveId(source, importer) { return source.endsWith("?raw") && importer ? resolve(dirname(importer), source) : null; },
    load(id) { return id.endsWith("?raw") ? `export default ${JSON.stringify(readFileSync(id.slice(0, -4), "utf8"))};` : null; },
  }],
});
await bundle.write({ file: staging, format: "esm", codeSplitting: false });
await bundle.close();
renameSync(staging, out);

const child = spawn(process.execPath, [out, ...process.argv.slice(2)], {
  stdio: ["inherit", "inherit", "inherit"],
  cwd: repoRoot,
  env: { ...process.env, RIFF_DATA_DIR: data, RIFF_MCP_LAUNCHER: launcher },
});
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => child.kill(signal));
child.on("exit", (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
