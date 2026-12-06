import { spawn, type ChildProcessByStdio } from "node:child_process";
import { realpathSync } from "node:fs";
import { join } from "node:path";
import type { Readable, Writable } from "node:stream";
import { capabilitiesFromSchema, invalidInput, RiffError, type CatalogModel, type Prediction, type ProviderClient, type ProviderKind } from "@riff/core";
import type { ProviderManifest } from "./manifest.js";
import type { ExtensionStore } from "./store.js";

type Pending = { resolve: (value: unknown) => void; reject: (error: Error) => void };

const CALL_TIMEOUT_MS = 60_000;

/**
 * The flags that confine an extension's process: it may read its own folder and nothing else, and it may not start other
 * programs. Its network stays open, because a provider has to reach its service; a Node that gates the network behind a flag
 * of its own is given that flag. Empty on a Node with no permission model.
 */
export function confineFlags(dir: string, supported: { has(flag: string): boolean } = process.allowedNodeEnvironmentFlags): string[] {
  if (!supported.has("--permission")) return [];
  return ["--permission", `--allow-fs-read=${dir}`, ...(supported.has("--allow-net") ? ["--allow-net"] : [])];
}

/**
 * One provider extension's process. It speaks newline-delimited JSON-RPC on stdin and stdout, and starts on the first call.
 * Files: the process may read its own folder and nothing else, and it may not start other processes. What it needs to keep
 * it asks Riff to store (storage.get, set, delete, list), in Riff's database and only under its own id. The network is not
 * restricted by Node, so `permissions.net` is a declaration the person sees, not a wall.
 */
export class ProviderProcess {
  private child: ChildProcessByStdio<Writable, Readable, null> | null = null;
  private starting: Promise<void> | null = null;
  private nextId = 1;
  private buffer = "";
  private pending = new Map<number, Pending>();

  constructor(
    readonly manifest: ProviderManifest,
    dir: string,
    /** The saved key, handed over once when the process starts. */
    private readonly key: string,
    private readonly store: ExtensionStore | null = null,
  ) {
    // The permission model compares real paths, so a folder reached through a symlink (macOS temp folders) is resolved first.
    this.dir = realpathSync(dir);
  }

  private readonly dir: string;

  private fail(error: Error): void {
    for (const entry of this.pending.values()) entry.reject(error);
    this.pending.clear();
    this.child = null;
    this.starting = null;
  }

  private start(): Promise<void> {
    this.starting ??= (async () => {
      const flags = confineFlags(this.dir);
      const child = spawn(process.execPath, [...flags, join(this.dir, this.manifest.main)], { stdio: ["pipe", "pipe", "ignore"], cwd: this.dir, env: { PATH: process.env.PATH ?? "" } as unknown as NodeJS.ProcessEnv });
      this.child = child;
      child.on("error", () => this.fail(invalidInput("The provider extension could not be started.", "Check its main file.")));
      child.on("close", () => this.fail(invalidInput("The provider extension stopped.", "Try again.")));
      child.stdin.on("error", () => undefined);
      child.stdout.on("data", (chunk: Buffer) => this.read(chunk.toString()));
      await this.rawCall("initialize", { key: this.key, manifest: { id: this.manifest.id, version: this.manifest.version } });
    })();
    return this.starting;
  }

  private read(text: string): void {
    this.buffer += text;
    for (let at = this.buffer.indexOf("\n"); at >= 0; at = this.buffer.indexOf("\n")) {
      const line = this.buffer.slice(0, at).trim();
      this.buffer = this.buffer.slice(at + 1);
      if (!line) continue;
      let msg: { id?: number; method?: string; params?: Record<string, unknown>; result?: unknown; error?: { message?: string; code?: string; hint?: string } };
      try { msg = JSON.parse(line); } catch { continue; }
      if (typeof msg.method === "string") { this.serve(msg as { id?: number; method: string; params?: Record<string, unknown> }); continue; }
      const entry = typeof msg.id === "number" ? this.pending.get(msg.id) : undefined;
      if (!entry || typeof msg.id !== "number") continue;
      this.pending.delete(msg.id);
      if (msg.error) entry.reject(new RiffError(msg.error.code === "provider_auth" ? "provider_auth" : msg.error.code === "invalid_input" ? "invalid_input" : "provider_unavailable", msg.error.message ?? "The provider extension reported an error.", msg.error.hint ?? "Try again."));
      else entry.resolve(msg.result);
    }
  }

  /** A request from the extension: storage, scoped to its own id. Anything else is refused. */
  private serve(msg: { id?: number; method: string; params?: Record<string, unknown> }): void {
    void this.serveAsync(msg);
  }

  private async serveAsync(msg: { id?: number; method: string; params?: Record<string, unknown> }): Promise<void> {
    const reply = (body: { result?: unknown; error?: { message: string; hint?: string } }) => { if (msg.id !== undefined && this.child) this.child.stdin.write(`${JSON.stringify({ id: msg.id, ...body })}\n`); };
    const id = this.manifest.id;
    const p = msg.params ?? {};
    try {
      if (!this.store) throw invalidInput("Storage is not available here.", "");
      if (msg.method === "storage.get") reply({ result: await this.store.get(id, p.collection, p.key) });
      else if (msg.method === "storage.set") reply({ result: await this.store.set(id, p.collection, p.key, p.value) });
      else if (msg.method === "storage.delete") reply({ result: await this.store.delete(id, p.collection, p.key) });
      else if (msg.method === "storage.list") reply({ result: await this.store.list(id, p.collection, { prefix: p.prefix, after: p.after, limit: p.limit }) });
      else reply({ error: { message: `Unknown request ${msg.method}.` } });
    } catch (e) {
      reply({ error: { message: e instanceof Error ? e.message : "The request failed.", hint: (e as { hint?: string }).hint } });
    }
  }

  private rawCall(method: string, params: unknown, signal?: AbortSignal): Promise<unknown> {
    const child = this.child;
    if (!child) return Promise.reject(invalidInput("The provider extension is not running.", "Try again."));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new RiffError("provider_unavailable", "The provider extension did not answer in time.", "Try again.")); }, CALL_TIMEOUT_MS);
      const onAbort = () => { clearTimeout(timer); this.pending.delete(id); reject(invalidInput("The call was cancelled.", "")); };
      signal?.addEventListener("abort", onAbort, { once: true });
      this.pending.set(id, { resolve: (v) => { clearTimeout(timer); signal?.removeEventListener("abort", onAbort); resolve(v); }, reject: (e) => { clearTimeout(timer); signal?.removeEventListener("abort", onAbort); reject(e); } });
      child.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
    });
  }

  async call(method: string, params: unknown, signal?: AbortSignal): Promise<unknown> {
    await this.start();
    return this.rawCall(method, params, signal);
  }

  stop(): void {
    this.child?.kill("SIGTERM");
    this.fail(invalidInput("The provider extension was stopped.", ""));
  }
}

/** True when `url` is on a host the extension declared (or one of its subdomains). */
export function hostAllowed(url: string, hosts: readonly string[]): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return hosts.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
  } catch {
    return false;
  }
}

/** A model as an extension reports it, completed with what Riff works out itself: what its schema allows. */
function completeModel(kind: ProviderKind, raw: Partial<CatalogModel> & { id: string }): CatalogModel {
  const schema = raw.schema ?? null;
  return { id: raw.id, name: raw.name ?? raw.id, description: raw.description ?? "", versionId: raw.versionId ?? null, schema, caps: capabilitiesFromSchema(schema, raw.id), rates: raw.rates ?? {}, provider: kind };
}

/** The `ProviderClient` contract over a provider extension's process. Downloads go through Riff, to declared hosts only. */
export function proxyProviderClient(kind: ProviderKind, process_: ProviderProcess, fetchFn: typeof fetch = fetch): ProviderClient {
  const call = <T>(method: string, params: unknown, signal?: AbortSignal) => process_.call(method, params, signal) as Promise<T>;
  return {
    kind,
    countModels: (signal) => call<number>("countModels", {}, signal),
    listModels: async (signal) => (await call<Array<Partial<CatalogModel> & { id: string }>>("listModels", {}, signal)).map((row) => completeModel(kind, row)),
    searchModels: async (query, signal) => (await call<Array<Partial<CatalogModel> & { id: string }>>("searchModels", { query }, signal)).map((row) => completeModel(kind, row)),
    getModel: async (id, signal) => completeModel(kind, await call<Partial<CatalogModel> & { id: string }>("getModel", { id }, signal)),
    listPrices: (ids, signal) => call<Record<string, Record<string, string>>>("listPrices", { ids }, signal),
    getVersion: (id, version, signal) => call("getVersion", { id, version }, signal),
    submit: (body, signal) => call<Prediction>("submit", body, signal),
    getPrediction: (predictionId, signal, urls) => call<Prediction>("getPrediction", { predictionId, urls: urls ?? null }, signal),
    cancelPrediction: async (predictionId, signal, urls) => { await call("cancelPrediction", { predictionId, urls: urls ?? null }, signal); },
    streamUrl: async (url, signal) => {
      if (!hostAllowed(url, process_.manifest.permissions.net)) throw new RiffError("provider_rejected", "That result is not on a host the extension declared.", "Add the host to the extension's permissions.");
      const res = await fetchFn(url, { signal });
      if (!res.ok || !res.body) throw new RiffError("provider_unavailable", "The result could not be downloaded.", "Try again.");
      const reader = res.body.getReader();
      return {
        contentType: res.headers.get("content-type") ?? "application/octet-stream",
        body: (async function* () { for (;;) { const { done, value } = await reader.read(); if (done) return; yield value; } })(),
      };
    },
  };
}
