import { createServer, type IncomingMessage, type Server } from "node:http";
import { mkdtempSync, readFileSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { capabilitiesFromSchema, createLocalAdapter, isProviderKind, listLocalServerModels, localSchema, parseLocalConfig, providerDescriptor, providerPresets, registerBundledProvider, roleMatches, sizeForShape, LOCAL_NO_KEY, type LocalConfig, type Prediction, type ProviderClient } from "@riff/core";
import { installBundledExtensions } from "./bundled-install.js";
import { localProviderId, saveLocalModels } from "./local-models.js";
import { discoverProviderExtensions, syncProviderExtensions } from "./provider-extensions.js";
import { confineFlags } from "./provider-host.js";
import { testProviderKey } from "../settings/key-test.js";
import { buildPlanInput, buildVisionInput, clearProviderCache, createProviderClient, liveProviderAllowed, predictionText } from "@riff/core";

/** A model server on this machine, speaking the shapes local servers offer. It records what it was sent. */
const seen: Array<{ path: string; auth: string | null; body: Record<string, unknown> }> = [];
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
let server: Server;
let base = "";
let videoPolls = 0;

async function bodyOf(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return chunks.length ? (JSON.parse(Buffer.concat(chunks).toString()) as Record<string, unknown>) : {};
}

beforeAll(async () => {
  server = createServer((req, res) => {
    void (async () => {
      const path = req.url ?? "";
      const json = (status: number, value: unknown) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(value)); };
      if (req.method === "GET" && path === "/v1/models") return json(200, { data: [{ id: "words" }, { id: "eyes" }, { id: "painter" }, { id: "bad name!" }] });
      if (req.method === "GET" && path === "/v1/picture.png") { res.writeHead(200, { "content-type": "image/png" }); return res.end(PNG); }
      if (req.method === "GET" && path === "/v1/videos/job-1") { videoPolls++; return json(200, { id: "job-1", status: videoPolls >= 1 ? "completed" : "in_progress" }); }
      if (req.method === "GET" && path === "/v1/videos/job-1/content") { res.writeHead(200, { "content-type": "video/mp4" }); return res.end(Buffer.from("clip-bytes")); }
      if (req.method !== "POST") return json(404, { error: { message: "no such path" } });
      const body = await bodyOf(req);
      seen.push({ path, auth: req.headers.authorization ?? null, body });
      if (body.model === "locked") return json(401, { error: { message: "bad key" } });
      if (body.model === "broken") return json(400, { error: { message: "model not loaded" } });
      if (path === "/v1/chat/completions") return json(200, { choices: [{ message: { content: "<think>hmm</think>three shots" } }] });
      if (path === "/v1/images/generations") return json(200, { data: [{ b64_json: PNG.toString("base64") }] });
      if (path === "/v1/videos") return json(200, { id: "job-1", status: "queued" });
      return json(404, { error: { message: "no such path" } });
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
});
afterAll(async () => { await new Promise<void>((resolve) => server.close(() => resolve())); });

const dirs: string[] = [];
afterEach(() => {
  seen.length = 0;
  videoPolls = 0;
  syncProviderExtensions({ dataDir: dirs[0] ?? tmpdir(), enabled: [] });
  registerBundledProvider("replicate");
  registerBundledProvider("fal");
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const config = (): LocalConfig => parseLocalConfig({
  address: `${base}/`,
  models: [
    { id: "words", name: "Words", does: "text", promptChars: 8000 },
    { id: "eyes", does: "vision" },
    { id: "painter", does: "image", shapes: ["16:9", "1:1"] },
    { id: "mover", does: "video", seconds: [6, 4], sizes: ["480p", "720p"], startPicture: true, shapes: ["9:16"] },
    { id: "locked", does: "text" },
    { id: "broken", does: "text" },
  ],
});

async function finish(client: ProviderClient, first: Prediction): Promise<Prediction> {
  let p = first;
  for (let i = 0; i < 200 && (p.status === "processing" || p.status === "starting"); i++) {
    await new Promise((resolve) => setTimeout(resolve, 25));
    p = await client.getPrediction(p.id);
  }
  return p;
}

async function bytesOf(client: ProviderClient, url: string): Promise<{ type: string; bytes: Buffer }> {
  const stream = await client.streamUrl(url);
  const chunks: Uint8Array[] = [];
  for await (const chunk of stream.body) chunks.push(chunk);
  return { type: stream.contentType, bytes: Buffer.concat(chunks) };
}

describe("local models", () => {
  it("reads the list and refuses what it cannot read", () => {
    const read = config();
    expect(read.address).toBe(base);
    expect(read.models.map((m) => m.name)).toEqual(["Words", "eyes", "painter", "mover", "locked", "broken"]);
    expect(read.models[3]).toMatchObject({ seconds: [4, 6], sizes: ["480p", "720p"], startPicture: true });
    expect(() => parseLocalConfig({ address: "ftp://x", models: [{ id: "a", does: "text" }] })).toThrow(/address/);
    expect(() => parseLocalConfig({ address: "http://me:secret@127.0.0.1/v1", models: [{ id: "a", does: "text" }] })).toThrow(/password/);
    expect(() => parseLocalConfig({ address: base, models: [] })).toThrow(/not listed/);
    expect(() => parseLocalConfig({ address: base, models: [{ id: "a", does: "sound" }] })).toThrow(/what it does/);
    expect(() => parseLocalConfig({ address: base, models: [{ id: "a", does: "text" }, { id: "a", does: "image" }] })).toThrow(/twice/);
  });

  it("describes each model so the same readers work out what it can take", () => {
    const [words, eyes, painter, mover] = config().models;
    const caps = (m: (typeof words)) => capabilitiesFromSchema(localSchema(m!), m!.id);
    expect(roleMatches("planner", caps(words))).toBe(true);
    expect(roleMatches("qaVision", caps(words))).toBe(false);
    expect(caps(words).promptMax).toBe(8000);
    expect(roleMatches("qaVision", caps(eyes))).toBe(true);
    expect(roleMatches("describe", caps(eyes))).toBe(true);
    expect(roleMatches("planner", caps(eyes))).toBe(true);
    expect(roleMatches("image", caps(painter))).toBe(true);
    expect(roleMatches("videoPreview", caps(painter))).toBe(false);
    expect(roleMatches("videoFinal", caps(mover))).toBe(true);
    expect(roleMatches("image", caps(mover))).toBe(false);
    expect(caps(mover).output.durations).toEqual([4, 6]);
    expect(caps(mover).resolutions).toEqual(["480p", "720p"]);
    expect(caps(mover).imageIn).toBe(true);
    expect(sizeForShape("1:1")).toBe("1024x1024");
    expect(sizeForShape("16:9")).toBe("1344x768");
    expect(sizeForShape("9:16")).toBe("768x1344");
  });

  it("lists the models a server offers and says when the server is not there", async () => {
    expect(await listLocalServerModels(`${base}/`, null)).toEqual(["words", "eyes", "painter"]);
    await expect(listLocalServerModels("http://127.0.0.1:9/v1", null)).rejects.toThrow(/did not answer/);
    await expect(listLocalServerModels(`${base}/nowhere`, null)).rejects.toThrow(/answered 404/);
  });

  it("writes words, reads a picture, makes a picture and makes a clip, all at no cost", async () => {
    const client = createLocalAdapter({ key: LOCAL_NO_KEY, fetch }, "my-computer", config());
    expect(await client.countModels()).toBe(6);
    expect((await client.getModel("painter")).rates).toEqual({ usd_per_image: "0" });

    const text = await finish(client, await client.submit({ version: "local", model: "words", input: { prompt: "Plan it.", system_prompt: "Be brief.", max_tokens: 300 } }));
    expect(text).toMatchObject({ status: "succeeded", output: "<think>hmm</think>three shots", costUsd: 0 });
    expect(seen[0]).toMatchObject({ path: "/v1/chat/completions", auth: null, body: { model: "words", max_tokens: 300, stream: false, messages: [{ role: "system", content: "Be brief." }, { role: "user", content: "Plan it." }] } });

    // A picture link is loaded and sent inline, so the server needs no way to reach Riff's files.
    const look = await finish(client, await client.submit({ version: "local", model: "eyes", input: { prompt: "What is this?", image_input: [`${base}/picture.png`] } }));
    expect(look.status).toBe("succeeded");
    const content = (seen[1]!.body.messages as Array<{ content: Array<{ type: string; image_url?: { url: string } }> }>)[0]!.content;
    expect(content[0]).toEqual({ type: "text", text: "What is this?" });
    expect(content[1]!.image_url!.url).toBe(`data:image/png;base64,${PNG.toString("base64")}`);

    const made = await finish(client, await client.submit({ version: "local", model: "painter", input: { prompt: "A boat.", aspect_ratio: "16:9" } }));
    expect(made.status).toBe("succeeded");
    expect(seen[2]).toMatchObject({ path: "/v1/images/generations", body: { model: "painter", prompt: "A boat.", size: "1344x768", n: 1 } });
    const picture = await bytesOf(client, made.output as string);
    expect(picture.type).toBe("image/png");
    expect(picture.bytes.equals(PNG)).toBe(true);

    const moved = await finish(client, await client.submit({ version: "local", model: "mover", input: { prompt: "It sails.", duration: 6, aspect_ratio: "9:16", resolution: "720p", start_image: `${base}/picture.png` } }));
    expect(moved.status).toBe("succeeded");
    expect(seen[3]).toMatchObject({ path: "/v1/videos", body: { model: "mover", seconds: 6, aspect_ratio: "9:16", resolution: "720p" } });
    expect(String(seen[3]!.body.image)).toMatch(/^data:image\/png;base64,/);
    expect(moved.output).toBe(`${base}/videos/job-1/content`);
    expect((await bytesOf(client, moved.output as string)).bytes.toString()).toBe("clip-bytes");
  }, 20_000);

  it("a call started by one client is found by another, and one cut short says to run it again", async () => {
    const first = createLocalAdapter({ key: LOCAL_NO_KEY, fetch }, "my-computer", config());
    const started = await first.submit({ version: "local", model: "words", input: { prompt: "Plan it." } });
    const second = createLocalAdapter({ key: LOCAL_NO_KEY, fetch }, "my-computer", config());
    expect((await finish(second, started)).status).toBe("succeeded");
    expect(await second.getPrediction("local-gone")).toMatchObject({ status: "failed", error: "This local model call was interrupted. Run it again." });
  });

  it("sends a real key, and reports a refusal in the server's own words", async () => {
    const client = createLocalAdapter({ key: "sk-mine", fetch }, "my-computer", config());
    expect((await finish(client, await client.submit({ version: "local", model: "words", input: { prompt: "Hi." } }))).status).toBe("succeeded");
    expect(seen[0]!.auth).toBe("Bearer sk-mine");
    expect((await finish(client, await client.submit({ version: "local", model: "locked", input: { prompt: "Hi." } }))).error).toMatch(/refused the key/);
    expect((await finish(client, await client.submit({ version: "local", model: "broken", input: { prompt: "Hi." } }))).error).toMatch(/model not loaded/);
    await expect(client.submit({ version: "local", model: "unlisted", input: {} })).rejects.toThrow(/not listed/);
    await expect(client.streamUrl("http://files.elsewhere.test/a.png")).rejects.toThrow(/not on your local model server/);
    const down = createLocalAdapter({ key: LOCAL_NO_KEY, fetch }, "my-computer", parseLocalConfig({ address: "http://127.0.0.1:9/v1", models: [{ id: "words", does: "text" }] }));
    expect((await finish(down, await down.submit({ version: "local", model: "words", input: { prompt: "Hi." } }))).error).toMatch(/did not answer/);
  }, 20_000);

  it("is installed as one file, with no code, and becomes a provider when it is turned on", () => {
    const dataDir = mkdtempSync(join(tmpdir(), "riff-local-models-")); dirs.push(dataDir);
    installBundledExtensions(dataDir);
    expect(localProviderId("My Computer!")).toBe("my-computer");
    expect(localProviderId("3")).toBe("my-models");
    const saved = saveLocalModels(dataDir, { name: "My computer", address: base, models: [{ id: "words", does: "text" }, { id: "eyes", name: "Eyes", does: "vision" }] });
    expect(saved).toMatchObject({ id: "my-computer", created: true });
    const file = JSON.parse(readFileSync(join(dataDir, "extensions/my-computer/riff-extension.json"), "utf8")) as { main: string; permissions: { net: string[] }; contributes: { local: LocalConfig } };
    expect(file.main).toBe("builtin:local");
    expect(file.permissions.net).toEqual(["127.0.0.1"]);
    expect(file.contributes.local.models).toHaveLength(2);

    const found = discoverProviderExtensions(dataDir);
    expect(found.warnings).toEqual([]);
    expect(found.items.find((row) => row.manifest.id === "my-computer")!.manifest.contributes.presets.map((p) => `${p.role}:${p.id}`).sort()).toEqual(["describe:eyes", "planner:eyes", "planner:words", "qaVision:eyes"]);
    expect(isProviderKind("my-computer")).toBe(false);
    expect(syncProviderExtensions({ dataDir, enabled: ["replicate", "fal", "my-computer"] }).active).toContain("my-computer");
    expect(providerDescriptor("my-computer")).toMatchObject({ label: "My computer", builtIn: false });
    expect(providerPresets().filter((p) => p.provider === "my-computer")).toHaveLength(4);

    // Saving again replaces the list, and the provider follows at the next sync.
    expect(saveLocalModels(dataDir, { id: "my-computer", name: "My computer", address: base, models: [{ id: "painter", does: "image" }] }).created).toBe(false);
    syncProviderExtensions({ dataDir, enabled: ["replicate", "fal", "my-computer"] });
    expect(providerPresets().filter((p) => p.provider === "my-computer").map((p) => p.role)).toEqual(["image"]);

    // Another extension's folder, and the ones that ship with Riff, are never written over.
    mkdirSync(join(dataDir, "extensions/other"), { recursive: true });
    writeFileSync(join(dataDir, "extensions/other/riff-extension.json"), JSON.stringify({ id: "other", kind: "provider", main: "main.cjs" }));
    expect(() => saveLocalModels(dataDir, { id: "other", name: "Other", address: base, models: [{ id: "words", does: "text" }] })).toThrow(/already uses that name/);
    expect(() => saveLocalModels(dataDir, { id: "replicate", name: "x", address: base, models: [{ id: "words", does: "text" }] })).toThrow(/ships with Riff/);
    expect(() => saveLocalModels(dataDir, { name: "Empty", address: base, models: [] })).toThrow(/not listed/);

    syncProviderExtensions({ dataDir, enabled: ["replicate", "fal"] });
    expect(isProviderKind("my-computer")).toBe(false);
  });

  it("its models fill the role lists and take a planning call and a look at a picture, as any provider's do", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "riff-local-models-")); dirs.push(dataDir);
    installBundledExtensions(dataDir);
    saveLocalModels(dataDir, { name: "My computer", address: base, models: [{ id: "words", does: "text" }, { id: "eyes", does: "vision" }, { id: "painter", does: "image" }, { id: "mover", does: "video", seconds: [4, 6] }] });
    syncProviderExtensions({ dataDir, enabled: ["replicate", "fal", "my-computer"] });

    // Live calls off (this test run, the dev server): the models are still listed, and a call says why it did not run.
    const off = await testProviderKey(LOCAL_NO_KEY, fetch, "my-computer");
    expect(off.ok && off.lists.planner.map((row) => row.id).sort()).toEqual(["eyes", "words"]);
    const quiet = createProviderClient({ key: LOCAL_NO_KEY, kind: "my-computer" });
    expect((await finish(quiet, await quiet.submit({ version: "local", model: "words", input: { prompt: "Hi." } }))).error).toMatch(/not called while live calls are off/);
    expect(seen).toHaveLength(0);

    // Live calls on, as under npm start. Only this machine's own server is ever called.
    const env = { NODE_ENV: process.env.NODE_ENV, VITEST: process.env.VITEST, RIFF_FAKE_PROVIDER: process.env.RIFF_FAKE_PROVIDER, RIFF_E2E: process.env.RIFF_E2E };
    Object.assign(process.env, { NODE_ENV: "production", VITEST: "", RIFF_FAKE_PROVIDER: "", RIFF_E2E: "" });
    clearProviderCache();
    expect(liveProviderAllowed()).toBe(true);
    try {
      const tested = await testProviderKey(LOCAL_NO_KEY, fetch, "my-computer");
      if (!tested.ok) throw new Error(tested.message);
      expect(tested.deadPins).toEqual([]);
      expect(tested.lists.planner.map((row) => row.id).sort()).toEqual(["eyes", "words"]);
      expect(tested.lists.qaVision.map((row) => row.id)).toEqual(["eyes"]);
      expect(tested.lists.describe.map((row) => row.id)).toEqual(["eyes"]);
      expect(tested.lists.image.map((row) => row.id)).toEqual(["painter"]);
      expect(tested.lists.videoPreview.map((row) => row.id)).toEqual(["mover"]);
      expect(tested.lists.videoFinal.map((row) => row.id)).toEqual(["mover"]);
      expect(tested.lists.planner[0]!.provider).toBe("my-computer");

      const client = createProviderClient({ key: LOCAL_NO_KEY, kind: "my-computer" });
      const words = await client.getVersion("words", "local");
      const plan = await finish(client, await client.submit({ version: "local", model: "words", input: buildPlanInput(words.schema, "Plan three shots.") as Record<string, unknown> }));
      expect(plan, JSON.stringify({ plan, sent: seen })).toMatchObject({ status: "succeeded" });
      expect(predictionText(plan.output)).toBe("three shots");
      expect(seen[0]!.body).toMatchObject({ model: "words", messages: [{ role: "user", content: "Plan three shots." }] });
      expect(typeof seen[0]!.body.max_tokens).toBe("number");

      const eyes = await client.getVersion("eyes", "local");
      const input = buildVisionInput(eyes.schema, { prompt: "Score it.", images: [`${base}/picture.png`] }) as Record<string, unknown>;
      expect(input).toEqual({ prompt: "Score it.", image_input: [`${base}/picture.png`] });
      expect((await finish(client, await client.submit({ version: "local", model: "eyes", input }))).status).toBe("succeeded");
    } finally {
      for (const [name, value] of Object.entries(env)) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
      clearProviderCache();
    }
    expect(liveProviderAllowed()).toBe(false);
  }, 30_000);

  it("keeps an extension's network open on a Node that gates it behind a flag", () => {
    const flags = (names: string[]) => ({ has: (flag: string) => names.includes(flag) });
    expect(confineFlags("/x", flags([]))).toEqual([]);
    expect(confineFlags("/x", flags(["--permission"]))).toEqual(["--permission", "--allow-fs-read=/x"]);
    expect(confineFlags("/x", flags(["--permission", "--allow-net"]))).toEqual(["--permission", "--allow-fs-read=/x", "--allow-net"]);
  });
});
