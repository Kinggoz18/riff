import { resolve } from "node:path";
import { nodeSha256 } from "../hash.js";
import { openLocal } from "../runtime.js";
import { MCP_CLIENT_IDS, mcpClientBlocks, type McpClientId } from "./clients.js";
import { stableNodePath } from "./node-path.js";
import { createMcpHandler, serveStdio } from "./server.js";

/**
 * Stdio entry, started by `scripts/mcp.mjs`. The calling app launches it and talks over stdin and stdout; nothing listens on
 * a port. It never starts the worker: queued work is picked up by the app when it is running.
 *
 * - no flag: serve MCP on stdin and stdout.
 * - `--check`: open the data folder, list the tools once and exit, so a setup can tell the server works without an app.
 * - `--print [app]`: how each AI app adds this server, with this install's paths filled in.
 */
const dataDir = resolve(process.env.RIFF_DATA_DIR || "data");
const [flag, wanted] = process.argv.slice(2);
const say = (line: string) => process.stdout.write(`${line}\n`);
const problem = (line: string, code = 1): never => {
  process.stderr.write(`${line}\n`);
  process.exit(code);
};

if (flag === "--print") {
  const launcher = process.env.RIFF_MCP_LAUNCHER || resolve("scripts/mcp.mjs");
  const blocks = mcpClientBlocks({ command: stableNodePath(), args: [launcher], env: { RIFF_DATA_DIR: dataDir } }, process.platform);
  if (wanted && !MCP_CLIENT_IDS.includes(wanted as McpClientId)) problem(`Unknown app ${wanted}. Use one of: ${MCP_CLIENT_IDS.join(", ")}.`);
  for (const block of blocks.filter((b) => !wanted || b.id === wanted)) {
    if (!wanted) say(`${block.label}: ${block.where}`);
    else process.stderr.write(`${block.where}\n`);
    say(block.text);
    if (block.link) say(`${block.link.label}: ${block.link.href}`);
    if (!wanted) say("");
  }
  process.exit(0);
}

if (flag && flag !== "--check") problem(`Unknown option ${flag}. Use --check, or --print with one of: ${MCP_CLIENT_IDS.join(", ")}.`);

let s: ReturnType<typeof openLocal>;
try {
  s = openLocal({ dataDir, start: false });
} catch (e) {
  problem(`Riff could not open its data folder at ${dataDir} (${e instanceof Error ? e.message : String(e)}). Run npm run setup in the Riff folder, then try again.`);
}
const handle = createMcpHandler({
  ownerId: "local", dataDir: s!.dataDir, repository: s!.repository, queue: s!.jobQueue, settings: s!.settings, usage: s!.usage,
  spend: { secrets: s!.secrets, gates: s!.gates, ledger: s!.ledger, storage: s!.getStorage(), log: s!.log, hash: nodeSha256 },
  film: { voices: s!.voices, qa: s!.qa },
});

if (flag === "--check") {
  await handle({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
  const listed = await handle({ jsonrpc: "2.0", id: 2, method: "tools/list" });
  const names = ((listed?.result as { tools?: Array<{ name: string }> } | undefined)?.tools ?? []).map((t) => t.name);
  const paid = s!.settings.getMcpSpend();
  s!.db.close();
  if (!names.length) problem("Riff's MCP server started but listed no tools.");
  say(`Riff's MCP server works. Data folder: ${dataDir}`);
  say(`Tools: ${names.join(", ")}`);
  say(paid ? "Paid jobs are on." : "Paid jobs are off until the user turns them on in Settings, Advanced.");
  process.exit(0);
}

await serveStdio(handle, process.stdin, (line) => process.stdout.write(`${line}\n`));
s!.db.close();
