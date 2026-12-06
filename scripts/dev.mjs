#!/usr/bin/env node
import { join } from "node:path";
import { spawn } from "node:child_process";
import { checkDataFolder, dataDir, ensureLayout, repoRoot } from "./lib.mjs";

checkDataFolder(dataDir(), { create: true });
ensureLayout(dataDir());

const child = spawn("npm", ["run", "dev", "-w", "@riff/web"], {
  cwd: repoRoot,
  stdio: "inherit",
  env: { ...process.env, RIFF_PUBLIC_DIR: join(repoRoot, "apps/web/public"), RIFF_DATA_DIR: dataDir(), RIFF_FAKE_PROVIDER: "1" },
});
child.on("exit", (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  process.exit(code ?? 1);
});
