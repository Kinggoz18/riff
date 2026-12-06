import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { mkdirSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { openLocal } from "../runtime.js";
import { afterEach, describe, expect, it } from "vitest";
import { isProviderKind, providerDescriptor, providerLabel, providerPresets, PROVIDER_KINDS, registerBundledProvider } from "@riff/core";
import { installBundledExtensions, removeExtensionFolder } from "./bundled-install.js";
import { parseProviderManifest } from "./manifest.js";
import { ExtensionStore, EXTENSION_LIMITS } from "./store.js";
import { discoverProviderExtensions, syncProviderExtensions } from "./provider-extensions.js";
import { hostAllowed, ProviderProcess } from "./provider-host.js";

const here = dirname(fileURLToPath(import.meta.url));
const dirs: string[] = [];
afterEach(() => { syncProviderExtensions({ dataDir: dirs[0] ?? tmpdir(), enabled: [] }); registerBundledProvider("replicate"); registerBundledProvider("fal"); for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

function installWithStore(): { dataDir: string; store: ExtensionStore } {
  const dataDir = install();
  mkdirSync(join(dataDir, "files")); mkdirSync(join(dataDir, "tmp")); writeFileSync(join(dataDir, "secret.key"), randomBytes(32));
  const local = openLocal({ dataDir, start: false });
  return { dataDir, store: local.extensionStore };
}

function install(): string {
  const dataDir = mkdtempSync(join(tmpdir(), "riff-provider-ext-")); dirs.push(dataDir);
  cpSync(join(here, "fixtures/toy"), join(dataDir, "extensions/toy"), { recursive: true });
  installBundledExtensions(dataDir);
  return dataDir;
}
const ctx = (key: string) => ({ key, fetch, timeoutMs: 1000, cache: new Map(), cacheMs: 1, stamp: `s:${key}` });

describe("provider extensions", () => {
  it("finds an installed provider and registers it only while it is enabled", () => {
    const dataDir = install();
    expect(discoverProviderExtensions(dataDir).items.map((row) => row.manifest.id).sort()).toEqual(["fal", "replicate", "toy"]);
    expect(isProviderKind("toy")).toBe(false);
    expect(syncProviderExtensions({ dataDir, enabled: ["toy", "replicate", "fal"] }).active.sort()).toEqual(["fal", "replicate", "toy"]);
    expect(isProviderKind("toy")).toBe(true);
    expect(providerLabel("toy")).toBe("Toy provider");
    expect(PROVIDER_KINDS).toEqual(expect.arrayContaining(["replicate", "fal", "toy"]));
    expect(providerPresets().filter((p) => p.provider === "toy").map((p) => p.tier)).toEqual(["low", "medium"]);
    expect(providerDescriptor("toy")?.builtIn).toBe(false);
    syncProviderExtensions({ dataDir, enabled: ["replicate", "fal"] });
    expect(isProviderKind("toy")).toBe(false);
    expect(providerPresets().some((p) => p.provider === "toy")).toBe(false);
  });

  it("runs the whole provider contract through a process of its own, keeping what it needs in Riff's storage", async () => {
    const { dataDir, store } = installWithStore();
    syncProviderExtensions({ dataDir, enabled: ["toy"], store });
    const client = providerDescriptor("toy")!.create(ctx("toy-secret-key"));
    const models = await client.listModels();
    expect(models[0]).toMatchObject({ id: "toy/painter", provider: "toy", rates: { usd_per_image: "0.02" } });
    expect(models[0]!.caps).toBeTruthy();
    expect(await client.getVersion("toy/painter", "v1")).toMatchObject({ id: "v1" });
    expect(await client.listPrices?.(["toy/painter", "other"])).toEqual({ "toy/painter": { usd_per_image: "0.02" } });
    const made = await client.submit({ version: "v1", model: "toy/painter", input: { prompt: "a boat" } });
    expect(made).toMatchObject({ status: "succeeded", costUsd: 0.02 });
    expect((await client.getPrediction(made.id)).output).toBe(made.output);
    // Downloads go through Riff and only to a declared host.
    await expect(client.streamUrl("https://elsewhere.example/x.png")).rejects.toThrow(/declared/);
    // The call it handled is in Riff's table, under its own id, and nowhere else.
    expect((await store.list("toy", "predictions")).items.map((row) => (row.value as { prompt: string }).prompt)).toEqual(["a boat"]);
    expect((await store.list("replicate", "predictions")).items).toEqual([]);
  }, 30_000);

  it("hands the key over once, keeps the process out of files and other programs, and mediates every storage call", async () => {
    const { dataDir, store } = installWithStore();
    const found = discoverProviderExtensions(dataDir).items.find((row) => row.manifest.id === "toy")!;
    const proc = new ProviderProcess(found.manifest, found.dir, "twelve-chars", store);
    try {
      await proc.call("submit", { version: "v1", model: "toy/painter", input: { prompt: "one" } });
      const probe = (await proc.call("probe", {})) as Record<string, unknown>;
      expect(probe).toMatchObject({ keyLength: 12, readsElsewhere: false, writes: false, spawns: false, listed: 1, badCollection: "refused", big: "refused", sql: "refused" });
    } finally {
      proc.stop();
    }
  }, 30_000);

  it("keeps each extension's rows apart, applies limits, and purges", async () => {
    const { store } = installWithStore();
    await store.set("a", "notes", "k", { n: 1 });
    await store.set("b", "notes", "k", { n: 2 });
    expect(await store.get("a", "notes", "k")).toEqual({ n: 1 });
    expect(await store.get("b", "notes", "k")).toEqual({ n: 2 });
    expect(await store.get("a", "notes", "missing")).toBeNull();
    for (const k of ["x1", "x2", "y1"]) await store.set("a", "list", k, k);
    expect((await store.list("a", "list", { prefix: "x" })).items.map((r) => r.key)).toEqual(["x1", "x2"]);
    const page = await store.list("a", "list", { limit: 2 });
    expect(page.next).toBe("x2");
    expect((await store.list("a", "list", { limit: 2, after: page.next! })).items.map((r) => r.key)).toEqual(["y1"]);
    await expect(store.set("a", "Bad Name", "k", 1)).rejects.toThrow(/collection name/);
    await expect(store.set("a", "notes", "", 1)).rejects.toThrow(/storage key/);
    await expect(store.set("a", "notes", "big", "x".repeat(EXTENSION_LIMITS.valueBytes))).rejects.toThrow(/too large/);
    for (let i = 0; i < 87; i++) await store.set("a", "fill", `k${i}`, "y".repeat(60_000));
    await expect(store.set("a", "fill", "more", "y".repeat(60_000))).rejects.toThrow(/used the storage/);
    expect(await store.set("b", "notes", "k2", 1)).toEqual({ ok: true });
    expect(await store.delete("a", "notes", "k")).toEqual({ deleted: true });
    expect(await store.purge("a")).toBeGreaterThan(0);
    expect(await store.usage("a")).toEqual({ rows: 0, bytes: 0 });
    expect((await store.usage("b")).rows).toBe(2);
  });

  it("refuses a manifest that reaches outside its folder", () => {
    expect(() => parseProviderManifest({ id: "bad", kind: "provider", main: "../x.js" })).toThrow(/main file/);
    expect(() => parseProviderManifest({ id: "s3", kind: "provider", main: "m.js" })).toThrow(/id is not valid/);
    expect(isProviderKind("fine")).toBe(false);
  });

  it("installs Replicate, Fal and the two themes as extension folders, once, and protects them from removal", () => {
    const dataDir = mkdtempSync(join(tmpdir(), "riff-bundled-")); dirs.push(dataDir);
    expect(installBundledExtensions(dataDir).sort()).toEqual(["fal", "replicate", "riff-dark", "riff-light"]);
    expect(installBundledExtensions(dataDir)).toEqual([]);
    expect(discoverProviderExtensions(dataDir).items.map((row) => [row.manifest.id, row.bundled]).sort()).toEqual([["fal", true], ["replicate", true]]);
    expect(syncProviderExtensions({ dataDir, enabled: null }).active.sort()).toEqual(["fal", "replicate"]);
    // A provider someone installs stays off until they turn it on.
    cpSync(join(here, "fixtures/toy"), join(dataDir, "extensions/toy"), { recursive: true });
    expect(syncProviderExtensions({ dataDir, enabled: null }).active.sort()).toEqual(["fal", "replicate"]);
    expect(isProviderKind("toy")).toBe(false);
    expect(isProviderKind("replicate")).toBe(true);
    for (const id of ["replicate", "fal", "riff-dark", "riff-light"]) expect(removeExtensionFolder(dataDir, id)).toBe(false);
    expect(discoverProviderExtensions(dataDir).items).toHaveLength(3);
    expect(removeExtensionFolder(dataDir, "toy")).toBe(true);
    expect(removeExtensionFolder(dataDir, "../replicate")).toBe(false);
    // A default removed by an older version comes back on the next install.
    rmSync(join(dataDir, "extensions/replicate"), { recursive: true });
    expect(installBundledExtensions(dataDir)).toEqual(["replicate"]);
    syncProviderExtensions({ dataDir, enabled: null });
    expect(isProviderKind("replicate")).toBe(true);
  });

  it("allows a host and its subdomains only", () => {
    expect(hostAllowed("https://files.toy.test/a.png", ["toy.test"])).toBe(true);
    expect(hostAllowed("https://evil-toy.test/a.png", ["toy.test"])).toBe(false);
    expect(hostAllowed("not a url", ["toy.test"])).toBe(false);
  });
});
