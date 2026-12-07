import { accessSync, constants, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { statfs } from "node:fs/promises";
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const MIN_NODE = 22;
export const MIN_DISK_BYTES = 2 * 1024 * 1024 * 1024;
export const KEY_BYTES = 32;
export const PORT_FIRST = 3000;
export const PORT_LAST = 3010;

export const repoRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));

export function dataDir() {
  const fromEnv = process.env.RIFF_DATA_DIR;
  if (fromEnv && fromEnv.length > 0) return isAbsolute(fromEnv) ? fromEnv : resolve(process.cwd(), fromEnv);
  return join(repoRoot, "data");
}

export function keyPath(dir = dataDir()) {
  return join(dir, "secret.key");
}

export function printCheck(name) {
  console.log(`Checking ${name}`);
}

export function fail(problem, fix) {
  console.error(`Problem: ${problem}`);
  console.error(`Fix: ${fix}`);
  process.exit(1);
}

export function warn(problem, fix) {
  console.log(`Warning: ${problem}`);
  console.log(`Fix: ${fix}`);
}

export function nodeMajor() {
  return Number(process.versions.node.split(".")[0]);
}

export function checkNode() {
  printCheck("Node");
  if (nodeMajor() < MIN_NODE || (nodeMajor() === 22 && Number(process.versions.node.split(".")[1]) < 13)) {
    fail("Node 22.13 or newer is required.", "Install Node 22.13, then run npm run setup again.");
  }
}

export async function checkDisk(dir = dataDir()) {
  printCheck("disk");
  const target = existsSync(dir) ? dir : dirname(dir);
  try {
    const s = await statfs(target);
    const free = Number(s.bavail) * Number(s.bsize);
    if (free < MIN_DISK_BYTES) fail("Not enough free disk.", "Free 2 GB and run npm run setup again.");
  } catch {
    console.log("Disk space was not checked.");
  }
}

export function ensureLayout(dir = dataDir()) {
  mkdirSync(join(dir, "tmp"), { recursive: true });
  mkdirSync(join(dir, "files"), { recursive: true });
  mkdirSync(join(dir, "models"), { recursive: true });
  const key = keyPath(dir);
  if (existsSync(key) && readFileSync(key).length === KEY_BYTES) return;
  writeFileSync(key, randomBytes(KEY_BYTES), { mode: 0o600 });
}

export function checkDataFolder(dir = dataDir(), opts = { create: false }) {
  printCheck("data folder");
  try {
    if (opts.create) mkdirSync(dir, { recursive: true });
    const target = existsSync(dir) ? dir : dirname(dir);
    accessSync(target, constants.W_OK);
    if (opts.create) {
      const probe = join(dir, ".write-check");
      writeFileSync(probe, "ok");
      rmSync(probe, { force: true });
    }
  } catch {
    fail("The data folder is not writable.", "Choose a writable folder and set RIFF_DATA_DIR.");
  }
}

// The first start of a newly downloaded binary can take ten seconds or more while macOS checks it, so the version probe
// waits for that; a binary that is broken still fails, it only takes longer to say so.
function spawnVersion(bin) {
  const r = spawnSync(bin, ["-version"], { encoding: "utf8", timeout: 60_000 });
  return !r.error && r.status === 0 ? (r.stdout || r.stderr || "").split("\n")[0] ?? "" : null;
}

function parseVersion(text) {
  const m = text.match(/version\s+n?(\d+(?:\.\d+)*)/i);
  return m ? m[1].split(".").map(Number) : null;
}

function isNewer(a, b) {
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (x !== y) return x > y;
  }
  return false;
}

function pickMediaBin(systemName, packed) {
  const packedText = packed && existsSync(packed) ? spawnVersion(packed) : null;
  const packedParts = packedText ? parseVersion(packedText) : null;
  const finder = process.platform === "win32" ? "where" : "which";
  const found = spawnSync(finder, [systemName], { encoding: "utf8", timeout: 4000 });
  const system = found.status === 0 ? found.stdout.trim().split("\n")[0]?.trim() : "";
  const systemText = system && existsSync(system) ? spawnVersion(system) : null;
  const systemParts = systemText ? parseVersion(systemText) : null;
  if (system && systemParts && packedParts && isNewer(systemParts, packedParts)) return system;
  if (system && systemParts && !packedParts) return system;
  if (packed && packedText) return packed;
  if (packed && existsSync(packed)) return packed;
  if (system && existsSync(system)) return system;
  return null;
}

/** Uses bundled ffmpeg/ffprobe, or a system binary when it is strictly newer. */
export async function checkMediaTools() {
  printCheck("media tools");
  try {
    const local = await import("@riff/local/ffmpeg");
    if (typeof local.resolveFfmpeg === "function" && typeof local.resolveFfprobe === "function") {
      const fv = spawnVersion(local.resolveFfmpeg());
      const pv = spawnVersion(local.resolveFfprobe());
      if (!fv || !pv) fail("The media tools did not install.", "Run npm run setup, then npm run doctor.");
      const ver = fv.match(/version\s+(\S+)/i);
      if (ver) console.log(ver[1]);
      if (typeof local.vocalPitchKind === "function") {
        const pitch = local.vocalPitchKind();
        console.log(pitch === "rubberband" ? "vocal pitch: rubberband" : "vocal pitch: asetrate");
      }
      return;
    }
  } catch {
    // Node cannot load the TypeScript resolver; fall through to the packages.
  }
  let packedFfmpeg = null;
  let packedFfprobe = null;
  try {
    const { createRequire } = await import("node:module");
    const require = createRequire(import.meta.url);
    const ffmpeg = require("ffmpeg-static");
    const ffprobe = require("ffprobe-static");
    packedFfmpeg = typeof ffmpeg === "string" ? ffmpeg : null;
    packedFfprobe = ffprobe && typeof ffprobe.path === "string" ? ffprobe.path : null;
  } catch {
    packedFfmpeg = null;
    packedFfprobe = null;
  }
  const ffmpeg = pickMediaBin("ffmpeg", packedFfmpeg);
  const ffprobe = pickMediaBin("ffprobe", packedFfprobe);
  const fv = ffmpeg ? spawnVersion(ffmpeg) : null;
  const pv = ffprobe ? spawnVersion(ffprobe) : null;
  if (!fv || !pv) fail("The media tools did not install.", "Run npm run setup, then npm run doctor.");
  const ver = fv.match(/version\s+(\S+)/i);
  if (ver) console.log(ver[1]);
  const filters = spawnSync(ffmpeg, ["-hide_banner", "-filters"], { encoding: "utf8", timeout: 8000 });
  const text = `${filters.stdout ?? ""}\n${filters.stderr ?? ""}`;
  console.log(/\brubberband\b/.test(text) ? "vocal pitch: rubberband" : "vocal pitch: asetrate");
}

export function checkEncryptionKey(dir = dataDir()) {
  printCheck("encryption key");
  const key = keyPath(dir);
  if (!existsSync(key)) fail("The encryption key is missing.", "Run npm run setup.");
  if (readFileSync(key).length !== KEY_BYTES) fail("The encryption key is the wrong size.", "Run npm run setup.");
}

export async function pickPort(preferred, busy) {
  const start = Number.isFinite(preferred) ? Math.trunc(preferred) : PORT_FIRST;
  const seen = new Set();
  const ordered = [];
  const add = (p) => {
    if (!seen.has(p) && p > 0 && p < 65536) {
      seen.add(p);
      ordered.push(p);
    }
  };
  if (start >= PORT_FIRST && start <= PORT_LAST) {
    for (let p = start; p <= PORT_LAST; p++) add(p);
  } else {
    add(start);
    for (let p = PORT_FIRST; p <= PORT_LAST; p++) add(p);
  }
  for (const p of ordered) {
    if (!(await busy(p))) return p;
  }
  throw new Error("No free port from 3000 to 3010.");
}

/** On Windows npm is a .cmd file, which Node starts only through the shell. */
export const npmShell = process.platform === "win32";

/** In a Git checkout, Git runs the repo's own hooks (.githooks), which run the hygiene gate before each commit. */
export function useRepoHooks(root = repoRoot, run = spawnSync) {
  if (existsSync(join(root, ".git"))) run("git", ["config", "core.hooksPath", ".githooks"], { cwd: root, stdio: "ignore" });
}

/**
 * What package install scripts would have done, now that npm runs none (.npmrc sets ignore-scripts: npm would otherwise
 * compile better-sqlite3 from source, though it ships ready binaries). It downloads ffmpeg for this computer, as
 * ffmpeg-static's own install script does, and in a Git checkout sets the repo's hooks. Each step is skipped once done, so
 * everything that needs them (setup, dev, build and the tests) calls it.
 */
export function finishInstall({ root = repoRoot, run = spawnSync } = {}) {
  useRepoHooks(root, run);
  let ffmpeg;
  try {
    ffmpeg = createRequire(join(root, "package.json"))("ffmpeg-static");
  } catch {
    return; // The packages are not installed yet; npm ci comes first.
  }
  if (typeof ffmpeg !== "string" || existsSync(ffmpeg)) return;
  console.log("Downloading ffmpeg for this computer (once)");
  const result = run("npm", ["rebuild", "ffmpeg-static", "--ignore-scripts=false", "--foreground-scripts"], { cwd: root, stdio: "inherit", env: process.env, shell: npmShell });
  if (result.error || result.status !== 0 || !existsSync(ffmpeg)) fail("ffmpeg did not download.", "Check your internet connection, then run the command again.");
}

export function runNpm(args, cwd = repoRoot) {
  execFileSync("npm", args, { cwd, stdio: "inherit", env: process.env, shell: npmShell });
}

/** Whether something on this computer already listens on the port. */
export function portBusy(port) {
  return new Promise((resolve) => {
    const s = createServer();
    s.unref();
    s.once("error", () => resolve(true));
    s.once("listening", () => s.close(() => resolve(false)));
    s.listen(port, "127.0.0.1");
  });
}

export function openBrowser(url) {
  const plat = process.platform;
  const cmd = plat === "darwin" ? "open" : plat === "win32" ? "cmd" : "xdg-open";
  const args = plat === "win32" ? ["/c", "start", "", url] : [url];
  spawnSync(cmd, args, { stdio: "ignore" });
}
