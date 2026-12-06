import { describe, expect, it } from "vitest";
import { parseMcpToolExtension } from "@riff/core";
import { callMcpTool, checkExtensionCost } from "./client.js";

/** A tiny MCP server in one node process: echoes the prompt, or errors on request. */
const FAKE = `
let buf = "";
process.stdin.on("data", (c) => { buf += c; let at; while ((at = buf.indexOf("\\n")) >= 0) { const line = buf.slice(0, at); buf = buf.slice(at + 1); if (!line.trim()) continue; const m = JSON.parse(line); if (m.id === undefined) continue;
  if (m.method === "initialize") process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "fake" } } }) + "\\n");
  else if (m.method === "tools/call") { const a = m.params.arguments; process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: a.fail ? { isError: true, content: [{ type: "text", text: "it broke" }] } : { content: [{ type: "text", text: "made: " + a.prompt }] } }) + "\\n"); } } });
`;
const server = { command: process.execPath, args: ["-e", FAKE] };

describe("MCP client extension", () => {
  it("runs a tool on a server it launches and returns the text", async () => {
    expect(await callMcpTool(server, "make", { prompt: "a boat" })).toBe("made: a boat");
  }, 20_000);

  it("reports a tool error and a server that will not start", async () => {
    await expect(callMcpTool(server, "make", { fail: true })).rejects.toThrow(/it broke/);
    await expect(callMcpTool({ command: "/no/such/binary" }, "make", {})).rejects.toThrow(/could not be started|stopped before/);
  }, 20_000);

  it("asks before an unpriced tool runs and never runs one above the limit", () => {
    const unpriced = parseMcpToolExtension({ id: "poster", tool: "make", produces: "image" });
    expect(() => checkExtensionCost(unpriced, {})).toThrow(/No price listed/);
    expect(checkExtensionCost(unpriced, { confirmUnpriced: true })).toEqual({ usd: null });
    const priced = parseMcpToolExtension({ id: "speak", tool: "say", produces: "audio", cost: { kind: "per-second", usd: 0.1 } });
    expect(checkExtensionCost(priced, { durationSec: 5, maxUsd: 1 })).toEqual({ usd: 0.5 });
    expect(() => checkExtensionCost(priced, { durationSec: 5, maxUsd: 0.2 })).toThrow(/above your limit/);
  });
});
