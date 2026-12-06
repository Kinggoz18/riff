import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { invalidInput, LOCAL_MODULE, localHost, parseLocalConfig, type LocalConfig } from "@riff/core";
import { bundledExtensionIds } from "./bundled-install.js";
import { parseProviderManifest, type ProviderManifest } from "./manifest.js";
import { EXTENSIONS_DIR, MANIFEST_FILE } from "./provider-extensions.js";

/** A folder name from what the person called their models: lowercase letters, numbers and dashes, starting with a letter. */
export function localProviderId(name: string): string {
  const slug = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").replace(/^[^a-z]+/, "").slice(0, 30).replace(/-+$/, "");
  return slug.length >= 2 ? slug : "my-models";
}

/**
 * Write a local-models provider extension from what the person typed: a name, the address of their model server and the
 * models to use. This is the whole install: `<dataDir>/extensions/<id>/riff-extension.json`, with no code beside it. Saving
 * again with the same id replaces the list. A folder that holds another kind of extension is never overwritten.
 */
export function saveLocalModels(dataDir: string, input: { id?: unknown; name?: unknown; address?: unknown; models?: unknown }): { id: string; manifest: ProviderManifest; created: boolean } {
  const name = typeof input.name === "string" && input.name.trim() ? input.name.trim().slice(0, 40) : "Local models";
  const local: LocalConfig = parseLocalConfig({ address: input.address, models: input.models });
  const id = typeof input.id === "string" && input.id.trim() ? input.id.trim() : localProviderId(name);
  if (bundledExtensionIds().includes(id)) throw invalidInput("That name is taken by an extension that ships with Riff.", "Choose another name.");
  const dir = join(dataDir, EXTENSIONS_DIR, id);
  const file = join(dir, MANIFEST_FILE);
  let created = true;
  if (existsSync(file)) {
    let existing: { main?: unknown } | null = null;
    try { existing = JSON.parse(readFileSync(file, "utf8")) as { main?: unknown }; } catch { /* unreadable: treated as another extension */ }
    if (existing?.main !== LOCAL_MODULE) throw invalidInput("Another extension already uses that name.", "Choose another name.");
    created = false;
  }
  const raw = {
    id,
    name,
    version: "1.0.0",
    kind: "provider",
    main: LOCAL_MODULE,
    permissions: { net: [localHost(local.address)] },
    contributes: { key: { label: `${name} key`, hint: "Only if your model server asks for one." }, local },
  };
  // Read back through the same reader the app uses, so what is written is known to load.
  const manifest = parseProviderManifest(raw);
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, `${JSON.stringify(raw, null, 2)}\n`);
  return { id, manifest, created };
}
