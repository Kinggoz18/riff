import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BUILT_IN_THEMES, BUNDLED_PROVIDERS } from "@riff/core";
import { EXTENSIONS_DIR, MANIFEST_FILE } from "./provider-extensions.js";

/** The extensions that ship with Riff, as the manifests written into the extensions folder: two providers and two themes. */
function bundledManifests(): Array<{ id: string; manifest: Record<string, unknown> }> {
  const providers = BUNDLED_PROVIDERS.map((p) => ({
    id: p.id,
    manifest: { id: p.id, name: p.name, version: p.version, kind: "provider", main: p.main, permissions: { net: p.net }, contributes: { key: p.key } },
  }));
  const themes = BUILT_IN_THEMES.map((t) => ({
    id: t.id,
    manifest: { id: t.id, name: t.label, version: "1.0.0", kind: "theme", contributes: { themes: [{ id: t.id, label: t.label, scheme: t.scheme, tokens: t.tokens }] } },
  }));
  return [...providers, ...themes];
}

export function bundledExtensionIds(): string[] {
  return bundledManifests().map((row) => row.id);
}

/**
 * Put each bundled extension in `<dataDir>/extensions/<id>/` when it is missing. Nothing is
 * overwritten: a folder that is there (edited or not) is left as it is. Returns the ids written.
 */
export function installBundledExtensions(dataDir: string): string[] {
  const written: string[] = [];
  for (const { id, manifest } of bundledManifests()) {
    const dir = join(dataDir, EXTENSIONS_DIR, id);
    if (existsSync(join(dir, MANIFEST_FILE))) continue;
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, MANIFEST_FILE), `${JSON.stringify(manifest, null, 2)}\n`);
    written.push(id);
  }
  return written;
}

/** Remove one extension's folder. */
export function removeExtensionFolder(dataDir: string, id: string): boolean {
  if (bundledExtensionIds().includes(id)) return false;
  if (!/^[a-z][a-z0-9-]{1,40}$/.test(id)) return false;
  const dir = join(dataDir, EXTENSIONS_DIR, id);
  if (!existsSync(dir)) return false;
  rmSync(dir, { recursive: true, force: true });
  return true;
}
