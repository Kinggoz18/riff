#!/usr/bin/env node
const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 13)) {
  console.error("Node 22.13 or newer is required.");
  console.error(`This shell is on ${process.versions.node} (${process.execPath}).`);
  console.error("Install Node 22.13, then run npm run setup again.");
  process.exit(1);
}

const { execFileSync } = await import("node:child_process");
const {
  checkDataFolder,
  checkDisk,
  checkEncryptionKey,
  checkMediaTools,
  checkNode,
  dataDir,
  ensureLayout,
  fail,
  finishInstall,
  repoRoot,
  runNpm,
} = await import("./lib.mjs");
const { ensurePersonModels } = await import("../packages/local/src/person-track/models.mjs");
const { ensureFaceModel } = await import("../packages/local/src/face-track/meta.mjs");

checkNode();
finishInstall();
await checkDisk();
checkDataFolder(dataDir(), { create: true });
ensureLayout(dataDir());
await checkMediaTools();
checkEncryptionKey();
try {
  if (process.env.RIFF_FAKE_PROVIDER !== "1") {
    await ensureFaceModel(dataDir());
    await ensurePersonModels(dataDir());
    execFileSync(process.execPath, ["node_modules/playwright/cli.js", "install", "chromium"], { stdio: "inherit" });
  }
} catch {
  fail("The face landmark model could not be downloaded.", "Check your connection and run npm run setup again.");
}

if (process.env.RIFF_SKIP_BUILD !== "1") {
  runNpm(["ci"], repoRoot);
  runNpm(["run", "build"], repoRoot);
  console.log("Ready. Run: npm start");
} else console.log("Setup checks passed.");
