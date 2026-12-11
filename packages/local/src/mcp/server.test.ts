import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { ManualClock, ONLINE, picksForTier } from "@riff/core";
import { MemoryMcpAccess, MemoryUsageMeter } from "@riff/core/testing";
import { nodeSha256 } from "../hash.js";
import { writeRatesCache } from "../usage/rates-cache.js";
import { openLocal } from "../runtime.js";
import { createMcpHandler, serveStdio, toolNames, type RpcRequest } from "./server.js";

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
function setup() {
  const dataDir = mkdtempSync(join(tmpdir(), "riff-mcp-")); dirs.push(dataDir);
  mkdirSync(join(dataDir, "files")); mkdirSync(join(dataDir, "tmp")); writeFileSync(join(dataDir, "secret.key"), randomBytes(32));
  const s = openLocal({ dataDir, start: false });
  s.settings.set("modelRoles", picksForTier("medium"));
  s.secrets.set("fal", Buffer.from("fake-token")); s.secrets.set("replicate", Buffer.from("fake-token"));
  return { s, dataDir, handle: createMcpHandler({ ownerId: "local", dataDir, repository: s.repository, queue: s.jobQueue, settings: s.settings, spend: { secrets: s.secrets, gates: s.gates, ledger: s.ledger, storage: s.getStorage(), log: s.log, hash: nodeSha256 } }) };
}
const call = (id: number, name: string, args: Record<string, unknown> = {}): RpcRequest => ({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } });
const text = (res: Awaited<ReturnType<ReturnType<typeof setup>["handle"]>>) => JSON.parse(((res!.result as { content: Array<{ text: string }> }).content[0]!.text));

describe("MCP server", () => {
  it("answers initialize and lists the read-only tools without any that spend", async () => {
    const { handle, s } = setup();
    const init = await handle({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
    expect(init!.result).toMatchObject({ capabilities: { tools: {} }, serverInfo: { name: "riff" } });
    expect(await handle({ jsonrpc: "2.0", method: "notifications/initialized" })).toBeNull();
    const list = await handle({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    expect((list!.result as { tools: Array<{ name: string }> }).tools.map((t) => t.name)).toEqual(["list_assets", "get_asset", "estimate", "job_status"]);
    expect(toolNames()).not.toContain("create_job");
    expect((await handle({ jsonrpc: "2.0", id: 3, method: "nope" }))!.error?.code).toBe(-32601);
    s.db.close();
  });

  it("lists and reads assets, quotes a price and reports a job, only for the owner", async () => {
    const { handle, s } = setup();
    const now = new Date().toISOString();
    await s.repository.saveAsset({ id: "ast_a", ownerId: "local", kind: "audio", source: "upload", storageKey: "k", contentType: "audio/wav", bytes: 10, width: null, height: null, durationSec: 2, posterKey: null, name: "Bed", createdAt: now });
    await s.repository.saveAsset({ id: "ast_b", ownerId: "someone", kind: "image", source: "upload", storageKey: "k2", contentType: "image/png", bytes: 10, width: 1, height: 1, durationSec: null, posterKey: null, createdAt: now });
    expect(text(await handle(call(1, "list_assets"))).items.map((i: { id: string }) => i.id)).toEqual(["ast_a"]);
    expect(text(await handle(call(2, "list_assets", { kind: "video" }))).items).toEqual([]);
    expect(text(await handle(call(3, "get_asset", { id: "ast_a" })))).toMatchObject({ kind: "audio", name: "Bed", durationSec: 2 });
    expect((await handle(call(4, "get_asset", { id: "ast_b" })))!.result).toMatchObject({ isError: true });
    const quote = text(await handle(call(5, "estimate", { kind: "video", durationSec: 4 })));
    expect(quote).toHaveProperty("lines");
    const job = await s.jobQueue.enqueue({ ownerId: "local", kind: "video", payload: { n: 1 } });
    expect(text(await handle(call(6, "job_status", { id: job.id })))).toMatchObject({ id: job.id, kind: "video", status: "queued" });
    expect((await handle(call(7, "job_status", { id: "nope" })))!.result).toMatchObject({ isError: true });
    expect((await handle(call(8, "estimate", { kind: "weird" })))!.error?.code).toBe(-32602);
    expect((await handle(call(9, "no_such_tool")))!.error?.message).toMatch(/Unknown tool/);
    s.db.close();
  });

  it("speaks newline-delimited JSON-RPC over a stream", async () => {
    const { handle, s } = setup();
    const out: string[] = [];
    const lines = [JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }) + "\n", "not json\n", JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n", JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" })];
    await serveStdio(handle, (async function* () { for (const l of lines) yield l; })(), (line) => out.push(line));
    const parsed = out.map((l) => JSON.parse(l));
    expect(parsed.find((m) => m.id === 1)).toMatchObject({ result: {} });
    expect(parsed.find((m) => m.error?.code === -32700)).toBeTruthy();
    expect(parsed.find((m) => m.id === 2).result.tools).toHaveLength(4);
    expect(parsed).toHaveLength(3);
    s.db.close();
  });

  it("keeps the spending tools off until the switch is on, then refuses a price above maxUsd and replays by key", async () => {
    const { handle, s, dataDir } = setup();
    writeRatesCache(dataDir, { "alibaba/wan-3.0/reference-to-video": { model: "alibaba/wan-3.0/reference-to-video", unit: "second", microUsd: 100_000, tariffs: { usd_per_second: "0.1" } } });
    const names = async () => ((await handle({ jsonrpc: "2.0", id: 1, method: "tools/list" }))!.result as { tools: Array<{ name: string }> }).tools.map((t) => t.name);
    expect(await names()).not.toContain("create_job");
    const off = await handle(call(2, "create_job", { kind: "video", prompt: "a boat", maxUsd: 5, idempotencyKey: "k1" }));
    expect(off!.result).toMatchObject({ isError: true });
    expect(JSON.stringify(off!.result)).toMatch(/Paid tools are off/);
    expect((await s.jobQueue.list({ ownerId: "local" })).items).toHaveLength(0);

    s.settings.set("mcpSpend", true);
    expect(await names()).toEqual(["list_assets", "get_asset", "estimate", "job_status", "create_job", "edit_clip", "recast_video", "remove_background", "improve_take", "reshoot", "cancel_job"]);
    for (const bad of [{ prompt: "x", maxUsd: 1, idempotencyKey: "k" }, { kind: "video", prompt: "x", idempotencyKey: "k" }, { kind: "video", prompt: "x", maxUsd: 1 }, { kind: "video", prompt: "x", maxUsd: 0, idempotencyKey: "k" }]) {
      expect((await handle(call(3, "create_job", bad)))!.error?.code).toBe(-32602);
    }
    const tooMuch = text(await handle(call(4, "create_job", { kind: "video", prompt: "a boat", durationSec: 4, maxUsd: 0.1, idempotencyKey: "k2" })));
    expect(tooMuch.refused).toMatch(/above maxUsd/);
    expect(tooMuch.estimate.lines[0]).toMatchObject({ label: "Draft", microUsd: 400000 });
    expect((await s.jobQueue.list({ ownerId: "local" })).items).toHaveLength(0);

    const made = text(await handle(call(5, "create_job", { kind: "video", prompt: "a boat", durationSec: 4, maxUsd: 1, idempotencyKey: "k3" })));
    expect(made.job).toMatchObject({ kind: "video", status: "queued" });
    const again = text(await handle(call(6, "create_job", { kind: "video", prompt: "a boat", durationSec: 4, maxUsd: 1, idempotencyKey: "k3" })));
    expect(again.job.id).toBe(made.job.id);
    expect((await s.jobQueue.list({ ownerId: "local" })).items).toHaveLength(1);

    expect(text(await handle(call(7, "cancel_job", { id: made.job.id }))).ok).toBe(true);
    expect((await handle(call(8, "cancel_job", { id: "nope" })))!.result).toMatchObject({ isError: true });
    s.db.close();
  });
});


describe("MCP server, Editor and Recast in the free app", () => {
  it("recasts only on the one-step Recast model, and says where to choose it", async () => {
    const { handle, s } = setup();
    s.settings.set("mcpSpend", true);
    const now = new Date().toISOString();
    await s.repository.saveAsset({ id: "clip", ownerId: "local", kind: "video", source: "generated", storageKey: "assets/local/clip/original.mp4", contentType: "video/mp4", bytes: 10, width: 16, height: 9, durationSec: 2, posterKey: null, createdAt: now });
    await s.repository.saveAsset({ id: "face", ownerId: "local", kind: "image", source: "upload", storageKey: "assets/local/face/original.png", contentType: "image/png", bytes: 10, width: 16, height: 16, durationSec: null, posterKey: null, createdAt: now });
    const guided = await handle(call(1, "recast_video", { sourceAssetId: "clip", people: [{ assetId: "face" }], maxUsd: 5, idempotencyKey: "r1" }));
    expect(guided!.result).toMatchObject({ isError: true });
    expect(JSON.stringify(guided!.result)).toMatch(/one-step Recast model/);
    expect((await s.jobQueue.list({ ownerId: "local" })).items).toHaveLength(0);
    s.db.close();
  });
});

describe("MCP server, as the online service answers", () => {
  const secret = new Uint8Array(32).fill(7);
  const perSecond = (model: string) => ({ [model]: { model, unit: "second" as const, microUsd: 100_000, tariffs: { usd_per_second: "0.1" } } });
  async function online(opts: { canSpend?: boolean; capMicroUsd?: number | null } = {}) {
    const { s, dataDir } = setup();
    writeRatesCache(dataDir, { ...perSecond("alibaba/wan-3.0/reference-to-video"), ...perSecond("kwaivgi/kling-o1"), ...perSecond("mirelo/video-to-sfx-v1.5"), "minimax/h3-max/recast": { model: "minimax/h3-max/recast", unit: "second" as const, microUsd: 40_000, tariffs: { usd_per_second: "0.04" } } });
    // The online service offers only the one-step Recast model.
    s.settings.set("recast", { videoModel: "fal-one-step" });
    const now = new Date().toISOString();
    const asset = (id: string, ownerId: string, kind: "video" | "image", durationSec: number | null) => s.repository.saveAsset({ id, ownerId, kind, source: "generated", storageKey: `assets/${ownerId}/${id}/original.${kind === "video" ? "mp4" : "png"}`, contentType: kind === "video" ? "video/mp4" : "image/png", bytes: 10, width: 16, height: 9, durationSec, posterKey: null, createdAt: now });
    await asset("clip", "local", "video", 2);
    await asset("long", "local", "video", 10);
    // The one-step Recast model takes 5 to 30 seconds; its rate here keeps a 5-second recast at the price a 2-second one had.
    await asset("rclip", "local", "video", 5);
    await asset("face", "local", "image", null);
    await asset("theirs", "u2", "image", null);
    const clock = new ManualClock();
    const access = new MemoryMcpAccess(clock);
    const made = await access.createKey("local", { name: "Agent", scopes: ["riff.read", "riff.spend"], dailyCapMicroUsd: opts.capMicroUsd ?? null });
    const caller = (await access.authenticate(made.secret, "https://mcp.example.test/mcp"))!;
    const usage = new MemoryUsageMeter(clock);
    const handle = createMcpHandler({
      ownerId: "local", dataDir, repository: s.repository, queue: s.jobQueue, settings: s.settings, deployment: ONLINE, usage,
      canSpend: () => opts.canSpend ?? true,
      cap: { claim: (key, upTo) => access.claimSpend(caller, key, upTo), release: (key) => access.releaseSpend(caller, key), dailyCapMicroUsd: caller.dailyCapMicroUsd },
      confirm: { secret, aboveMicroUsd: 300_000, now: () => clock.now() },
      spend: { secrets: s.secrets, gates: s.gates, ledger: s.ledger, storage: s.getStorage(), log: s.log, hash: nodeSha256 },
    });
    return { s, handle, clock, usage };
  }

  it("prices in credits, asks for maxCredits and names no model or provider", async () => {
    const { s, handle } = await online();
    const tools = ((await handle({ jsonrpc: "2.0", id: 1, method: "tools/list" }))!.result as { tools: Array<{ name: string; inputSchema: { required: string[]; properties: Record<string, unknown> } }> }).tools;
    const create = tools.find((t) => t.name === "create_job")!;
    expect(create.inputSchema.required).toContain("maxCredits");
    expect(create.inputSchema.properties).not.toHaveProperty("maxUsd");
    expect(create.inputSchema.properties).toHaveProperty("confirmToken");
    const raw = (await handle(call(2, "estimate", { kind: "video", durationSec: 4 })))!;
    const quote = text(raw);
    expect(quote.lines[0]).toEqual({ label: "Draft", price: { credits: 40 } });
    expect(JSON.stringify(raw)).not.toMatch(/model|alibaba|wan|fal|replicate|microUsd/i);
    const tooMuch = text(await handle(call(3, "create_job", { kind: "video", prompt: "a boat", durationSec: 4, maxCredits: 10, idempotencyKey: "k1" })));
    expect(tooMuch.refused).toMatch(/above maxCredits/);
    expect((await s.jobQueue.list({ ownerId: "local" })).items).toHaveLength(0);
    s.db.close();
  });

  it("holds a clip above the set price until the app sends back the confirmation for that same request", async () => {
    const { s, handle, clock } = await online();
    const args = { kind: "video", prompt: "a boat", durationSec: 4, maxCredits: 100, idempotencyKey: "big" };
    const ask = text(await handle(call(1, "create_job", args)));
    expect(ask.needsConfirmation).toMatchObject({ price: { credits: 40 }, expiresInSec: 600 });
    expect((await s.jobQueue.list({ ownerId: "local" })).items).toHaveLength(0);
    const token = ask.needsConfirmation.confirmToken as string;
    const other = await handle(call(2, "create_job", { ...args, prompt: "a different boat", confirmToken: token }));
    expect(other!.result).toMatchObject({ isError: true });
    expect((await s.jobQueue.list({ ownerId: "local" })).items).toHaveLength(0);
    const made = text(await handle(call(3, "create_job", { ...args, confirmToken: token })));
    expect(made.job).toMatchObject({ kind: "video", status: "queued" });
    clock.advance(11 * 60 * 1000);
    const late = await handle(call(4, "create_job", { ...args, idempotencyKey: "late", confirmToken: token }));
    expect(late!.result).toMatchObject({ isError: true });
    s.db.close();
  });

  it("keeps a key within its daily limit and reports what a job has cost, in credits", async () => {
    const { s, handle, usage } = await online({ capMicroUsd: 500_000 });
    const first = text(await handle(call(1, "create_job", { kind: "video", prompt: "one", durationSec: 2, maxCredits: 100, idempotencyKey: "a" })));
    expect(first.job.status).toBe("queued");
    const second = text(await handle(call(2, "create_job", { kind: "video", prompt: "two", durationSec: 2, maxCredits: 100, idempotencyKey: "b" })));
    expect(second.job.status).toBe("queued");
    const third = text(await handle(call(3, "create_job", { kind: "video", prompt: "three", durationSec: 2, maxCredits: 100, idempotencyKey: "c" })));
    expect(third.refused).toMatch(/daily limit/);
    expect(third.spentToday).toEqual({ credits: 40 });
    expect(third.dailyLimit).toEqual({ credits: 50 });
    expect((await s.jobQueue.list({ ownerId: "local" })).items).toHaveLength(2);

    await usage.record({ userId: "local", jobId: first.job.id, entryKey: "u1", kind: "video", model: "m", units: 2, unit: "second", costMicroUsd: 123_000, costSource: "reported", estimateMicroUsd: 123_000, provider: "fal", providerJobId: "p1" });
    const status = text(await handle(call(4, "job_status", { id: first.job.id })));
    expect(status).toMatchObject({ id: first.job.id, kind: "video", status: "queued", assetIds: [], error: null, spent: { credits: 12.3 } });
    expect(status).not.toHaveProperty("result");
    s.db.close();
  });

  it("offers only the reading tools to a key that may only read, and says where to change that", async () => {
    const { s, handle } = await online({ canSpend: false });
    const names = ((await handle({ jsonrpc: "2.0", id: 1, method: "tools/list" }))!.result as { tools: Array<{ name: string }> }).tools.map((t) => t.name);
    expect(names).toEqual(["list_assets", "get_asset", "estimate", "job_status"]);
    const refused = await handle(call(2, "create_job", { kind: "image", prompt: "x", maxCredits: 5, idempotencyKey: "r" }));
    expect(JSON.stringify(refused)).toMatch(/may only read/);
    s.db.close();
  });

  it("starts the Editor's edits and a recast in credits, replays by key and names no model or provider", async () => {
    const { s, handle } = await online();
    const tools = ((await handle({ jsonrpc: "2.0", id: 1, method: "tools/list" }))!.result as { tools: Array<{ name: string; description: string; inputSchema: { required: string[]; properties: Record<string, { enum?: string[] }> } }> }).tools;
    const edit = tools.find((t) => t.name === "edit_clip")!;
    expect(edit.inputSchema.required).toEqual(["op", "maxCredits", "idempotencyKey"]);
    // A voice or a lip sync needs the person's own word for the voice or face, which an app cannot give.
    expect(edit.inputSchema.properties.op!.enum).toEqual(["fix", "extend", "bridge", "reframe", "upscale", "sfx", "music"]);
    expect(tools.find((t) => t.name === "recast_video")!.inputSchema.required).toEqual(["sourceAssetId", "people", "maxCredits", "idempotencyKey"]);

    const quote = await handle(call(2, "estimate", { kind: "edit", op: "reframe", durationSec: 2 }));
    expect(text(quote).lines).toEqual([{ label: "Edit", price: { credits: 20 } }]);
    const args = { op: "reframe", assetId: "clip", aspectRatio: "9:16", maxCredits: 50, idempotencyKey: "e1" };
    const raw = await handle(call(3, "edit_clip", args));
    const made = text(raw);
    expect(made.job).toMatchObject({ kind: "edit", status: "queued" });
    expect(made.estimate.lines).toEqual([{ label: "Edit", price: { credits: 20 } }]);
    expect(text(await handle(call(4, "edit_clip", args))).job.id).toBe(made.job.id);
    expect(text(await handle(call(5, "edit_clip", { ...args, maxCredits: 10, idempotencyKey: "e2" }))).refused).toMatch(/above maxCredits/);
    const unmarked = await handle(call(6, "edit_clip", { op: "fix", assetId: "clip", prompt: "a red coat", maxCredits: 50, idempotencyKey: "e3" }));
    expect(JSON.stringify(unmarked)).toMatch(/Mark the area first/);
    expect((await handle(call(7, "edit_clip", { op: "speech", assetId: "clip", maxCredits: 50, idempotencyKey: "e4" })))!.error?.code).toBe(-32602);
    expect((await handle(call(8, "edit_clip", { op: "upscale", assetId: "face", maxCredits: 50, idempotencyKey: "e5" })))!.error?.code).toBe(-32602);

    // A part of a clip is what is sent and priced, and the description says which edits take one.
    expect(edit.description).toMatch(/startMs and endMs[^.]*fix, reframe, upscale, sfx/);
    const part = text(await handle(call(11, "edit_clip", { op: "reframe", assetId: "clip", aspectRatio: "9:16", startMs: 0, endMs: 1000, maxCredits: 50, idempotencyKey: "p1" })));
    expect(part.estimate.lines).toEqual([{ label: "Edit", price: { credits: 10 } }]);
    const recast = await handle(call(9, "recast_video", { sourceAssetId: "rclip", people: [{ assetId: "face", name: "Ada" }], prompt: "The woman becomes Ada.", maxCredits: 50, idempotencyKey: "r1" }));
    expect(text(recast).job).toMatchObject({ kind: "recast", status: "queued" });
    // A clip shorter than the model takes is refused before anything is spent, in words that name no model.
    const short = await handle(call(12, "recast_video", { sourceAssetId: "clip", people: [{ assetId: "face" }], maxCredits: 50, idempotencyKey: "r-short" }));
    expect(short!.result).toMatchObject({ isError: true });
    expect(JSON.stringify(short!.result)).toMatch(/at least 5 seconds; this one is 2 seconds/);
    expect(JSON.stringify(short!.result)).not.toMatch(/minimax|h3|\bfal\b|replicate/i);
    const notTheirs = await handle(call(10, "recast_video", { sourceAssetId: "rclip", people: [{ assetId: "theirs" }], maxCredits: 50, idempotencyKey: "r2" }));
    expect(notTheirs!.result).toMatchObject({ isError: true });
    expect((await s.jobQueue.list({ ownerId: "local" })).items.map((job) => job.kind).sort()).toEqual(["edit", "edit", "recast"]);
    // A note under the price may say "the model"; a model's or provider's name, or a model field, may not.
    for (const answer of [quote, raw, recast]) expect(JSON.stringify(answer)).not.toMatch(/model\\?"|luma|minimax|h3-max|kling|mmaudio|\bfal\b|replicate|microUsd/i);
    s.db.close();
  });

  it("improves a take, removes a background and reshoots, priced in credits, replayed by key, and only on the caller's own items", async () => {
    const { s, handle } = await online();
    const names = ((await handle({ jsonrpc: "2.0", id: 1, method: "tools/list" }))!.result as { tools: Array<{ name: string }> }).tools.map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(["remove_background", "improve_take", "reshoot"]));

    // A finished take to improve and reshoot.
    const made = text(await handle(call(2, "create_job", { kind: "video", prompt: "A cat on a wall", durationSec: 2, maxCredits: 50, idempotencyKey: "v1" })));
    const claimed = (await s.jobQueue.claim())!;
    expect(claimed.id).toBe(made.job.id);
    await s.jobQueue.complete(claimed.id, claimed.claimToken, { assetId: "clip" });

    // A cut is made without a model: free, and the same key returns the same job.
    const cut = { jobId: made.job.id, kind: "cut", startSec: 1, maxCredits: 5, idempotencyKey: "cut1" };
    const first = text(await handle(call(2, "improve_take", cut)));
    expect(first.job).toMatchObject({ kind: "edit" });
    expect(first.estimate.lines).toEqual([{ label: "Edit", price: { credits: 0 } }]);
    expect(text(await handle(call(3, "improve_take", cut))).job.id).toBe(first.job.id);
    // A look change is priced by the seconds marked.
    const look = text(await handle(call(4, "improve_take", { jobId: made.job.id, kind: "look", change: "a red coat", startSec: 0, endSec: 1, maxCredits: 50, idempotencyKey: "look1" })));
    expect(look.estimate.lines).toEqual([{ label: "Edit", price: { credits: 10 } }]);
    expect((await handle(call(5, "improve_take", { assetId: "theirs", change: "brighter", maxCredits: 50, idempotencyKey: "x" })))!.result).toMatchObject({ isError: true });

    const bg = await handle(call(6, "remove_background", { assetId: "face", maxCredits: 50, idempotencyKey: "bg1" }));
    expect(JSON.stringify(bg)).not.toMatch(/model\\?"|\bfal\b|replicate|microUsd/i);
    expect((await handle(call(7, "remove_background", { assetId: "theirs", maxCredits: 50, idempotencyKey: "bg2" })))!.result).toMatchObject({ isError: true });

    expect((await handle(call(8, "improve_take", { assetId: "clip", change: "brighter", maxCredits: 50, idempotencyKey: "y" })))!.error?.message).toMatch(/jobId of the take/);
    const again = text(await handle(call(9, "reshoot", { jobId: made.job.id, maxCredits: 50, idempotencyKey: "rs1" })));
    expect(again.job).toMatchObject({ kind: "video", status: "queued" });
    expect(again.job.id).not.toBe(made.job.id);
    expect(text(await handle(call(10, "reshoot", { jobId: made.job.id, maxCredits: 50, idempotencyKey: "rs1" }))).job.id).toBe(again.job.id);
    for (const answer of [first, look, again]) expect(JSON.stringify(answer)).not.toMatch(/luma|minimax|h3-max|wan|\bfal\b|replicate|microUsd/i);
    s.db.close();
  });

  it("holds a large clip edit or recast for confirmation, not a sound, and keeps both within the key's daily limit", async () => {
    const { s, handle } = await online({ capMicroUsd: 2_100_000 });
    const reframe = { op: "reframe", assetId: "long", aspectRatio: "1:1", maxCredits: 200, idempotencyKey: "big" };
    const ask = text(await handle(call(1, "edit_clip", reframe)));
    expect(ask.needsConfirmation).toMatchObject({ price: { credits: 100 } });
    expect(ask.needsConfirmation.say).toMatch(/call edit_clip again/);
    expect((await handle(call(2, "edit_clip", { ...reframe, aspectRatio: "9:16", confirmToken: ask.needsConfirmation.confirmToken })))!.result).toMatchObject({ isError: true });
    expect(text(await handle(call(3, "edit_clip", { ...reframe, confirmToken: ask.needsConfirmation.confirmToken }))).job.kind).toBe("edit");
    // A sound for the same clip costs as much and starts at once: only video waits for the person.
    expect(text(await handle(call(4, "edit_clip", { op: "sfx", assetId: "long", prompt: "rain", maxCredits: 200, idempotencyKey: "rain" }))).job.kind).toBe("edit");
    const over = text(await handle(call(5, "recast_video", { sourceAssetId: "rclip", people: [{ assetId: "face" }], maxCredits: 50, idempotencyKey: "r3" })));
    expect(over.refused).toMatch(/daily limit/);
    expect(over.spentToday).toEqual({ credits: 200 });
    expect((await s.jobQueue.list({ ownerId: "local" })).items).toHaveLength(2);
    s.db.close();
  });
});
