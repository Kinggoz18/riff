#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { checkDataFolder, checkDisk, checkEncryptionKey, checkMediaTools, checkNode, printCheck, repoRoot, warn } from "./lib.mjs";
import { checkFaceLandmark, checkOutsideFetch, checkPinnedModels } from "./doctor-pipeline.mjs";

checkNode();
await checkDisk();
checkDataFolder();
await checkMediaTools();
checkEncryptionKey();
// Before the checks that need a saved key and the network, so it reports even on a computer with no key yet.
checkMcpServer();
await checkFaceLandmark();
await checkPinnedModels();
await checkOutsideFetch();
console.log("OK");

/** Starts the MCP server once, as an AI app would, and lists its tools. Only a warning: Riff works without it. */
function checkMcpServer() {
  printCheck("MCP server");
  const run = spawnSync(process.execPath, [join(repoRoot, "scripts/mcp.mjs"), "--check"], { encoding: "utf8", timeout: 60_000 });
  if (run.status !== 0) warn(`The MCP server did not start${run.stderr?.trim() ? `: ${run.stderr.trim()}` : "."}`, "Run npm ci, then npm run doctor again.");
}
