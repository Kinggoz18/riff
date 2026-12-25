import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { conflict, ManualClock, ONLINE, picksForTier, type EditPayload, type ImagePayload, type JobQueue, type VideoPayload } from "@riff/core";
import { MemoryMcpAccess, MemoryUsageMeter } from "@riff/core/testing";
import { nodeSha256 } from "../hash.js";
import { writeRatesCache } from "../usage/rates-cache.js";
import { openLocal } from "../runtime.js";
import { createMcpHandler, serveStdio, type RpcRequest } from "./server.js";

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

  it("tells an app what went wrong in Riff's own words, and never an error nobody worded", async () => {
    const { s, dataDir } = setup(), noted = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const broken = new Proxy(s.repository, { get: (target, prop) => (prop === "getAsset" ? async () => { throw new Error("SQLITE_IOERR: select * from assets"); } : Reflect.get(target, prop, target)) });
    const handle = createMcpHandler({ ownerId: "local", dataDir, repository: broken, queue: s.jobQueue, settings: s.settings });
    expect((await handle(call(1, "get_asset", { id: "ast_a" })))!.result).toEqual({ content: [{ type: "text", text: "The tool could not run. Try again in a moment." }], isError: true });
    expect(noted).toHaveBeenCalledOnce();
    // A worded one keeps its words, without the hint that is for a screen.
    expect((await handle(call(2, "job_status", { id: "nope" })))!.result).toEqual({ content: [{ type: "text", text: "The job was not found." }], isError: true });
    noted.mockRestore(); s.db.close();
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
    const { handle, s } = setup();
    const names = async () => ((await handle({ jsonrpc: "2.0", id: 1, method: "tools/list" }))!.result as { tools: Array<{ name: string }> }).tools.map((t) => t.name);
    expect(await names()).not.toContain("create_job");
    const off = await handle(call(2, "create_job", { kind: "video", prompt: "a boat", maxUsd: 5, idempotencyKey: "k1" }));
    expect(off!.result).toMatchObject({ isError: true });
    expect(JSON.stringify(off!.result)).toMatch(/Paid tools are off/);
    expect((await s.jobQueue.list({ ownerId: "local" })).items).toHaveLength(0);

    s.settings.set("mcpSpend", true);
    expect(await names()).toEqual(["list_assets", "get_asset", "estimate", "job_status", "create_job", "edit_clip", "recast_video", "remove_background", "improve_take", "reshoot", "cancel_job"]);
    for (const bad of [{ prompt: "x", maxUsd: 1, idempotencyKey: "k" }, { kind: "video", prompt: "x", idempotencyKey: "k" }, { kind: "video", prompt: "x", maxUsd: 1 }, { kind: "video", prompt: "x", maxUsd: -1, idempotencyKey: "k" }]) {
      expect((await handle(call(3, "create_job", bad)))!.error?.code).toBe(-32602);
    }
    const tooMuch = text(await handle(call(4, "create_job", { kind: "video", prompt: "a boat", durationSec: 4, maxUsd: 0.1, idempotencyKey: "k2" })));
    expect(tooMuch.refused).toMatch(/above maxUsd/);
    // The price of the draft it makes (480p), as Create shows it, not of the largest clip the model can make.
    expect(tooMuch.estimate.lines[0]).toMatchObject({ label: "Draft", microUsd: 200000 });
    // The limit it needs comes back under the argument's own name, and is enough.
    expect(text(await handle(call(4, "create_job", { kind: "video", prompt: "a boat", durationSec: 4, maxUsd: 0, idempotencyKey: "k2" }))).maxUsd).toBe(tooMuch.maxUsd);
    expect(text(await handle(call(4, "estimate", { kind: "video", durationSec: 4 }))).maxUsd).toBe(tooMuch.maxUsd);
    expect((await s.jobQueue.list({ ownerId: "local" })).items).toHaveLength(0);

    const made = text(await handle(call(5, "create_job", { kind: "video", prompt: "a boat", durationSec: 4, maxUsd: 1, idempotencyKey: "k3" })));
    expect(made.job).toMatchObject({ kind: "video", status: "queued" });
    const again = text(await handle(call(6, "create_job", { kind: "video", prompt: "a boat", durationSec: 4, maxUsd: 1, idempotencyKey: "k3" })));
    expect(again).toEqual({ job: made.job, repeated: true });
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
    // A clip is priced by its model's own list (5 credits a second for a draft of the model used here); an edit, by these.
    writeRatesCache(dataDir, { ...perSecond("kwaivgi/kling-o1"), ...perSecond("mirelo/video-to-sfx-v1.5"), "minimax/h3-max/recast": { model: "minimax/h3-max/recast", unit: "second" as const, microUsd: 40_000, tariffs: { usd_per_second: "0.04", usd_per_input_second: "0.01" } } });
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
    expect(quote.lines[0]).toEqual({ label: "Draft", price: { credits: 20 } });
    expect(JSON.stringify(raw)).not.toMatch(/model|alibaba|wan|fal|replicate|microUsd/i);
    const tooMuch = text(await handle(call(3, "create_job", { kind: "video", prompt: "a boat", durationSec: 4, maxCredits: 10, idempotencyKey: "k1" })));
    expect(tooMuch.refused).toMatch(/above maxCredits/);
    expect((await s.jobQueue.list({ ownerId: "local" })).items).toHaveLength(0);
    s.db.close();
  });

  it("holds a clip above the set price until the app sends back the confirmation for that same request", async () => {
    const { s, handle, clock } = await online();
    const args = { kind: "video", prompt: "a boat", durationSec: 8, maxCredits: 100, idempotencyKey: "big" };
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
    const first = text(await handle(call(1, "create_job", { kind: "video", prompt: "one", durationSec: 4, maxCredits: 100, idempotencyKey: "a" })));
    expect(first.job.status).toBe("queued");
    const second = text(await handle(call(2, "create_job", { kind: "video", prompt: "two", durationSec: 4, maxCredits: 100, idempotencyKey: "b" })));
    expect(second.job.status).toBe("queued");
    const third = text(await handle(call(3, "create_job", { kind: "video", prompt: "three", durationSec: 4, maxCredits: 100, idempotencyKey: "c" })));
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

describe("MCP server, level with Riff's own screens", () => {
  /** The free app with its spending tools on, and a call that answers in JSON, or with `failed`, the words the app is told. */
  function studio() {
    const { s, handle, dataDir } = setup();
    s.settings.set("mcpSpend", true);
    let id = 0;
    const ask = async (name: string, args: Record<string, unknown> = {}) => {
      const res = (await handle(call(++id, name, args)))!;
      if (res.error) return { failed: res.error.message };
      const result = res.result as { content: Array<{ text: string }>; isError?: boolean };
      return result.isError ? { failed: result.content[0]!.text } : JSON.parse(result.content[0]!.text);
    };
    const jobs = async () => (await s.jobQueue.list({ ownerId: "local" }, { limit: 100 })).items.reverse();
    const asset = (id: string, kind: "video" | "image", durationSec: number | null = null, extra: Record<string, unknown> = {}) => s.repository.saveAsset({ id, ownerId: "local", kind, source: "generated", storageKey: `assets/local/${id}/original.${kind === "video" ? "mp4" : "png"}`, contentType: kind === "video" ? "video/mp4" : "image/png", bytes: 10, width: 640, height: 360, durationSec, posterKey: null, createdAt: new Date().toISOString(), ...extra });
    /** The oldest job that waits, done. */
    const done = async (result: unknown) => { const claimed = (await s.jobQueue.claim())!; await s.jobQueue.complete(claimed.id, claimed.claimToken, result as never); return claimed.id; };
    return { s, dataDir, ask, jobs, asset, done };
  }

  it("makes a clip or a picture at the quality or on the model asked for, at that model's price", async () => {
    const { s, ask, jobs } = studio(), clip = { kind: "video", prompt: "a boat", durationSec: 5, maxUsd: 9 };
    const usual = await ask("create_job", { ...clip, idempotencyKey: "a" }), named = await ask("create_job", { ...clip, model: "kling 4.5", idempotencyKey: "b" }), high = await ask("create_job", { ...clip, quality: "high", idempotencyKey: "c" });
    expect([usual, named, high].map((made) => made.estimate.lines[0].microUsd)).toEqual([250_000, 330_000, 1_209_500]);
    await ask("create_job", { kind: "image", prompt: "a boat", quality: "high", maxUsd: 1, idempotencyKey: "d" });
    expect((await jobs()).map((job) => (job.payload as VideoPayload | ImagePayload).modelOverride?.id)).toEqual([undefined, "kling/v4.5-preview/image-to-video", "bytedance/seedance-2.0/fast/reference-to-video", "bytedance/seedream-5-pro"]);
    // The same question to `estimate` has the same answer, and a wrong name is answered with the right ones.
    expect((await ask("estimate", { kind: "video", durationSec: 5, model: "Kling 4.5" })).lines[0].microUsd).toBe(330_000);
    expect((await ask("create_job", { ...clip, model: "Kling 9", idempotencyKey: "e" })).failed).toMatch(/No model for this is called Kling 9\. Use one of: .*Kling 4\.5 · Fal/);
    expect((await ask("create_job", { ...clip, quality: "best", idempotencyKey: "f" })).failed).toMatch(/quality must be low, medium or high/);
    expect((await ask("create_job", { ...clip, quality: "low", model: "Kling 4.5", idempotencyKey: "g" })).failed).toMatch(/not on the Low level/);
    expect(await jobs()).toHaveLength(4);
    s.db.close();
  });

  it("prices the seconds Extend adds, not the clip it adds them to, and only seconds its model makes", async () => {
    const { s, dataDir, ask, jobs, asset } = studio();
    writeRatesCache(dataDir, Object.fromEntries(["kwaivgi/kling-o1", "google/gemini-omni-1.2-flash"].map((model) => [model, { model, unit: "second" as const, microUsd: 100_000, tariffs: { usd_per_second: "0.1" } }])));
    await asset("short", "video", 2);
    const extend = { op: "extend", assetId: "short", seconds: 10 };
    expect((await ask("edit_clip", { ...extend, maxUsd: 0.5, idempotencyKey: "a" })).refused).toMatch(/above maxUsd/);
    const made = await ask("edit_clip", { ...extend, maxUsd: 1, idempotencyKey: "a" });
    expect(made.estimate.lines[0]).toMatchObject({ label: "Edit", microUsd: 1_000_000 });
    expect((await ask("edit_clip", { ...extend, seconds: 1, maxUsd: 1, idempotencyKey: "b" })).failed).toMatch(/This edit adds .* s, not 1 s/);
    // On the model asked for, whose own limits it is then held to.
    await ask("edit_clip", { op: "reframe", assetId: "short", aspectRatio: "9:16", quality: "low", maxUsd: 1, idempotencyKey: "c" });
    expect((await jobs()).map((job) => (job.payload as EditPayload).modelId)).toEqual(["kwaivgi/kling-o1", "google/gemini-omni-1.2-flash"]);
    s.db.close();
  });

  it("makes a take again, and part of one, on the model it was made on, and prices it there", async () => {
    const { s, ask, jobs, asset, done } = studio();
    await asset("clip", "video", 5); await asset("still", "image"); await asset("other", "video", 5);
    await ask("create_job", { kind: "video", prompt: "a boat", durationSec: 5, model: "Kling 4.5", maxUsd: 1, idempotencyKey: "a" }); const clip = await done({ assetId: "clip" });
    await ask("create_job", { kind: "image", prompt: "a boat", quality: "high", maxUsd: 1, idempotencyKey: "b" }); const still = await done({ assetIds: ["still"] });
    await ask("create_job", { kind: "video", prompt: "a boat", durationSec: 5, model: "Kling O3 Standard", maxUsd: 1, idempotencyKey: "c" }); const other = await done({ assetId: "other" });
    expect((await ask("estimate", { kind: "reshoot", jobId: clip })).lines[0]).toMatchObject({ model: "kling/v4.5-preview/text-to-video", microUsd: 330_000 });
    expect((await ask("reshoot", { jobId: clip, maxUsd: 1, idempotencyKey: "d" })).estimate.lines[0].microUsd).toBe(330_000);
    expect((await ask("reshoot", { jobId: still, maxUsd: 1, idempotencyKey: "e" })).estimate.lines[0]).toMatchObject({ model: "bytedance/seedream-5-pro", microUsd: 45_000 });
    expect((await jobs()).slice(3).map((job) => (job.payload as VideoPayload | ImagePayload).modelOverride?.id)).toEqual(["kling/v4.5-preview/image-to-video", "bytedance/seedream-5-pro"]);
    // Seconds that move wrong are made again on the take's model too, not on the one that edits clips.
    const motion = await ask("improve_take", { jobId: other, kind: "motion", change: "he waves", startSec: 1, endSec: 4, maxUsd: 5, idempotencyKey: "f" });
    expect(motion.estimate.lines[0]).toMatchObject({ label: "Edit", model: "fal-ai/kling-video/o3/standard/reference-to-video", microUsd: 252_000 });
    expect((await jobs()).at(-1)!.payload).toMatchObject({ modelId: "fal-ai/kling-video/o3/standard/reference-to-video", fixKind: "motion" });
    // One second of it is paid for as the three that model makes at the least.
    expect((await ask("improve_take", { jobId: other, kind: "motion", change: "he waves", startSec: 1, endSec: 2, maxUsd: 5, idempotencyKey: "g" })).estimate.lines[0].microUsd).toBe(252_000);
    s.db.close();
  });

  it("says that part of a take cannot be made again before anything starts, and what to do instead", async () => {
    const { s, ask, jobs, asset, done } = studio();
    await asset("clip", "video", 5);
    await ask("create_job", { kind: "video", prompt: "a boat", durationSec: 5, model: "Wan 3.0", maxUsd: 1, idempotencyKey: "a" }); const take = await done({ assetId: "clip" });
    const before = (await jobs()).length, call = { jobId: take, kind: "motion", change: "it turns", startSec: 1, endSec: 4, maxUsd: 5 };
    const told = await ask("improve_take", { ...call, idempotencyKey: "b" });
    expect(told.refused).toBe("The model this clip was made on cannot start from a frame, so part of it cannot be made again. Use Reshoot to make the whole clip again.");
    expect(await jobs()).toHaveLength(before);
    // A take made from words alone is made again on the same model's endpoint that starts from a picture.
    await ask("create_job", { kind: "video", prompt: "a boat", durationSec: 5, model: "Kling 4.5", maxUsd: 1, idempotencyKey: "c" });
    const words = (await s.jobQueue.claim())!; await s.jobQueue.heartbeat(words.id, words.claimToken, { checkpoint: { videoModel: { provider: "fal", id: "kling/v4.5-preview/text-to-video" } } });
    await s.jobQueue.complete(words.id, words.claimToken, { assetId: "clip" } as never);
    expect((await ask("improve_take", { ...call, jobId: words.id, idempotencyKey: "d" })).estimate.lines[0]).toMatchObject({ model: "kling/v4.5-preview/image-to-video" });
    expect((await jobs()).at(-1)!.payload).toMatchObject({ provider: "fal", modelId: "kling/v4.5-preview/image-to-video", fixKind: "motion" });
    s.db.close();
  });

  it("lists who can be cast page by page, says which film a file is from, and where the file is", async () => {
    const { s, dataDir, ask, asset } = studio(), now = new Date().toISOString();
    for (const n of [1, 2]) await s.repository.saveAvatar({ id: `avt_${n}`, ownerId: "local", name: `Person ${n}`, look: "red coat", locked: true, views: [], createdAt: now, updatedAt: now });
    for (const [id, kind] of [["ref_mug", "object"], ["ref_ink", "style"]] as const) await s.repository.saveReference({ id, ownerId: "local", kind, name: id, notes: "", assetIds: [], createdAt: now, updatedAt: now });
    await s.repository.saveAvatar({ id: "avt_theirs", ownerId: "u2", name: "Not mine", look: "red coat", locked: true, views: [], createdAt: now, updatedAt: now });
    const seen: string[] = []; let cursor: string | undefined;
    do { const page = await ask("list_assets", { kind: "cast", limit: 1, ...(cursor ? { cursor } : {}) }); expect(page.items.length).toBeLessThanOrEqual(1); seen.push(...page.items.map((row: { id: string; is: string }) => `${row.id} ${row.is}`)); cursor = page.nextCursor ?? undefined; } while (cursor);
    expect(seen.sort()).toEqual(["avt_1 person", "avt_2 person", "ref_ink style", "ref_mug product"]);
    expect((await ask("list_assets", { kind: "cast" })).items).toHaveLength(4);

    await asset("loose", "image");
    expect(await ask("get_asset", { id: "loose" })).toMatchObject({ file: join(dataDir, "files", "assets/local/loose/original.png") });
    expect((await ask("list_assets")).items[0]).not.toHaveProperty("film");
    s.db.close();
  });
});

describe("MCP server, prices and limits that hold in the online service", () => {
  it("gives a link to a file that lasts an hour, to its owner alone", async () => {
    const { s, dataDir } = setup(), now = new Date().toISOString(), signed: Array<[string, number | undefined]> = [];
    const storage = { presignGet: async (key: string, ttl?: number) => { signed.push([key, ttl]); return `https://files.example.test/${key}?sig=1`; } };
    const handle = createMcpHandler({ ownerId: "local", dataDir, repository: s.repository, queue: s.jobQueue, settings: s.settings, deployment: ONLINE, spend: { secrets: s.secrets, gates: s.gates, ledger: s.ledger, storage: storage as never, log: s.log, hash: nodeSha256 } });
    for (const [id, ownerId] of [["mine", "local"], ["theirs", "u2"]] as const) await s.repository.saveAsset({ id, ownerId, kind: "image", source: "upload", storageKey: `assets/${ownerId}/${id}.png`, contentType: "image/png", bytes: 1, width: 1, height: 1, durationSec: null, posterKey: null, createdAt: now });
    expect(text(await handle(call(1, "get_asset", { id: "mine" })))).toMatchObject({ link: "https://files.example.test/assets/local/mine.png?sig=1", linkExpiresInSec: 3600 });
    expect((await handle(call(2, "get_asset", { id: "theirs" })))!.result).toMatchObject({ isError: true });
    expect(signed).toEqual([["assets/local/mine.png", 3600]]);
    s.db.close();
  });

  /** A key with a daily limit of 50 credits, and a two-second clip that costs 20 to edit. */
  async function limited(wrap?: (queue: JobQueue) => JobQueue) {
    const { s, dataDir } = setup(), clock = new ManualClock(), access = new MemoryMcpAccess(clock);
    writeRatesCache(dataDir, { "kwaivgi/kling-o1": { model: "kwaivgi/kling-o1", unit: "second", microUsd: 100_000, tariffs: { usd_per_second: "0.1" } }, "bytedance/seedream-4.5": { model: "bytedance/seedream-4.5", unit: "image", microUsd: 20_000, tariffs: { usd_per_image: "0.02" } } });
    const made = await access.createKey("local", { name: "Agent", scopes: ["riff.read", "riff.spend"], dailyCapMicroUsd: 500_000 }), caller = (await access.authenticate(made.secret, "https://mcp.example.test/mcp"))!;
    const handle = createMcpHandler({
      ownerId: "local", dataDir, repository: s.repository, queue: wrap?.(s.jobQueue) ?? s.jobQueue, settings: s.settings, deployment: ONLINE, canSpend: () => true,
      cap: { claim: (key, upTo) => access.claimSpend(caller, key, upTo), release: (key) => access.releaseSpend(caller, key), dailyCapMicroUsd: caller.dailyCapMicroUsd },
      spend: { secrets: s.secrets, gates: s.gates, ledger: s.ledger, storage: s.getStorage(), log: s.log, hash: nodeSha256 },
    });
    await s.repository.saveAsset({ id: "clip", ownerId: "local", kind: "video", source: "generated", storageKey: "assets/local/clip.mp4", contentType: "video/mp4", bytes: 1, width: 640, height: 360, durationSec: 2, posterKey: null, createdAt: new Date().toISOString() });
    const edit = (aspectRatio: string) => handle(call(1, "edit_clip", { op: "reframe", assetId: "clip", aspectRatio, maxCredits: 100, idempotencyKey: "one-key" }));
    return { s, handle, edit };
  }

  it("counts every request toward an app's daily limit once, though all are sent under one key", async () => {
    const { s, handle, edit } = await limited();
    expect(text(await edit("9:16")).job.kind).toBe("edit"); expect(text(await edit("9:16")).job.kind).toBe("edit"); expect(text(await edit("1:1")).job.kind).toBe("edit");
    const third = text(await edit("16:9"));
    expect(third.refused).toMatch(/daily limit/); expect(third.spentToday).toEqual({ credits: 40 });
    // A small picture under that key does not make room for a clip under it. It is counted twice over: one that shows a fault is made once more.
    const make = (args: Record<string, unknown>) => handle(call(2, "create_job", { prompt: "a boat", maxCredits: 100, idempotencyKey: "one-key", ...args }));
    expect(text(await make({ kind: "image" })).job.kind).toBe("image"); expect(text(await make({ kind: "video", durationSec: 4 })).refused).toMatch(/daily limit/);
    // Under that key the same words are the same picture, and other words are another, which counts too.
    const boat = text(await make({ kind: "image" })).job.id, ship = text(await make({ kind: "image", prompt: "a ship" })).job.id;
    expect(text(await make({ kind: "image" })).job.id).toBe(boat); expect(ship).not.toBe(boat);
    expect(text(await make({ kind: "image", prompt: "a raft" }))).toMatchObject({ refused: expect.stringMatching(/daily limit/), spentToday: { credits: 48 } });
    s.db.close();
  });

  it("gives a request's room back when its job does not start, and keeps the room of one that did", async () => {
    let full = false;
    const { s, edit } = await limited((queue) => new Proxy(queue, { get: (target, prop) => (prop === "enqueue" ? async (input: never) => { if (full) throw conflict("3 edits are already working.", "Wait for one to finish."); return target.enqueue(input); } : Reflect.get(target, prop, target)) }));
    expect(text(await edit("9:16")).job.kind).toBe("edit");
    full = true;
    expect((await edit("1:1"))!.result).toMatchObject({ isError: true });
    // The same request again is the job it started, whatever stops new ones now.
    expect(text(await edit("9:16"))).toMatchObject({ job: { kind: "edit" }, repeated: true });
    full = false;
    expect(text(await edit("1:1")).job.kind).toBe("edit");
    expect(text(await edit("16:9"))).toMatchObject({ refused: expect.stringMatching(/daily limit/), spentToday: { credits: 40 } });
    s.db.close();
  });

  it("gives a request that failed or was stopped back as it ended, and starts nothing in its place", async () => {
    const { s, handle } = await limited(), list = async () => (await s.jobQueue.list({ ownerId: "local" })).items;
    const still = (idempotencyKey: string) => handle(call(1, "create_job", { kind: "image", prompt: "a boat", maxCredits: 100, idempotencyKey })), edit = (idempotencyKey: string) => handle(call(1, "edit_clip", { op: "reframe", assetId: "clip", aspectRatio: "9:16", maxCredits: 100, idempotencyKey }));
    for (const send of [still, edit]) {
      const first = text(await send("a")), before = (await list()).length;
      const claimed = (await s.jobQueue.claim({ kinds: [first.job.kind] }))!;
      await s.jobQueue.fail(claimed.id, claimed.claimToken, { code: "provider", message: "It failed.", hint: "Try again." } as never);
      expect(text(await send("a"))).toEqual({ job: { ...first.job, status: "failed" }, repeated: true }); expect(await list()).toHaveLength(before);
      // Asked for afresh, it is made again.
      expect(text(await send("b")).job).toMatchObject({ status: "queued" }); expect(await list()).toHaveLength(before + 1);
    }
    s.db.close();
  });

  it("counts nothing toward the daily limit for something made before, which is given back as it is", async () => {
    const { s, handle } = await limited(), edit = (aspectRatio: string, idempotencyKey: string) => handle(call(1, "edit_clip", { op: "reframe", assetId: "clip", aspectRatio, maxCredits: 100, idempotencyKey }));
    const first = text(await edit("9:16", "a")).job.id;
    for (const key of ["b", "c", "d"]) expect(text(await edit("9:16", key)).job.id).toBe(first);
    // Fifty credits a day hold two of these at twenty.
    expect(text(await edit("1:1", "e")).job.kind).toBe("edit"); expect(text(await edit("16:9", "f"))).toMatchObject({ refused: expect.stringMatching(/daily limit/), spentToday: { credits: 40 } });
    s.db.close();
  });

  it("prices a picture with its check and one remake, and a clip with the takes Settings may add", async () => {
    const { s, handle } = await limited(), limit = async (args: Record<string, unknown>) => text(await handle(call(1, "estimate", args)));
    type Line = { label: string; later?: boolean; price: { credits: number } | null };
    const once = (quote: { lines: Line[] }) => quote.lines.filter((line) => !line.later).reduce((sum, line) => sum + (line.price?.credits ?? 0), 0), labels = (quote: { lines: Line[] }) => quote.lines.map((line) => line.label);
    const still = await limit({ kind: "image" });
    expect(labels(still)).toEqual(expect.arrayContaining(["Still", "Checking the pictures"])); expect(still.maxCredits).toBeCloseTo(2 * once(still), 1);
    // What it says is enough is enough, and a little less is not.
    const make = (maxCredits: number) => handle(call(2, "create_job", { kind: "image", prompt: "a boat", maxCredits, idempotencyKey: "one" }));
    expect(text(await make(still.maxCredits - 0.01))).toMatchObject({ refused: expect.stringMatching(/may cost more than maxCredits/), maxCredits: still.maxCredits }); expect(text(await make(still.maxCredits)).job.kind).toBe("image");
    s.settings.set("qa", { ...s.settings.getQa(), pictureCheck: false });
    const plain = await limit({ kind: "image" }); expect(labels(plain)).not.toContain("Checking the pictures"); expect(plain.maxCredits).toBeCloseTo(once(plain), 1);
    s.db.close();
  });

  it("prices a recast at the size its draft is made at, and a background on the model that takes it out", async () => {
    const { s, dataDir } = setup();
    writeRatesCache(dataDir, { "minimax/h3-max/recast": { model: "minimax/h3-max/recast", unit: "second", microUsd: 170_000, tariffs: { usd_per_second_768p: "0.085", usd_per_second_1080p: "0.17", min_billed_seconds: "5", usd_per_input_second: "0.1485" } }, "bria/rmbg-3": { model: "bria/rmbg-3", unit: "image", microUsd: 18_000, tariffs: { usd_per_image: "0.018" } } });
    s.settings.set("recast", { videoModel: "fal-one-step" });
    s.settings.set("modelRoster", { roles: {}, cutout: { image: "fal:bria/rmbg-3" } });
    const handle = createMcpHandler({ ownerId: "local", dataDir, repository: s.repository, queue: s.jobQueue, settings: s.settings, deployment: ONLINE, canSpend: () => true, spend: { secrets: s.secrets, gates: s.gates, ledger: s.ledger, storage: s.getStorage(), log: s.log, hash: nodeSha256 } });
    expect(text(await handle(call(1, "estimate", { kind: "recast", durationSec: 6 }))).lines.find((line: { label: string }) => line.label === "Draft")).toMatchObject({ price: { credits: 140.1 } });
    await s.repository.saveAsset({ id: "still", ownerId: "local", kind: "image", source: "upload", storageKey: "assets/local/still.png", contentType: "image/png", bytes: 1, width: 1, height: 1, durationSec: null, posterKey: null, createdAt: new Date().toISOString() });
    const cut = text(await handle(call(2, "remove_background", { assetId: "still", maxCredits: 5, idempotencyKey: "bg" })));
    expect(cut.estimate.lines[0]).toEqual({ label: "Still", price: { credits: 1.8 } }); expect(cut.job).toMatchObject({ kind: "cutout" });
    // A model that lists no price for the clip it is sent has no price here either, and nothing is started on it.
    writeRatesCache(dataDir, { "minimax/h3-max/recast": { model: "minimax/h3-max/recast", unit: "second", microUsd: 85_000, tariffs: { usd_per_second: "0.085" } } });
    await s.repository.saveAsset({ id: "long", ownerId: "local", kind: "video", source: "upload", storageKey: "assets/local/long.mp4", contentType: "video/mp4", bytes: 1, width: 640, height: 360, durationSec: 6, posterKey: null, createdAt: new Date().toISOString() });
    expect(text(await handle(call(3, "recast_video", { sourceAssetId: "long", people: [{ assetId: "still" }], maxCredits: 5000, idempotencyKey: "rc" }))).refused).toMatch(/No price listed/);
    s.db.close();
  });
});
