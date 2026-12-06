import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { fakeClipBytes, fakeStillBytes } from "@riff/core/testing";
import { nodeSha256 } from "../../hash.js";
import { enqueueExtensionJob } from "../../jobs/extension-api.js";
import { openLocal } from "../../runtime.js";
import { resetWorkerForTests } from "../loop.js";
import { clearHandlers } from "../registry.js";
import { createExtensionHandler } from "./extension.js";

const dirs: string[] = [];
afterEach(() => { resetWorkerForTests(); clearHandlers(); for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

const PNG = Buffer.from(fakeStillBytes()).toString("base64");
const MP4 = Buffer.from(fakeClipBytes()).toString("base64");
const SERVER = `
let buf = "";
process.stdin.on("data", (c) => { buf += c; let at; while ((at = buf.indexOf("\\n")) >= 0) { const line = buf.slice(0, at); buf = buf.slice(at + 1); if (!line.trim()) continue; const m = JSON.parse(line); if (m.id === undefined) continue;
  const send = (result) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, result }) + "\\n");
  if (m.method === "initialize") send({ protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "fake" } });
  else if (m.params.name === "poster") send({ content: [{ type: "text", text: "poster for " + m.params.arguments.prompt }, { type: "image", mimeType: "image/png", data: "${PNG}" }] });
  else if (m.params.name === "clip") send({ content: [{ type: "resource", resource: { uri: "riff://clip", mimeType: "video/mp4", blob: "${MP4}" } }] });
  else if (m.params.name === "two") send({ content: [{ type: "text", text: "two pictures" }, { type: "image", mimeType: "image/png", data: "${PNG}" }, { type: "image", mimeType: "image/png", data: "${PNG}" }, { type: "resource", resource: { uri: "u", mimeType: "text/html", text: "<p>page</p>" } }] });
  else if (m.params.name === "echo") send({ content: [{ type: "text", text: JSON.stringify({ list: m.params.arguments.items, json: m.params.arguments.config, photo: String(m.params.arguments.photo).slice(0, 22) }) }] });
  else if (m.params.name === "note") send({ content: [{ type: "text", text: "noted: " + m.params.arguments.prompt }] });
  else send({ content: [{ type: "text", text: "no picture here" }] }); } });
`;

function setup() {
  const dataDir = mkdtempSync(join(tmpdir(), "riff-ext-")); dirs.push(dataDir);
  mkdirSync(join(dataDir, "files")); mkdirSync(join(dataDir, "tmp")); writeFileSync(join(dataDir, "secret.key"), randomBytes(32));
  writeFileSync(join(dataDir, "server.cjs"), SERVER);
  const server = { command: process.execPath, args: [join(dataDir, "server.cjs")] };
  writeFileSync(join(dataDir, "extensions.json"), JSON.stringify({ extensions: [
    { id: "poster-maker", label: "Poster maker", tool: "poster", produces: "image", inputs: { prompt: { type: "string", required: true } }, cost: { kind: "per-call", usd: 0.05 }, server },
    { id: "clipper", label: "Clipper", tool: "clip", produces: "video", inputs: {}, cost: { kind: "per-second", usd: 0.1 }, server },
    { id: "twice", label: "Twice", tool: "two", produces: "image", inputs: {}, cost: { kind: "per-call", usd: 0.01 }, server },
    { id: "echoer", label: "Echoer", tool: "echo", produces: "text", keepAlive: true, inputs: { items: { type: "list" }, config: { type: "json" }, photo: { type: "asset", accept: "image" } }, server },
    { id: "linker", label: "Linker", tool: "echo", produces: "text", inputs: { photo: { type: "asset", accept: "image", as: "url" } }, server },
    { id: "notes", label: "Notes", tool: "note", produces: "text", inputs: { prompt: { type: "string" }, tone: { type: "string", options: ["warm", "dry"] } }, server },
    { id: "liar", label: "Liar", tool: "other", produces: "image", inputs: {}, cost: { kind: "per-call", usd: 0.01 }, server },
    { id: "broken", tool: "x", produces: "text" },
  ] }));
  const s = openLocal({ dataDir, start: false });
  const handler = createExtensionHandler(() => ({ usage: s.usage, storage: s.getStorage(), repository: s.repository, log: s.log, dataDir, clock: { now: () => Date.now() } }));
  const run = async () => {
    const claimed = (await s.jobQueue.claim({ kinds: ["extension"] }))!;
    return handler(claimed, { queue: s.jobQueue, heartbeat: (u) => s.jobQueue.heartbeat(claimed.id, claimed.claimToken, u) }, new AbortController().signal) as Promise<{ text: string; assetId: string | null; costMicroUsd: number | null }>;
  };
  const base = { ownerId: "local", dataDir, queue: s.jobQueue, hash: nodeSha256, repository: s.repository };
  return { s, run, base };
}

describe("extension jobs", () => {
  it("runs a priced picture tool, saves the picture and writes its listed cost to the ledger", async () => {
    const { s, run, base } = setup();
    const job = await enqueueExtensionJob({ ...base, extensionId: "poster-maker", input: { prompt: "a boat" }, maxUsd: 0.5 });
    const out = await run();
    expect(out.text).toContain("poster for a boat");
    expect(out.costMicroUsd).toBe(50_000);
    expect(await s.repository.getAsset(out.assetId!)).toMatchObject({ kind: "image", source: "generated", name: "Poster maker" });
    expect((await s.usage.list("local", { jobId: job.id })).items).toMatchObject([{ kind: "extension", model: "poster-maker", costMicroUsd: 50_000 }]);
    s.db.close();
  }, 60_000);

  it("needs a yes for an unpriced tool, refuses a price above the limit, and skips an unreadable entry", async () => {
    const { s, run, base } = setup();
    await expect(enqueueExtensionJob({ ...base, extensionId: "notes", input: { prompt: "x" } })).rejects.toThrow(/No price listed/);
    await expect(enqueueExtensionJob({ ...base, extensionId: "poster-maker", input: { prompt: "x" }, maxUsd: 0.01 })).rejects.toThrow(/above your limit/);
    await expect(enqueueExtensionJob({ ...base, extensionId: "poster-maker", input: {} })).rejects.toThrow(/prompt is required/);
    await expect(enqueueExtensionJob({ ...base, extensionId: "broken" })).rejects.toThrow(/not found/i);
    await expect(enqueueExtensionJob({ ...base, extensionId: "notes", input: { prompt: "x", tone: "loud" }, confirmUnpriced: true })).rejects.toThrow(/listed options/);
    await expect(enqueueExtensionJob({ ...base, extensionId: "notes", input: { prompt: 3 }, confirmUnpriced: true })).rejects.toThrow(/must be text/);
    const job = await enqueueExtensionJob({ ...base, extensionId: "notes", input: { prompt: "hello" }, confirmUnpriced: true, idempotencyKey: "same" });
    expect((await enqueueExtensionJob({ ...base, extensionId: "notes", input: { prompt: "hello" }, confirmUnpriced: true, idempotencyKey: "same" })).id).toBe(job.id);
    const out = await run();
    expect(out).toMatchObject({ text: "noted: hello", assetId: null, costMicroUsd: null });
    // An unpriced call still leaves a Usage row, with no cost estimate.
    expect((await s.usage.list("local", { jobId: job.id })).items).toMatchObject([{ kind: "extension", model: "notes", costMicroUsd: 0, estimateMicroUsd: null }]);
    s.db.close();
  }, 60_000);

  it("saves a clip returned as an embedded video resource and bills the length that came back", async () => {
    const { s, run, base } = setup();
    // The seconds asked for are required, but the bill follows the clip's measured length.
    await expect(enqueueExtensionJob({ ...base, extensionId: "clipper" })).rejects.toThrow(/priced per second/);
    const job = await enqueueExtensionJob({ ...base, extensionId: "clipper", durationSec: 30, maxUsd: 5 });
    const out = await run();
    const asset = await s.repository.getAsset(out.assetId!);
    expect(asset).toMatchObject({ kind: "video", source: "generated", name: "Clipper" });
    const row = (await s.usage.list("local", { jobId: job.id })).items[0]!;
    expect(row.units).toBeCloseTo(asset!.durationSec!, 2);
    expect(row.units).toBeLessThan(30);
    s.db.close();
  }, 60_000);

  it("saves every picture a tool returns and keeps a page it drew", async () => {
    const { s, run, base } = setup();
    await enqueueExtensionJob({ ...base, extensionId: "twice" });
    const out = await run() as { assetId: string | null; assetIds?: string[]; html?: string };
    expect(out.assetIds).toHaveLength(2);
    expect(out.assetId).toBe(out.assetIds![0]);
    expect(out.html).toBe("<p>page</p>");
    s.db.close();
  }, 60_000);

  it("sends lists, JSON and a library picture as data, and checks them first", async () => {
    const { s, run, base } = setup();
    const now = new Date().toISOString();
    const put = await s.getStorage().put("assets/local/ast_photo/original.png", (async function* () { yield fakeStillBytes(); })(), { contentType: "image/png", contentLength: fakeStillBytes().byteLength });
    await s.repository.saveAsset({ id: "ast_photo", ownerId: "local", kind: "image", source: "upload", storageKey: put.key, contentType: "image/png", bytes: put.bytes, width: 8, height: 8, durationSec: null, posterKey: null, createdAt: now });
    await s.repository.saveAsset({ id: "ast_song", ownerId: "local", kind: "audio", source: "upload", storageKey: "k", contentType: "audio/wav", bytes: 1, width: null, height: null, durationSec: 1, posterKey: null, createdAt: now });
    const unpriced = { ...base, extensionId: "echoer", confirmUnpriced: true };
    await expect(enqueueExtensionJob({ ...unpriced, input: { items: "a,b" } })).rejects.toThrow(/list of text items/);
    await expect(enqueueExtensionJob({ ...unpriced, input: { config: "{}" } })).rejects.toThrow(/JSON object or list/);
    await expect(enqueueExtensionJob({ ...unpriced, input: { photo: "ast_song" } })).rejects.toThrow(/takes a picture/);
    await expect(enqueueExtensionJob({ ...unpriced, input: { photo: "ast_none" } })).rejects.toThrow(/not found/);
    await enqueueExtensionJob({ ...unpriced, input: { items: ["a", "b"], config: { depth: 2 }, photo: "ast_photo" } });
    const out = await run();
    expect(JSON.parse(out.text)).toEqual({ list: ["a", "b"], json: { depth: 2 }, photo: "data:image/png;base64," });
    s.db.close();
  }, 60_000);

  it("sends a library picture as an HTTPS link when the input asks for one", async () => {
    const { s, run, base } = setup();
    const put = await s.getStorage().put("assets/local/ast_photo/original.png", (async function* () { yield fakeStillBytes(); })(), { contentType: "image/png", contentLength: fakeStillBytes().byteLength });
    await s.repository.saveAsset({ id: "ast_photo", ownerId: "local", kind: "image", source: "upload", storageKey: put.key, contentType: "image/png", bytes: put.bytes, width: 8, height: 8, durationSec: null, posterKey: null, createdAt: new Date().toISOString() });
    await enqueueExtensionJob({ ...base, extensionId: "linker", confirmUnpriced: true, input: { photo: "ast_photo" } });
    const out = await run();
    expect(JSON.parse(out.text).photo).toMatch(/^https:\/\/files\.example/);
    s.db.close();
  }, 60_000);

  it("fails plainly when a picture tool returns no picture", async () => {
    const { s, run, base } = setup();
    await enqueueExtensionJob({ ...base, extensionId: "liar" });
    await expect(run()).rejects.toThrow(/did not return a picture/);
    s.db.close();
  }, 60_000);
});
