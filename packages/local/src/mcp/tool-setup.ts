import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { invalidInput, parseMcpToolExtension, type ExtensionInput } from "@riff/core";
import { EXTENSIONS_FILE } from "./extensions.js";
import { McpSession, type McpServerCommand } from "./session.js";

export type FoundTool = { tool: string; label: string; description: string; inputs: Record<string, ExtensionInput> };

/** A command line split into its words, keeping quoted parts whole. */
function words(line: string): string[] {
  const out: string[] = [];
  for (const m of line.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)) out.push(m[1] ?? m[2] ?? m[3] ?? "");
  return out;
}

function serverOf(raw: unknown): McpServerCommand | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const row = raw as { command?: unknown; args?: unknown; env?: unknown };
  if (typeof row.command !== "string" || !row.command.trim()) return null;
  const env: Record<string, string> = {};
  if (row.env && typeof row.env === "object" && !Array.isArray(row.env)) for (const [k, v] of Object.entries(row.env as Record<string, unknown>)) if (typeof v === "string") env[k] = v;
  return { command: row.command.trim(), args: Array.isArray(row.args) ? row.args.filter((a): a is string => typeof a === "string") : [], ...(Object.keys(env).length ? { env } : {}) };
}

/**
 * The server a person pasted, in any of the forms they are likely to have: the `mcpServers` block other apps use, one
 * server's `{ command, args, env }`, or the command line itself.
 */
export function parseServerEntry(text: string): Array<{ name: string; server: McpServerCommand }> {
  const trimmed = text.trim();
  if (!trimmed) throw invalidInput("Paste the server's entry first.", "Use the mcpServers block from its instructions, or its command line.");
  if (trimmed.startsWith("{")) {
    let raw: unknown;
    try { raw = JSON.parse(trimmed); } catch { throw invalidInput("That entry is not valid JSON.", "Copy the whole block, braces included."); }
    const block = (raw as { mcpServers?: unknown }).mcpServers ?? (raw as { servers?: unknown }).servers;
    if (block && typeof block === "object" && !Array.isArray(block)) {
      const found = Object.entries(block as Record<string, unknown>).flatMap(([name, value]) => { const server = serverOf(value); return server ? [{ name, server }] : []; });
      if (found.length) return found.slice(0, 5);
    }
    const one = serverOf(raw);
    if (one) return [{ name: "server", server: one }];
    throw invalidInput("That entry has no command.", "It needs a command, and usually args.");
  }
  const [command, ...args] = words(trimmed);
  if (!command) throw invalidInput("That entry has no command.", "Paste the command that starts the server.");
  return [{ name: "server", server: { command, args } }];
}

type Schema = { type?: unknown; enum?: unknown; description?: unknown; default?: unknown; items?: { type?: unknown }; properties?: Record<string, Schema>; required?: unknown };

/** The form for a tool, from the inputs it publishes. A kind Riff has no field for becomes JSON. */
export function inputsFromSchema(schema: unknown): Record<string, ExtensionInput> {
  const root = (schema ?? {}) as Schema;
  const required = new Set(Array.isArray(root.required) ? root.required.filter((r): r is string => typeof r === "string") : []);
  const out: Record<string, ExtensionInput> = {};
  for (const [name, prop] of Object.entries(root.properties ?? {}).slice(0, 30)) {
    if (!/^[\w.-]{1,60}$/.test(name)) continue;
    const kinds = Array.isArray(prop.type) ? prop.type : [prop.type];
    const type: ExtensionInput["type"] = kinds.includes("string") ? "string" : kinds.includes("number") || kinds.includes("integer") ? "number" : kinds.includes("boolean") ? "boolean" : kinds.includes("array") && (prop.items?.type === "string" || prop.items?.type === undefined) ? "list" : "json";
    const options = (type === "string" || type === "number") && Array.isArray(prop.enum) ? prop.enum.filter((o): o is string | number => typeof o === type).slice(0, 40) : [];
    const fallback = (type === "string" || type === "number" || type === "boolean") && typeof prop.default === type ? (prop.default as string | number | boolean) : undefined;
    out[name] = {
      type,
      ...(required.has(name) ? { required: true } : {}),
      ...(typeof prop.description === "string" && prop.description.trim() ? { description: prop.description.trim().slice(0, 200) } : {}),
      ...(options.length ? { options } : {}),
      ...(fallback !== undefined && (!options.length || options.includes(fallback as string | number)) ? { default: fallback } : {}),
    };
  }
  return out;
}

/** Start the server, ask what tools it has, and stop it. Nothing is run. */
export async function probeServerTools(server: McpServerCommand): Promise<FoundTool[]> {
  const session = await McpSession.open(server, 20_000);
  try {
    return (await session.listTools()).slice(0, 60).map((tool) => ({ tool: tool.name, label: tool.name.replace(/[_-]+/g, " ").replace(/^./, (c) => c.toUpperCase()).slice(0, 60), description: tool.description.slice(0, 300), inputs: inputsFromSchema(tool.inputSchema) }));
  } finally {
    session.close();
  }
}

function readFile(dataDir: string): { extensions: unknown[]; rest: Record<string, unknown> } {
  const file = join(dataDir, EXTENSIONS_FILE);
  if (!existsSync(file)) return { extensions: [], rest: {} };
  let raw: unknown;
  try { raw = JSON.parse(readFileSync(file, "utf8")); } catch { throw invalidInput(`${EXTENSIONS_FILE} is not valid JSON.`, "Fix or remove the file in your data folder, then try again."); }
  const row = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const { extensions, ...rest } = row;
  return { extensions: Array.isArray(extensions) ? extensions : [], rest };
}

function slug(text: string): string {
  const s = text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").replace(/^[^a-z]+/, "").slice(0, 36).replace(/-+$/, "");
  return s.length >= 2 ? s : "tool";
}

/**
 * Add tools from one server to `<dataDir>/extensions.json`, the same file a person can edit by hand. Each entry is read back
 * through the app's own reader before anything is written, and entries already in the file are kept as they are.
 */
export function addToolExtensions(dataDir: string, server: McpServerCommand, tools: ReadonlyArray<{ tool?: unknown; label?: unknown; produces?: unknown; inputs?: unknown; cost?: unknown }>): { added: string[] } {
  if (!server?.command) throw invalidInput("The server has no command.", "Paste its entry again.");
  if (!tools.length) throw invalidInput("Choose at least one tool.", "Tick the tools you want to add.");
  const { extensions, rest } = readFile(dataDir);
  const used = new Set<string>(["replicate", "fal", ...extensions.map((row) => String((row as { id?: unknown })?.id ?? ""))]);
  const added: string[] = [];
  const next = [...extensions];
  for (const row of tools.slice(0, 40)) {
    const tool = typeof row.tool === "string" ? row.tool.trim() : "";
    const base = slug(tool);
    let id = base;
    for (let n = 2; used.has(id); n++) id = `${base.slice(0, 33)}-${n}`;
    const entry = { id, label: typeof row.label === "string" && row.label.trim() ? row.label.trim().slice(0, 60) : tool, tool, produces: row.produces, inputs: row.inputs ?? {}, ...(row.cost ? { cost: row.cost } : {}), server: { command: server.command, args: server.args ?? [], ...(server.env ? { env: server.env } : {}) } };
    parseMcpToolExtension(entry);
    used.add(id);
    added.push(id);
    next.push(entry);
  }
  writeFileSync(join(dataDir, EXTENSIONS_FILE), `${JSON.stringify({ ...rest, extensions: next }, null, 2)}\n`);
  return { added };
}

/** Take one tool out of `extensions.json`. The server it came from is not touched. */
export function removeToolExtension(dataDir: string, id: string): boolean {
  const { extensions, rest } = readFile(dataDir);
  const next = extensions.filter((row) => (row as { id?: unknown })?.id !== id);
  if (next.length === extensions.length) return false;
  writeFileSync(join(dataDir, EXTENSIONS_FILE), `${JSON.stringify({ ...rest, extensions: next }, null, 2)}\n`);
  return true;
}
