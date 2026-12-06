#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:net";
import { dataDir, pickPort, PORT_FIRST, repoRoot } from "./lib.mjs";

function busy(port) {
  return new Promise((resolve) => {
    const s = createServer();
    s.unref();
    s.once("error", () => resolve(true));
    s.once("listening", () => s.close(() => resolve(false)));
    s.listen(port, "127.0.0.1");
  });
}

function openBrowser(url) {
  const plat = process.platform;
  const cmd = plat === "darwin" ? "open" : plat === "win32" ? "cmd" : "xdg-open";
  const args = plat === "win32" ? ["/c", "start", "", url] : [url];
  spawnSync(cmd, args, { stdio: "ignore" });
}

if (process.env.RIFF_FAKE_PROVIDER === "1" || process.env.RIFF_E2E === "1") {
  console.error("Test providers are unavailable under npm start. Use npm run dev for local fixtures.");
  process.exit(1);
}

try {
  if (readFileSync(join(repoRoot, "apps/web/.next/riff-build-mode"), "utf8") !== "production") throw new Error();
} catch { console.error("A production build is required. Run npm run build, then npm start."); process.exit(1); }

const preferred = Number(process.env.PORT) || PORT_FIRST;
let port;
try {
  port = await pickPort(preferred, busy);
} catch (e) {
  console.error(e instanceof Error ? e.message : "No free port from 3000 to 3010.");
  process.exit(1);
}

const url = `http://127.0.0.1:${port}`;
console.log(`Open ${url}`);
openBrowser(url);

const child = spawn(process.execPath, [join(repoRoot, "apps/web/.next/standalone/apps/web/server.js")], {
  cwd: repoRoot,
  stdio: "inherit",
  env: { ...process.env, PORT: String(port), HOSTNAME: "127.0.0.1", RIFF_PUBLIC_DIR: join(repoRoot, "apps/web/.next/standalone/apps/web/public"), RIFF_DATA_DIR: dataDir() },
});
child.on("exit", (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  process.exit(code ?? 1);
});
