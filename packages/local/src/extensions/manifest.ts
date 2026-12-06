import { invalidInput, isProviderKind, registerProviderId, unregisterProviderId, LOCAL_MODULE, MODEL_ROLES, localHost, localPresets, parseLocalConfig, type LocalConfig, type PresetRow, type QualityTier } from "@riff/core";
import { isAbsolute, normalize } from "node:path";

/**
 * `riff-extension.json`: what a provider extension is and asks for. Like a VS Code extension, this file declares; the module
 * named by `main` does the work, in a process of its own.
 */
export type ProviderManifest = {
  id: string;
  name: string;
  version: string;
  kind: "provider";
  main: string;
  /** Hosts the extension says it reaches. Shown before it is enabled and used to limit which output URLs Riff downloads. */
  permissions: { net: string[] };
  contributes: {
    key: { label: string; hint?: string; url?: string };
    presets: Array<Omit<PresetRow, "provider" | "default">>;
    /** Models served at an address on this computer. Set only when `main` is `builtin:local`: such a provider has no code. */
    local?: LocalConfig;
  };
};

const TIERS: readonly string[] = ["low", "medium", "high"];

function safeRelative(path: unknown, what: string): string {
  if (typeof path !== "string" || !path.trim() || isAbsolute(path) || normalize(path).startsWith("..") || path.includes("\0")) throw invalidInput(`The extension's ${what} is not valid.`, "Use a path inside the extension folder.");
  return normalize(path);
}

export function parseProviderManifest(raw: unknown): ProviderManifest {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw invalidInput("The extension manifest is not valid.", "Use a JSON object.");
  const row = raw as Record<string, unknown>;
  if (row.kind !== "provider") throw invalidInput("This extension is not a provider.", "Set kind to provider.");
  const id = typeof row.id === "string" ? row.id.trim() : "";
  if (!id) throw invalidInput("The extension needs an id.", "Use lowercase letters, numbers and dashes.");
  // The id must be usable as a provider id; probe without leaving it registered.
  const wasKnown = isProviderKind(id);
  const usable = registerProviderId(id, "probe");
  if (!wasKnown) unregisterProviderId(id);
  if (!usable) throw invalidInput("The extension id is not valid.", "Use lowercase letters and dashes, starting with a letter; s3 and a few other names are reserved.");
  const name = typeof row.name === "string" && row.name.trim() ? row.name.trim().slice(0, 40) : id;
  const version = typeof row.version === "string" && row.version.trim() ? row.version.trim().slice(0, 20) : "0.0.0";
  const main = safeRelative(row.main, "main file");
  const perms = row.permissions && typeof row.permissions === "object" ? (row.permissions as Record<string, unknown>) : {};
  const net = Array.isArray(perms.net) ? perms.net.filter((h): h is string => typeof h === "string" && /^[a-z0-9.-]+$/i.test(h)).map((h) => h.toLowerCase()).slice(0, 20) : [];
  const contributes = row.contributes && typeof row.contributes === "object" ? (row.contributes as Record<string, unknown>) : {};
  const key = contributes.key && typeof contributes.key === "object" ? (contributes.key as Record<string, unknown>) : {};
  const presets: ProviderManifest["contributes"]["presets"] = [];
  if (Array.isArray(contributes.presets)) {
    for (const p of contributes.presets) {
      const r = p as Record<string, unknown>;
      if (!r || typeof r.role !== "string" || !(MODEL_ROLES as readonly string[]).includes(r.role) || typeof r.id !== "string" || !r.id || typeof r.version !== "string" || !r.version) continue;
      presets.push({ role: r.role as PresetRow["role"], id: r.id, version: r.version, name: typeof r.name === "string" ? r.name : r.id, tier: (typeof r.tier === "string" && TIERS.includes(r.tier) ? r.tier : "medium") as QualityTier });
    }
  }
  // A local-models provider has no file to run: Riff speaks to the listed address itself, and that host is what it reaches.
  const local = main === LOCAL_MODULE ? parseLocalConfig(contributes.local) : undefined;
  if (local) {
    const host = localHost(local.address);
    if (!net.includes(host)) net.push(host);
    for (const row of localPresets(local)) if (!presets.some((p) => p.role === row.role && p.id === row.id)) presets.push(row);
  }
  return {
    id, name, version, kind: "provider", main, permissions: { net },
    contributes: { key: { label: typeof key.label === "string" && key.label.trim() ? key.label.trim().slice(0, 60) : `${name} key`, ...(typeof key.hint === "string" ? { hint: key.hint.slice(0, 160) } : {}), ...(typeof key.url === "string" ? { url: key.url.slice(0, 200) } : {}) }, presets, ...(local ? { local } : {}) },
  };
}
