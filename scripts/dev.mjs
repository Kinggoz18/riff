#!/usr/bin/env node
import { join } from "node:path";
import { spawn } from "node:child_process";
import { checkDataFolder, dataDir, ensureLayout, finishInstall, npmShell, repoRoot } from "./lib.mjs";

finishInstall();
checkDataFolder(dataDir(), { create: true });
ensureLayout(dataDir());

// Options after the script's name go to `next dev`, for example `--hostname 127.0.0.1 --port 3005`.
const options = process.argv.slice(2);
const child = spawn("npm", ["run", "dev", "-w", "@riff/web", ...(options.length ? ["--", ...options] : [])], {
  cwd: repoRoot,
  stdio: "inherit",
  shell: npmShell,
  env: { ...process.env, RIFF_PUBLIC_DIR: join(repoRoot, "apps/web/public"), RIFF_DATA_DIR: dataDir(), RIFF_FAKE_PROVIDER: "1" },
});
// Stopping this process stops the app too, also when the signal reaches this process alone (a stopped background command).
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => child.kill(signal));
child.on("exit", (code, signal) => {
  if (signal) {
    process.removeAllListeners(signal);
    process.kill(process.pid, signal);
  }
  process.exit(code ?? 1);
});
