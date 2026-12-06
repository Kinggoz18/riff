import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { BUNDLED_PROVIDERS, createLocalAdapter, isBundledModule, registerBundledProvider, registerProvider, unregisterProvider, type ProviderKind } from "@riff/core";
import { parseProviderManifest, type ProviderManifest } from "./manifest.js";
import { ProviderProcess, proxyProviderClient } from "./provider-host.js";
import type { ExtensionStore } from "./store.js";

export const EXTENSIONS_DIR = "extensions";
export const MANIFEST_FILE = "riff-extension.json";

export type FoundProviderExtension = { manifest: ProviderManifest; dir: string; /** Its module ships with the app. */ bundled: boolean };

/** Provider extensions installed under `<dataDir>/extensions/<id>/`. A folder that cannot be read is skipped with a warning. */
export function discoverProviderExtensions(dataDir: string): { items: FoundProviderExtension[]; warnings: string[] } {
  const root = join(dataDir, EXTENSIONS_DIR);
  const items: FoundProviderExtension[] = [];
  const warnings: string[] = [];
  if (!existsSync(root)) return { items, warnings };
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dir = join(root, entry.name);
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(join(dir, MANIFEST_FILE), "utf8"));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") warnings.push(`${entry.name}: ${MANIFEST_FILE} is not valid JSON.`);
      continue;
    }
    if ((raw as { kind?: unknown } | null)?.kind !== "provider") continue;
    try {
      const manifest = parseProviderManifest(raw);
      if (manifest.id !== entry.name) throw new Error(`the folder name must match the id (${manifest.id})`);
      const bundled = isBundledModule(manifest.main);
      if (!bundled && !manifest.contributes.local && !existsSync(join(dir, manifest.main))) throw new Error("the main file is missing");
      items.push({ manifest, dir, bundled });
    } catch (e) {
      warnings.push(`${entry.name}: ${e instanceof Error ? e.message : "not readable"}`);
    }
  }
  return { items, warnings };
}

// Shared across the server's route bundles, like the provider list itself.
const STATE = Symbol.for("riff.providerExtensions");
const sharedState = globalThis as typeof globalThis & { [STATE]?: { registered: Set<ProviderKind>; processes: Map<string, ProviderProcess> } };
const { registered, processes } = (sharedState[STATE] ??= { registered: new Set<ProviderKind>(), processes: new Map<string, ProviderProcess>() });

/** With live calls off (tests, the dev server), a local provider still lists its models; a call says why it did not run. */
const offFetch: typeof fetch = async () => new Response(JSON.stringify({ error: { message: "Local models are not called while live calls are off." } }), { status: 503, headers: { "content-type": "application/json" } });

function stopProcesses(id: string): void {
  for (const [key, proc] of processes) if (key.startsWith(`${id}:`)) { proc.stop(); processes.delete(key); }
}

/**
 * Make the installed, enabled provider extensions the app's providers, and take every other one out, Replicate and Fal
 * included: a bundled one that was removed or turned off is unregistered, and comes back when it is restored. An extension
 * whose module is bundled runs in the app; any other runs in a process of its own, started on its first call and replaced
 * when its saved key changes. `enabled` null means only the bundled ones are on.
 */
export function syncProviderExtensions(opts: { dataDir: string; enabled: readonly string[] | null; fetch?: typeof fetch; store?: ExtensionStore }): { active: string[]; warnings: string[] } {
  const { items, warnings } = discoverProviderExtensions(opts.dataDir);
  // Nothing a person installs runs until they turn it on; the providers that ship with Riff start on.
  const bundled = new Set(BUNDLED_PROVIDERS.map((p) => p.id));
  const want = (id: string) => (opts.enabled === null ? bundled.has(id) : opts.enabled.includes(id));
  const installed = new Map(items.map((row) => [row.manifest.id, row]));
  for (const id of [...registered, ...BUNDLED_PROVIDERS.map((p) => p.id)]) {
    const found = installed.get(id);
    if (found && want(id)) continue;
    unregisterProvider(id);
    registered.delete(id);
    stopProcesses(id);
  }
  const active: string[] = [];
  for (const found of items) {
    const { manifest } = found;
    if (!want(manifest.id)) continue;
    if (found.bundled) {
      if (!registerBundledProvider(manifest.id, manifest.name, manifest.contributes.key)) warnings.push(`${manifest.id}: its bundled module is not part of this app`);
      else active.push(manifest.id);
      continue;
    }
    if (manifest.contributes.local) {
      // Local models have no process: Riff calls the listed address itself. Registered again on every sync, so an edited list is used at once.
      const local = manifest.contributes.local;
      try {
        registerProvider({
          id: manifest.id, label: manifest.name, builtIn: false, key: manifest.contributes.key, presets: manifest.contributes.presets,
          create: (ctx) => createLocalAdapter({ key: ctx.key, fetch: opts.fetch ?? ctx.fetch }, manifest.id, local),
          fake: () => createLocalAdapter({ key: "", fetch: offFetch }, manifest.id, local),
        });
        registered.add(manifest.id);
        active.push(manifest.id);
      } catch (e) {
        warnings.push(`${manifest.id}: ${e instanceof Error ? e.message : "could not be enabled"}`);
      }
      continue;
    }
    if (registered.has(manifest.id)) { active.push(manifest.id); continue; }
    try {
      registerProvider({
        id: manifest.id,
        label: manifest.name,
        builtIn: false,
        key: manifest.contributes.key,
        presets: manifest.contributes.presets,
        create: (ctx) => {
          const slot = `${manifest.id}:${ctx.stamp}`;
          let proc = processes.get(slot);
          if (!proc) {
            stopProcesses(manifest.id);
            proc = new ProviderProcess(manifest, found.dir, ctx.key, opts.store ?? null);
            processes.set(slot, proc);
          }
          return proxyProviderClient(manifest.id, proc, opts.fetch ?? ctx.fetch);
        },
      });
      registered.add(manifest.id);
      active.push(manifest.id);
    } catch (e) {
      warnings.push(`${manifest.id}: ${e instanceof Error ? e.message : "could not be enabled"}`);
    }
  }
  return { active, warnings };
}
