import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadExtensions } from "./extensions.js";
import { addToolExtensions, inputsFromSchema, parseServerEntry, probeServerTools, removeToolExtension } from "./tool-setup.js";

/** A tiny MCP server in one node process that lists two tools. */
const FAKE = `
let buf = "";
const tools = [
  { name: "make_poster", description: "Makes a poster.", inputSchema: { type: "object", required: ["prompt"], properties: { prompt: { type: "string", description: "What it shows." }, style: { type: "string", enum: ["flat", "photo"], default: "flat" }, width: { type: "integer" }, loud: { type: "boolean", default: true }, tags: { type: "array", items: { type: "string" } }, extra: { type: "object" } } } },
  { name: "say-hello", inputSchema: { type: "object", properties: {} } },
];
process.stdin.on("data", (c) => { buf += c; let at; while ((at = buf.indexOf("\\n")) >= 0) { const line = buf.slice(0, at); buf = buf.slice(at + 1); if (!line.trim()) continue; const m = JSON.parse(line); if (m.id === undefined) continue;
  if (m.method === "initialize") process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "fake" } } }) + "\\n");
  else if (m.method === "tools/list") process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { tools } }) + "\\n");
} });
`;
const server = { command: process.execPath, args: ["-e", FAKE] };

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const dataDir = () => { const d = mkdtempSync(join(tmpdir(), "riff-tool-setup-")); dirs.push(d); return d; };

describe("adding a tool from another app", () => {
  it("reads the server entry in the forms people have it", () => {
    expect(parseServerEntry('{ "mcpServers": { "posters": { "command": "node", "args": ["/srv/posters.js"], "env": { "TOKEN": "t", "N": 3 } } } }')).toEqual([{ name: "posters", server: { command: "node", args: ["/srv/posters.js"], env: { TOKEN: "t" } } }]);
    expect(parseServerEntry('{ "command": "uvx", "args": ["posters"] }')).toEqual([{ name: "server", server: { command: "uvx", args: ["posters"] } }]);
    expect(parseServerEntry('node "/my apps/posters.js" --fast')).toEqual([{ name: "server", server: { command: "node", args: ["/my apps/posters.js", "--fast"] } }]);
    expect(() => parseServerEntry("  ")).toThrow(/Paste the server/);
    expect(() => parseServerEntry("{ not json")).toThrow(/not valid JSON/);
    expect(() => parseServerEntry('{ "mcpServers": {} }')).toThrow(/no command/);
  });

  it("builds the form from the inputs a tool publishes", () => {
    expect(inputsFromSchema({ type: "object", required: ["prompt"], properties: { prompt: { type: "string", description: " What it shows. " }, style: { type: "string", enum: ["flat", "photo", 3], default: "flat" }, width: { type: ["integer", "null"] }, loud: { type: "boolean", default: true }, tags: { type: "array", items: { type: "string" } }, extra: { type: "object" }, "bad name!": { type: "string" } } })).toEqual({
      prompt: { type: "string", required: true, description: "What it shows." },
      style: { type: "string", options: ["flat", "photo"], default: "flat" },
      width: { type: "number" },
      loud: { type: "boolean", default: true },
      tags: { type: "list" },
      extra: { type: "json" },
    });
    expect(inputsFromSchema(null)).toEqual({});
  });

  it("asks a real server for its tools without running any", async () => {
    const found = await probeServerTools(server);
    expect(found.map((row) => [row.tool, row.label])).toEqual([["make_poster", "Make poster"], ["say-hello", "Say hello"]]);
    expect(found[0]!.description).toBe("Makes a poster.");
    expect(found[0]!.inputs.prompt).toEqual({ type: "string", required: true, description: "What it shows." });
    await expect(probeServerTools({ command: "/no/such/binary" })).rejects.toThrow(/could not be started|stopped before/);
  }, 30_000);

  it("adds the chosen tools to extensions.json, keeps what is there, and removes one", async () => {
    const dir = dataDir();
    writeFileSync(join(dir, "extensions.json"), JSON.stringify({ note: "mine", extensions: [{ id: "make-poster", tool: "old", produces: "text", server: { command: "node" } }] }));
    const found = await probeServerTools(server);
    const { added } = addToolExtensions(dir, { ...server, env: { TOKEN: "t" } }, [{ ...found[0]!, produces: "image", cost: { kind: "per-call", usd: 0.05 } }, { ...found[1]!, produces: "text" }]);
    expect(added).toEqual(["make-poster-2", "say-hello"]);
    const file = JSON.parse(readFileSync(join(dir, "extensions.json"), "utf8")) as { note: string; extensions: Array<{ id: string }> };
    expect(file.note).toBe("mine");
    expect(file.extensions.map((row) => row.id)).toEqual(["make-poster", "make-poster-2", "say-hello"]);
    const loaded = loadExtensions(dir);
    expect(loaded.warnings).toEqual([]);
    expect(loaded.items[1]).toMatchObject({ id: "make-poster-2", label: "Make poster", tool: "make_poster", produces: "image", cost: { kind: "per-call", usd: 0.05 }, server: { command: process.execPath, env: { TOKEN: "t" } } });
    expect(loaded.items[1]!.inputs.style).toEqual({ type: "string", options: ["flat", "photo"], default: "flat" });
    expect(loaded.items[2]!.cost).toEqual({ kind: "unknown" });

    expect(() => addToolExtensions(dir, server, [{ tool: "x", produces: "poster" }])).toThrow(/must say what it makes/);
    expect(() => addToolExtensions(dir, server, [])).toThrow(/at least one tool/);
    expect(removeToolExtension(dir, "make-poster-2")).toBe(true);
    expect(removeToolExtension(dir, "make-poster-2")).toBe(false);
    expect(loadExtensions(dir).items.map((row) => row.id)).toEqual(["make-poster", "say-hello"]);
  }, 30_000);

  it("leaves a file it cannot read alone", () => {
    const dir = dataDir();
    writeFileSync(join(dir, "extensions.json"), "{ broken");
    expect(() => addToolExtensions(dir, server, [{ tool: "x", produces: "text" }])).toThrow(/not valid JSON/);
    expect(readFileSync(join(dir, "extensions.json"), "utf8")).toBe("{ broken");
  });
});
