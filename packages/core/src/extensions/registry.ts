import { invalidInput } from "../errors.js";
import { createProviderClient } from "../provider/client.js";
import { PROVIDER_KINDS, providerLabel } from "../provider/models.js";
import type { Extension, ExtensionCost, ExtensionInput, McpToolExtension, ProviderExtension } from "./types.js";

/** Replicate and Fal as extensions. They add no behavior; they are the existing clients under the extension contract. */
export function builtInExtensions(): ProviderExtension[] {
  return PROVIDER_KINDS.map((kind) => ({
    type: "provider" as const,
    id: kind,
    label: providerLabel(kind),
    builtIn: true as const,
    client: (key: string) => createProviderClient({ key, kind }),
  }));
}

const ID = /^[a-z][a-z0-9-]{1,40}$/;

export function parseExtensionCost(raw: unknown): ExtensionCost {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { kind: "unknown" };
  const row = raw as Record<string, unknown>;
  const usd = typeof row.usd === "number" && Number.isFinite(row.usd) && row.usd >= 0 ? row.usd : null;
  if (row.kind === "per-call" && usd !== null) return { kind: "per-call", usd };
  if (row.kind === "per-second" && usd !== null) return { kind: "per-second", usd };
  return { kind: "unknown" };
}

/** Reads one tool entry from an extension manifest. Anything it cannot read is refused, never guessed. */
export function parseMcpToolExtension(raw: unknown): McpToolExtension {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw invalidInput("The extension entry is not valid.", "Use an object with an id, a tool and its inputs.");
  const row = raw as Record<string, unknown>;
  const id = typeof row.id === "string" ? row.id.trim() : "";
  const tool = typeof row.tool === "string" ? row.tool.trim() : "";
  const label = typeof row.label === "string" && row.label.trim() ? row.label.trim().slice(0, 60) : id;
  if (!ID.test(id)) throw invalidInput("The extension id is not valid.", "Use lowercase letters, numbers and dashes, starting with a letter.");
  if (!tool || tool.length > 120) throw invalidInput("The extension needs the MCP tool name.", "Add the tool name from the server.");
  if (row.produces !== "image" && row.produces !== "video" && row.produces !== "audio" && row.produces !== "text") throw invalidInput("The extension must say what it makes.", "Use image, video, audio or text.");
  const inputs: McpToolExtension["inputs"] = {};
  if (row.inputs && typeof row.inputs === "object" && !Array.isArray(row.inputs)) {
    for (const [name, spec] of Object.entries(row.inputs as Record<string, unknown>)) {
      const s = spec as { type?: unknown; required?: unknown; description?: unknown; options?: unknown; default?: unknown } | null;
      if (!s || !["string", "number", "boolean", "asset", "list", "json"].includes(String(s.type))) throw invalidInput(`The input ${name} has no valid type.`, "Use string, number, boolean, asset, list or json.");
      const options = Array.isArray(s.options) && (s.type === "string" || s.type === "number") ? s.options.filter((o): o is string | number => typeof o === s.type).slice(0, 40) : [];
      const fallback = (s.type === "string" || s.type === "number" || s.type === "boolean") && typeof s.default === s.type && (options.length === 0 || options.includes(s.default as string | number)) ? (s.default as string | number | boolean) : undefined;
      inputs[name] = { type: s.type as ExtensionInput["type"], ...(s.type === "asset" && ((s as { accept?: unknown }).accept === "image" || (s as { accept?: unknown }).accept === "video" || (s as { accept?: unknown }).accept === "audio") ? { accept: (s as { accept: "image" | "video" | "audio" }).accept } : {}), ...(s.type === "asset" && (s as { as?: unknown }).as === "url" ? { as: "url" as const } : {}), ...(s.required === true ? { required: true } : {}), ...(typeof s.description === "string" && s.description.trim() ? { description: s.description.trim().slice(0, 160) } : {}), ...(options.length ? { options } : {}), ...(fallback !== undefined ? { default: fallback } : {}) };
    }
  }
  return { type: "mcp-tool", id, label, builtIn: false, tool, produces: row.produces, inputs, cost: parseExtensionCost(row.cost), ...(row.keepAlive === true ? { keepAlive: true } : {}) };
}

/** Built-ins first, then manifest entries. An id used twice, or one that shadows a built-in, is refused. */
export function buildRegistry(manifest: readonly unknown[] = []): Extension[] {
  const out: Extension[] = [...builtInExtensions()];
  const seen = new Set<string>(out.map((e) => e.id));
  for (const entry of manifest) {
    const ext = parseMcpToolExtension(entry);
    if (seen.has(ext.id)) throw invalidInput(`The extension id ${ext.id} is already used.`, "Give each extension its own id.");
    seen.add(ext.id);
    out.push(ext);
  }
  return out;
}

/** The most one call can cost, or null when the manifest does not say. Callers must ask before an unknown cost runs. */
export function extensionCallUsd(cost: ExtensionCost, durationSec = 0): number | null {
  if (cost.kind === "per-call") return cost.usd;
  if (cost.kind === "per-second") return Math.round(cost.usd * durationSec * 100) / 100;
  return null;
}
