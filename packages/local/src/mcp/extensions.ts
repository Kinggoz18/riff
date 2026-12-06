import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseMcpToolExtension, type McpToolExtension } from "@riff/core";
import type { McpServerCommand } from "./client.js";

export const EXTENSIONS_FILE = "extensions.json";
/** Text-only environment values for the server process; anything else is ignored. */
function envOf(raw: unknown): Record<string, string> | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) if (typeof v === "string") out[k] = v;
  return Object.keys(out).length ? out : null;
}

export type LoadedExtension = McpToolExtension & { server: McpServerCommand };

/**
 * Tools from `<dataDir>/extensions.json`: `{ "extensions": [{ id, tool, produces, inputs, cost, server: { command, args } }] }`.
 * An entry that cannot be read is skipped with a warning, so one bad line does not hide the rest.
 */
export function loadExtensions(dataDir: string): { items: LoadedExtension[]; warnings: string[] } {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(join(dataDir, EXTENSIONS_FILE), "utf8"));
  } catch (e) {
    return { items: [], warnings: (e as NodeJS.ErrnoException).code === "ENOENT" ? [] : [`${EXTENSIONS_FILE} is not valid JSON.`] };
  }
  const list = raw && typeof raw === "object" && Array.isArray((raw as { extensions?: unknown }).extensions) ? ((raw as { extensions: unknown[] }).extensions) : [];
  const items: LoadedExtension[] = [];
  const warnings: string[] = [];
  const seen = new Set<string>(["replicate", "fal"]);
  for (const entry of list) {
    try {
      const ext = parseMcpToolExtension(entry);
      const server = (entry as { server?: { command?: unknown; args?: unknown; env?: unknown } }).server;
      if (!server || typeof server.command !== "string" || !server.command) throw new Error("it needs server.command");
      if (seen.has(ext.id)) throw new Error("the id is already used");
      seen.add(ext.id);
      items.push({ ...ext, server: { command: server.command, args: Array.isArray(server.args) ? server.args.filter((a): a is string => typeof a === "string") : [], ...(envOf(server.env) ? { env: envOf(server.env)! } : {}) } });
    } catch (e) {
      warnings.push(`Skipped an extension: ${e instanceof Error ? e.message : "not readable"}`);
    }
  }
  return { items, warnings };
}
