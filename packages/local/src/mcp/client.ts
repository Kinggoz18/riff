import { McpSession, type McpCallOptions, type McpResult, type McpServerCommand } from "./session.js";
import { extensionCallUsd, invalidInput, type McpToolExtension } from "@riff/core";

export type { McpAnswer, McpBlock, McpCallOptions, McpProgress, McpQuestion, McpResult, McpServerCommand } from "./session.js";

/**
 * The price check before an extension runs. A listed cost passes. An unknown cost ("No price listed") runs only after an
 * explicit yes, and a listed cost above `maxUsd` never runs.
 */
export function checkExtensionCost(ext: Pick<McpToolExtension, "cost" | "label">, opts: { durationSec?: number; maxUsd?: number; confirmUnpriced?: boolean }): { usd: number | null } {
  if (ext.cost.kind === "per-second" && !(opts.durationSec && opts.durationSec > 0)) throw invalidInput(`${ext.label} is priced per second.`, "Say how many seconds you want.");
  const usd = extensionCallUsd(ext.cost, opts.durationSec ?? 0);
  if (usd === null) {
    if (!opts.confirmUnpriced) throw invalidInput(`No price listed for ${ext.label}.`, "Confirm that you want to run it without a price.");
    return { usd: null };
  }
  if (opts.maxUsd !== undefined && usd > opts.maxUsd) throw invalidInput(`${ext.label} costs about $${usd.toFixed(2)}, above your limit.`, "Raise the limit, or choose another tool.");
  return { usd };
}

/** Run one tool on an MCP server that Riff launches over stdio, and return the text it sends back. The server is stopped afterwards. */
export async function callMcpTool(server: McpServerCommand, tool: string, input: Record<string, unknown>, opts: McpCallOptions = {}): Promise<string> {
  return (await callMcpToolFull(server, tool, input, opts)).text;
}

/** Same call, also returning the picture, sound, clip and page blocks a tool sends back. */
export async function callMcpToolFull(server: McpServerCommand, tool: string, input: Record<string, unknown>, opts: McpCallOptions = {}): Promise<McpResult> {
  const session = await McpSession.open(server, Math.min(opts.timeoutMs ?? 60_000, 30_000));
  try {
    return await session.call(tool, input, opts);
  } finally {
    session.close();
  }
}
