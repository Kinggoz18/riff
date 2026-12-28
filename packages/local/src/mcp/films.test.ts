import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { angleWords, clipsQuote, conflict, invalidInput, LOCAL, ManualClock, MICRO_USD_PER_CREDIT, ONLINE, parseMemory, parseRolePick, picksForTier, picturesQuote, readScript, scriptLines, shotAngles, shotPromptRoom, systemClock, type Deployment, type JobKind, type JobQueue, type PlanPayload, type Shot, type VideoPayload } from "@riff/core";
import { MemoryMcpAccess } from "@riff/core/testing";
import { nodeSha256 } from "../hash.js";
import { createEmptyPlannerProject } from "../jobs/plan-api.js";
import { addPlannerShot } from "../jobs/shot-authoring.js";
import { forgetRoutes } from "../jobs/shot-route.js";
import { openLocal, openRuntime } from "../runtime.js";
import { stampChoices } from "../settings/choice-scope.js";
import { quoteJob } from "../usage/quote-job.js";
import { writeRatesCache } from "../usage/rates-cache.js";
import { resetWorkerForTests } from "../worker/loop.js";
import { clearHandlers } from "../worker/registry.js";
import { briefOf, SCRIPT_EXAMPLE } from "./films.js";
import { createMcpHandler, type McpDeps } from "./server.js";
import { mostOf, onceThrough, upToTimes } from "./tool.js";

// The fake provider has its answer at once, so nothing is gained by the seconds Riff leaves between asks of a real one.
vi.mock("../../../core/src/provider/poll.js", () => ({ POLL_FIRST_MS: [20, 20, 20], POLL_THEN_MS: 20, nextPollDelay: () => 20 }));

const dirs: string[] = [];
const open: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of open.splice(0)) await close();
  forgetRoutes(); resetWorkerForTests(); clearHandlers(); vi.useRealTimers(); vi.unstubAllEnvs();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/* eslint-disable @typescript-eslint/no-explicit-any -- answers are read as an app reads them: JSON with no types. */

/** Riff with its MCP server, on the fake provider; with `start`, its worker makes what the tools ask for. */
function studio(opts: { deployment?: Deployment; start?: boolean; queue?: (queue: JobQueue) => JobQueue; deps?: Partial<McpDeps> } = {}) {
  const deployment = opts.deployment ?? LOCAL;
  // Where people pay from a balance, the fake models carry the prices their pages list.
  if (deployment.credits === "prepaid") vi.stubEnv("RIFF_DEPLOYMENT", "online");
  const dataDir = mkdtempSync(join(tmpdir(), "riff-mcp-films-")); dirs.push(dataDir);
  mkdirSync(join(dataDir, "files")); mkdirSync(join(dataDir, "tmp")); writeFileSync(join(dataDir, "secret.key"), randomBytes(32));
  const s = openLocal({ dataDir, start: opts.start ?? false, deployment });
  s.settings.set("modelRoles", picksForTier("medium")); s.settings.set("autoTagNewItems", false); s.settings.set("mcpSpend", true);
  s.secrets.set("fal", Buffer.from("fake-token")); s.secrets.set("replicate", Buffer.from("fake-token"));
  open.push(async () => { if (opts.start) await s.worker.stop(); s.db.close(); });
  let id = 0;
  const handler = (who: Partial<McpDeps> = {}) => createMcpHandler({
    ownerId: "local", dataDir, repository: s.repository, queue: opts.queue?.(s.jobQueue) ?? s.jobQueue, settings: s.settings, usage: s.usage, deployment,
    spend: { secrets: s.secrets, gates: s.gates, ledger: s.ledger, storage: s.getStorage(), log: s.log, hash: nodeSha256 },
    film: { voices: s.voices, qa: s.qa }, ...opts.deps, ...who,
  });
  /** One tool call, as an app makes it. One that is refused answers with `failed`, the words the app is told. */
  const asker = (handle: ReturnType<typeof createMcpHandler>) => async (name: string, args: Record<string, unknown> = {}): Promise<any> => {
    const res = (await handle({ jsonrpc: "2.0", id: ++id, method: "tools/call", params: { name, arguments: args } }))!;
    if (res.error) return { failed: res.error.message };
    const { content, isError } = res.result as { content: Array<{ text: string }>; isError?: boolean };
    return isError ? { failed: content[0]!.text } : JSON.parse(content[0]!.text);
  };
  const handle = handler(), ask = asker(handle);
  /** The same Riff asked by someone else, or through another key or app. */
  const as = (who: Partial<McpDeps>) => asker(handler(who));
  const tools = async () => ((await handle({ jsonrpc: "2.0", id: ++id, method: "tools/list" }))!.result as { tools: Array<{ name: string; description: string; inputSchema: any }> }).tools;
  /** The film once nothing of it is being made or waits to be. */
  const settled = async (filmId: string): Promise<any> => {
    for (let i = 0; i < 600; i += 1) {
      const film = await ask("get_film", { filmId, progress: true });
      if (film.state !== "planning" && film.state !== "working") return ask("get_film", { filmId });
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    throw new Error("The film is still being made.");
  };
  const jobs = async (kind?: JobKind) => (await s.jobQueue.list({ ownerId: "local", ...(kind ? { kind: [kind] } : {}) }, { limit: 200 })).items;
  const shots = async (filmId: string) => (await s.repository.listShots(filmId, { limit: 200 })).items;
  /** What the Planner's screen would show as the price of the same work. */
  const screenPrice = async (query: Record<string, unknown>) => {
    const quote = await quoteJob({ ownerId: "local", repository: s.repository, queue: s.jobQueue, settings: s.settings, secrets: s.secrets, getStorage: s.getStorage, dataDir }, { durationSec: 4, shots: 1, count: 1, packs: 1, motionGuide: "fast", upscale: false, missing: false, ...query } as never);
    return quote.lines.filter((line) => !line.later).reduce((sum, line) => sum + (line.microUsd ?? 0), 0);
  };
  return { s, dataDir, handle, ask, as, tools, settled, jobs, shots, screenPrice };
}
type Studio = ReturnType<typeof studio>;
const shotsOf = (film: any): any[] => film.scenes.flatMap((scene: any) => scene.shots);
const stepOf = (film: any, step: string) => film.steps.find((row: any) => row.step === step);

/** Moves the clock on, so work that has just ended is no longer handing on to its next step. */
const later = (ms = 10_000) => { const now = Date.now() + ms; vi.useFakeTimers({ toFake: ["Date"], now }); };

async function picture({ s }: Studio, id: string, ownerId = "local", kind: "image" | "video" | "audio" = "image") {
  await s.repository.saveAsset({ id, ownerId, kind, source: "upload", storageKey: `assets/${ownerId}/${id.toLowerCase()}/original.png`, contentType: kind === "image" ? "image/png" : kind === "video" ? "video/mp4" : "audio/wav", bytes: 10, width: 640, height: 360, durationSec: kind === "image" ? null : 12, posterKey: null, name: id, createdAt: new Date().toISOString() });
  return id;
}

type Planned = { prompt: string; seconds?: number; cut?: Shot["cut"]; lines?: Array<{ who: string; line: string; delivery?: string }>; picture?: string };
/** A planned film of these shots, as a plan leaves one. */
async function planned(at: Studio, rows: Planned[], opts: { ownerId?: string; title?: string } = {}) {
  const ownerId = opts.ownerId ?? "local", { repository } = at.s;
  const project = await createEmptyPlannerProject({ ownerId, repository });
  await repository.saveProject({ ...project, title: opts.title ?? "The bakery", world: { ...project.world, logline: "A bakery before dawn." } });
  const ids: string[] = [];
  for (const [i, row] of rows.entries()) {
    const shot = await addPlannerShot({ ownerId, projectId: project.id, atIndex: i, prompt: row.prompt, repository });
    await repository.updateShot(shot.id, { durationSec: row.seconds ?? 5, cut: row.cut ?? "hard", startFrom: row.picture ? "image" : row.cut === "continue" ? "previous" : "blank", startImageAssetId: row.picture ?? null, spec: { ...(shot.spec ?? {}), sound: { dialogue: row.lines ?? [] } } });
    ids.push(shot.id);
  }
  return { filmId: project.id, ids };
}

/** A clip of a shot, finished or failed, as the worker leaves it. */
async function clipOf({ s }: Studio, filmId: string, shotId: string, name: string, failed?: { message: string; hint: string }) {
  const shot = (await s.repository.getShot(shotId))!, now = new Date().toISOString();
  await s.jobQueue.enqueue({ ownerId: "local", kind: "video", groupId: "seed", payload: { projectId: filmId, shotId, prompt: shot.prompt, quality: "draft", durationSec: shot.durationSec, aspectRatio: "16:9", references: [], generateAudio: true } });
  const claimed = (await s.jobQueue.claim({ kinds: ["video"] }))!;
  if (failed) return (await s.jobQueue.fail(claimed.id, claimed.claimToken, { code: "provider", ...failed } as never)).id;
  await s.repository.saveAsset({ id: `ast_${name}`, ownerId: "local", kind: "video", source: "generated", storageKey: `assets/local/ast_${name}/original.mp4`, contentType: "video/mp4", bytes: 10, width: 854, height: 480, durationSec: shot.durationSec, posterKey: null, createdAt: now, place: { projectId: filmId, shotId, part: "clip" } });
  await s.repository.saveGeneration({ id: `gen_${name}`, ownerId: "local", kind: "video", prompt: shot.prompt, model: "fake", params: {}, references: [], jobId: claimed.id, outputAssetId: `ast_${name}`, seed: null, createdAt: now });
  await s.repository.updateShot(shotId, { latestGenerationId: `gen_${name}` });
  await s.jobQueue.complete(claimed.id, claimed.claimToken, { assetId: `ast_${name}`, generationId: `gen_${name}`, artifactSha256: createHash("sha256").update(name).digest("hex") } as never);
  return claimed.id;
}

/** The cut that is waiting to be joined, joined. */
async function joined({ s }: Studio, name: string) {
  const claimed = (await s.jobQueue.claim({ kinds: ["stitch"] }))!, sha = createHash("sha256").update(name).digest("hex");
  await s.repository.saveAsset({ id: `ast_${name}`, ownerId: "local", kind: "video", source: "stitch", storageKey: `assets/local/ast_${name}/original.mp4`, contentType: "video/mp4", bytes: 10, width: 854, height: 480, durationSec: 10, posterKey: null, createdAt: new Date().toISOString() });
  await s.jobQueue.complete(claimed.id, claimed.claimToken, { assetId: `ast_${name}`, artifactSha256: sha } as never);
  return { jobId: claimed.id, sha };
}

describe("a whole film from another app", () => {
  it("goes from a script to its joined cut, one priced step at a time, with every line word for word and nothing paid for twice", async () => {
    const at = studio({ start: true }), { ask, settled, jobs } = at;
    // The plan, refused above the limit with its price, then made.
    const plan = { script: SCRIPT_EXAMPLE, title: "Burnt", kind: "short-story", genre: "comedy", aspectRatio: "9:16", idempotencyKey: "plan" };
    const dear = await ask("plan_film", { ...plan, maxUsd: 0.01 });
    expect(dear.refused).toMatch(/above maxUsd/); expect(dear.estimate.lines[0]).toMatchObject({ label: "Plan" });
    expect(await jobs()).toHaveLength(0);
    const { film: { id: filmId } } = await ask("plan_film", { ...plan, maxUsd: 1 });
    let film = await settled(filmId);
    expect(film.film).toMatchObject({ title: "Burnt", kind: "short-story", genre: "comedy", aspectRatio: "9:16" });
    expect(film.scenes.map((scene: any) => scene.scene)).toEqual([1, 2]);
    expect(film.scenes[0].script).toContain("Sol pulls a tray of black loaves");
    expect(shotsOf(film).flatMap((shot) => shot.lines.map((row: any) => row.line))).toEqual(["Tell me those are the test batch.", "They are now."]);

    // One line changed: its shot says the new one, and the other stays as written.
    const told = await ask("edit_plan", { filmId, shots: [{ shot: 2, lines: [{ who: "SOL", line: "They were." }], seconds: 5 }] });
    expect(told.changed).toHaveLength(1);
    expect(told.changed[0]).toMatchObject({ shot: 2, seconds: 5, lines: [{ who: "SOL", line: "They were." }] });
    expect(told.changed[0].words).toContain('SOL: "They were."'); expect(told.changed[0].words).not.toContain("They are now");

    // Each step as the film says it is next, at the price it gave, and once however often it is asked for.
    const made: string[] = [];
    for (let i = 0; i < 6; i += 1) {
      film = await ask("get_film", { filmId });
      const next = film.steps.find((row: any) => row.ready && row.step !== "hd");
      if (!next) break;
      const limit = next.price === "free" ? 0.01 : (next.upTo ?? next.price).usd, call = { filmId, step: next.step, maxUsd: limit, idempotencyKey: next.step };
      const started = await ask("make_film", call);
      expect(started.jobs.length, next.step).toBeGreaterThan(0);
      const again = await ask("make_film", call);
      expect(again).toMatchObject({ repeated: true }); expect(again.jobs.map((job: any) => job.id)).toEqual(expect.arrayContaining(started.jobs.map((job: any) => job.id)));
      made.push(next.step);
      await settled(filmId);
      const late = await ask("make_film", call);
      expect(late.repeated).toBe(true); expect(late.jobs.every((job: any) => job.status === "succeeded")).toBe(true);
    }
    expect(made).toEqual(["pictures", "clips", "cut"]);
    film = await ask("get_film", { filmId });
    expect(film.state).toBe("ready");
    for (const shot of shotsOf(film)) { expect(shot.picture.state).toBe("ready"); expect(shot.clip.state).toBe("ready"); }
    expect(film.cut).toMatchObject({ state: "ready" }); expect(existsSync(film.cut.file)).toBe(true);
    // The cut is a library item with its place in the film, opened from the same path.
    expect(await ask("get_asset", { id: film.cut.assetId })).toMatchObject({ kind: "video", film: filmId, part: "cut", file: film.cut.file });
    expect((await ask("list_assets", { filmId, kind: "video" })).items.map((item: any) => [item.shot, item.part])).toEqual(expect.arrayContaining([[1, "clip"], [2, "clip"], [undefined, "cut"]]));
    // Two pictures, two clips and a cut: no step was made twice.
    expect((await jobs("image")).length).toBe(2); expect((await jobs("video")).length).toBe(2); expect((await jobs("stitch")).length).toBe(1);
    expect(stepOf(film, "hd")).toMatchObject({ ready: true, shots: [1, 2] });
  }, 180_000);
});

describe("planning a film from another app", () => {
  it("teaches a script that Riff reads the way it says", () => {
    const read = readScript(SCRIPT_EXAMPLE);
    if (read.kind !== "script") throw new Error("The example is not read as a script.");
    expect(read.scenes).toHaveLength(2); expect(read.scenes.every((scene) => scene.durationSec === null)).toBe(true);
    expect(read.note).toContain("Mara, 60"); expect(read.note).toContain("About 15 seconds");
    expect(scriptLines(SCRIPT_EXAMPLE).map((row) => [row.who, row.line])).toEqual([["MARA", "Tell me those are the test batch."], ["SOL", "They are now."]]);
  });

  it("says a length the way the writer would, and refuses one the Planner would not hold the film to", () => {
    expect(briefOf("A fox steals a pie", 20)).toBe("A fox steals a pie. About 20 seconds.");
    expect(briefOf("A fox steals a pie. 30 seconds.", 20)).toBe("A fox steals a pie. 30 seconds.");
    const scenes = "Scene 1. A fox waits for three seconds.\nThe pie cools.\n\nScene 2. It runs.";
    const noted = readScript(briefOf(scenes, 20));
    expect(noted).toMatchObject({ kind: "script", note: "About 20 seconds." });
    expect((noted as { scenes: unknown[] }).scenes).toEqual((readScript(scenes) as { scenes: unknown[] }).scenes);
    expect(briefOf(SCRIPT_EXAMPLE, 40)).toBe(SCRIPT_EXAMPLE);
    expect(() => briefOf("Scene 1 (4s). A fox waits.\n\nScene 2 (3s). It runs.", 20)).toThrow(/lengths of their own/);
    expect(() => briefOf(["One.", "Two.", "Three.", "Four."].join("\n\n"), 20)).toThrow(/story in paragraphs/);
    expect(() => briefOf("A fox", 0)).toThrow(/seconds must be/);
  });

  it("plans with every choice the Planner offers, from the person's own library", async () => {
    const at = studio(), { s, ask, tools } = at, now = new Date().toISOString();
    for (const id of ["ast_mug", "ast_shop", "ast_face"]) await picture(at, id);
    await picture(at, "ast_song", "local", "audio");
    await s.repository.saveAvatar({ id: "avt_mara", ownerId: "local", name: "Mara", look: "60, flour to her elbows", locked: true, views: [{ id: "v1", label: "front", assetId: "ast_face", position: 0 }], createdAt: now, updatedAt: now });
    await s.repository.saveReference({ id: "ref_shop", ownerId: "local", kind: "location", name: "The shop", notes: "", assetIds: ["ast_shop"], createdAt: now, updatedAt: now });
    const { items } = await ask("list_assets", { kind: "cast" });
    expect(items).toEqual([expect.objectContaining({ id: "avt_mara", is: "person", name: "Mara" }), expect.objectContaining({ id: "ref_shop", is: "place", name: "The shop" })]);

    const plan = (await tools()).find((tool) => tool.name === "plan_film")!;
    const high = (plan.inputSchema.properties.model.description as string).split("High: ")[1]!.split(", ")[0]!;
    const made = await ask("plan_film", {
      script: "A mug that never spills", title: "Steady", kind: "ugc-ad", style: "clay", genre: "comedy", seconds: 20, quality: "low", model: high, cast: [{ id: "avt_mara" }, { id: "ref_shop" }, { id: "ast_mug", as: "product", name: "the mug" }], track: "ast_song", maxUsd: 2, idempotencyKey: "p1",
    });
    expect(made).not.toHaveProperty("failed"); expect(made).not.toHaveProperty("refused");
    const project = (await s.repository.getProject(made.film.id))!, job = (await at.jobs("plan"))[0]!, payload = job.payload as PlanPayload;
    expect(project).toMatchObject({ title: "Steady", aspectRatio: "9:16" });
    expect(project.world).toMatchObject({ logline: "A mug that never spills. About 20 seconds.", sound: { music: { assetId: "ast_song" } } });
    expect(project.world.memory?.look.stylePackId).toBe("clay");
    expect(parseMemory(project.world.memory ?? {}).cast.map((item) => [item.name, item.kind])).toEqual(expect.arrayContaining([["Mara", "person"], ["the mug", "product"]]));
    expect(payload).toMatchObject({ projectId: project.id, format: "ugc-ad", genre: "comedy" });
    expect(payload.references.map((use) => [use.source.id, use.role])).toEqual(expect.arrayContaining([["avt_mara", "identity"], ["ref_shop", "scene"], ["ast_mug", "object"]]));
    // The model asked for by name beside a quality level: clips on the one, pictures at the other.
    const read = await ask("get_film", { filmId: project.id });
    expect(read.state).toBe("planning"); expect(read.film.model).toBe(high); expect(read.film.pictureModel).toMatch(/^Qwen Image 3/);
    expect((await ask("get_film")).films).toEqual([expect.objectContaining({ id: project.id, title: "Steady", shots: 0 })]);
  });

  it("sets each scene in the place the script names, by the name the app gave its picture", async () => {
    const at = studio({ start: true }), { s, ask, settled } = at;
    for (const id of ["ast_white", "ast_red"]) await picture(at, id);
    const script = ["Two men and a well. About 9 seconds.", "EXT. COURTYARD - NIGHT\n\nMara and Sol walk round the well.", "EXT. COURTYARD UNDER A RED MOON - NIGHT\n\nMara and Sol stand in black water.", "EXT. COURTYARD - NIGHT\n\nMara and Sol stand on dry stones."].join("\n\n");
    const { film: { id: filmId } } = await ask("plan_film", { script, cast: [{ id: "ast_white", as: "place", name: "COURTYARD" }, { id: "ast_red", as: "place", name: "COURTYARD UNDER A RED MOON" }], maxUsd: 5, idempotencyKey: "yards" });
    await settled(filmId);
    const shots = (await s.repository.listShots(filmId, { limit: 20 })).items, places = (rows: typeof shots) => new Set(rows.flatMap((shot) => shot.references.filter((use) => use.role === "scene").map((use) => use.source.id)));
    const red = shots.filter((shot) => /red moon/i.test(shot.prompt.replace(/Setting:.*$/s, ""))), white = shots.filter((shot) => !red.includes(shot));
    expect(red.length).toBeGreaterThan(0); expect(white.length).toBeGreaterThan(0);
    expect(places(red)).toEqual(new Set(["ast_red"])); expect(places(white)).toEqual(new Set(["ast_white"]));
    for (const shot of red) expect(shot.prompt).toContain("Setting: COURTYARD UNDER A RED MOON");
  }, 60_000);

  it("starts a photo's film from that photo, and says what a kind of film needs before anything is made", async () => {
    const at = studio(), { ask, jobs } = at;
    await picture(at, "ast_photo"); await picture(at, "ast_theirs", "u2"); await picture(at, "ast_clip", "local", "video");
    const base = { script: "She laughs and waves", maxUsd: 2 };
    expect((await ask("plan_film", { ...base, kind: "photo-to-life", idempotencyKey: "a" })).failed).toMatch(/starts from a picture/);
    expect((await ask("plan_film", { ...base, kind: "ugc-ad", idempotencyKey: "b" })).failed).toMatch(/product/);
    expect((await ask("plan_film", { ...base, kind: "music-video", idempotencyKey: "c" })).failed).toMatch(/track/);
    expect((await ask("plan_film", { ...base, kind: "clip-cut", idempotencyKey: "d" })).failed).toMatch(/kind must be/);
    expect((await ask("plan_film", { ...base, style: "oil", idempotencyKey: "e" })).failed).toMatch(/style must be one of cel/);
    expect((await ask("plan_film", { ...base, model: "Nonesuch 9", idempotencyKey: "f" })).failed).toMatch(/No model for this is called Nonesuch 9\. Use one of: .*Kling 4\.5/);
    for (const id of ["ast_theirs", "ast_clip", "nobody"]) expect((await ask("plan_film", { ...base, cast: [{ id }], idempotencyKey: `g-${id}` })).failed, id).toMatch(/cast\[0\]/);
    expect((await ask("plan_film", { script: "x", idempotencyKey: "h" })).failed).toMatch(/maxUsd/);
    expect((await ask("plan_film", { script: "x", maxUsd: 1 })).failed).toMatch(/idempotencyKey/);
    expect(await jobs()).toHaveLength(0); expect((await ask("get_film")).films).toEqual([]);

    const made = await ask("plan_film", { ...base, kind: "photo-to-life", cast: [{ id: "ast_photo", as: "start" }], idempotencyKey: "photo" });
    const payload = (await jobs("plan"))[0]!.payload as PlanPayload;
    expect(payload.projectId).toBe(made.film.id);
    expect(payload.starts?.map((use) => use.source.id)).toEqual(["ast_photo"]); expect(payload.references.map((use) => use.source.id)).toEqual(["ast_photo"]);
  });

  it("answers the same request with the same film, asked again or twice at once, and a changed one with another", async () => {
    const at = studio(), { ask, jobs } = at, call = { script: "A fox steals a pie.", maxUsd: 2, idempotencyKey: "same" };
    const [one, two] = await Promise.all([ask("plan_film", call), ask("plan_film", { ...call, maxUsd: 3 })]);
    expect(two.film.id).toBe(one.film.id);
    expect(await ask("plan_film", call)).toMatchObject({ film: { id: one.film.id }, repeated: true });
    expect(await jobs("plan")).toHaveLength(1);
    // The key of a request is its own: the same key on other words is another request, and says so by being another film.
    const other = await ask("plan_film", { ...call, script: "A crow steals a ring." });
    expect(other.film.id).not.toBe(one.film.id); expect(await jobs("plan")).toHaveLength(2);
    expect((await ask("get_film")).films).toHaveLength(2);
  });

  it("never gives one person or app the answer to another's request, though both ask the same at the same moment", async () => {
    const at = studio(), { s, ask, as } = at, call = { script: "A fox steals a pie.", maxUsd: 2, idempotencyKey: "same" };
    const theirs = as({ ownerId: "u2" }), reads = as({ callerId: "key_reads", canSpend: () => false });
    const [mine, others, refused] = await Promise.all([ask("plan_film", call), theirs("plan_film", call), reads("plan_film", call)]);
    expect(others.film.id).not.toBe(mine.film.id); expect(refused.failed).toMatch(/Paid tools are off/);
    expect((await s.repository.getProject(mine.film.id))!.ownerId).toBe("local"); expect((await s.repository.getProject(others.film.id))!.ownerId).toBe("u2");
  });

  it("never touches a film when planning it again cannot start", async () => {
    let full = true;
    const stops = (queue: JobQueue) => new Proxy(queue, { get: (target, prop) => (prop === "enqueue" && full ? async () => { throw conflict("The library is full.", "Delete something."); } : Reflect.get(target, prop, target)) });
    const at = studio({ queue: stops }), { s, ask, shots } = at, { filmId } = await planned(at, [{ prompt: "Mara opens the oven." }, { prompt: "Smoke." }, { prompt: "They run." }]);
    const before = JSON.stringify([await shots(filmId), await s.repository.getProject(filmId)]);
    const call = { filmId, script: "The oven explodes.", style: "clay", title: "Boom", quality: "high", replace: true, maxUsd: 2, idempotencyKey: "again" };
    expect((await ask("plan_film", call)).failed).toMatch(/library is full/);
    expect(JSON.stringify([await shots(filmId), await s.repository.getProject(filmId)])).toBe(before);
    // A film that was new is not left behind empty.
    expect((await ask("plan_film", { script: "A crow.", maxUsd: 2, idempotencyKey: "new" })).failed).toMatch(/library is full/); expect((await ask("get_film")).films).toHaveLength(1);
    full = false;
    expect(await ask("plan_film", call)).toMatchObject({ film: { id: filmId, title: "Boom" }, next: expect.stringContaining("the film is as it was") });
    expect(JSON.stringify([await shots(filmId), await s.repository.getProject(filmId)])).toBe(before);
  });

  it("keeps a film's last plan until the new one is ready, and for good when it never is, and says which one is read", async () => {
    const at = studio(), { s, ask, shots, jobs } = at, { filmId, ids } = await planned(at, [{ prompt: "Mara opens the oven." }, { prompt: "Smoke." }]);
    const film = async () => JSON.stringify([await shots(filmId), await s.repository.getProject(filmId)]), read = () => ask("get_film", { filmId });
    await read(); const before = await film();
    const call = { filmId, script: "The oven explodes.", style: "clay", title: "Boom", aspectRatio: "9:16", replace: true, maxUsd: 2 };
    await ask("plan_film", { ...call, idempotencyKey: "one" });
    const planning = await read();
    expect(planning).toMatchObject({ state: "planning", film: { title: "The bakery", aspectRatio: "16:9" }, notes: [expect.stringMatching(/writing a new plan.*as it was/)] });
    expect(planning).not.toHaveProperty("scenes"); expect(planning).not.toHaveProperty("steps");
    expect((await ask("get_film", { filmId, progress: true })).notes).toEqual(planning.notes);
    const claimed = (await s.jobQueue.claim({ kinds: ["plan"] }))!;
    await s.jobQueue.fail(claimed.id, claimed.claimToken, { code: "provider", message: "The planner did not answer.", hint: "Try again." } as never);
    const failed = await read();
    expect(failed).toMatchObject({ state: "plan failed", why: "The planner did not answer. Try again.", film: { title: "The bakery", aspectRatio: "16:9" }, notes: expect.arrayContaining([expect.stringMatching(/not made.*last plan/)]) });
    expect(shotsOf(failed).map((shot) => shot.words)).toEqual(["Mara opens the oven.", "Smoke."]); expect(failed.steps.length).toBeGreaterThan(0);
    expect(await film()).toBe(before);
    // Asked for once more and stopped, it is the same: nothing is lost, and it is not called ready.
    await ask("plan_film", { ...call, idempotencyKey: "two" }); await s.jobQueue.cancel((await jobs("plan"))[0]!.id);
    expect(await read()).toMatchObject({ state: "plan failed", why: "It was stopped." }); expect(await film()).toBe(before);
    // Going on with the last plan is going on: the film is no longer told by the plan that was not made.
    await clipOf(at, filmId, ids[0]!, "one"); later();
    const on = await read(); expect(on.state).toBe("ready"); expect(on).not.toHaveProperty("why");
  });

  it("changes a film all at once when its new plan is ready", async () => {
    const at = studio({ start: true }), { s, ask, shots, settled } = at, { filmId, ids } = await planned(at, [{ prompt: "Mara opens the oven." }, { prompt: "Smoke." }]);
    await clipOf(at, filmId, ids[0]!, "one"); await picture(at, "ast_song", "local", "audio");
    await ask("plan_film", { filmId, script: "The oven explodes.", style: "clay", title: "Boom", aspectRatio: "9:16", track: "ast_song", replace: true, maxUsd: 2, idempotencyKey: "one" });
    const film = await settled(filmId);
    expect(film).toMatchObject({ state: "ready", film: { title: "Boom", aspectRatio: "9:16", style: "clay", music: { assetId: "ast_song" } } });
    // Every shot of the last plan has gone, the one with a clip too, and that clip is still in the library.
    expect((await shots(filmId)).map((shot) => [ids.includes(shot.id), shot.index])).toEqual(shotsOf(film).map((_shot, i) => [false, i]));
    expect((await s.repository.getProject(filmId))!.world.logline).toBe("The oven explodes."); expect(await s.repository.getAsset("ast_one")).toBeTruthy();
  }, 60_000);

  it("changes a film's style without forgetting how its people look, sound and dress", async () => {
    const at = studio({ start: true }), { s, ask } = at, { filmId } = await planned(at, [{ prompt: "Mara opens the oven." }]), project = (await s.repository.getProject(filmId))!;
    await picture(at, "ast_mara"); await picture(at, "ast_sol");
    const mara = { id: "cast_mara", name: "Mara", kind: "person", references: [{ source: { type: "asset", id: "ast_mara" }, role: "identity", strength: 1 }], description: "60, flour to her elbows", wardrobe: "a white coat", voiceId: "voice_7", pin: "always" };
    await s.repository.saveProject({ ...project, world: { ...project.world, memory: parseMemory({ cast: [mara, { id: "cast_sol", name: "Sol", kind: "person", description: "20, nervous", references: [] }], look: { stylePackId: "clay" } }) } });
    const cast = async () => (await s.repository.getProject(filmId))!.world.memory!.cast.map((item) => ({ name: item.name, looks: item.description, wears: item.wardrobe, voice: item.voiceId }));
    const was = await cast();
    expect((await ask("plan_film", { filmId, script: "A bakery before dawn.", style: "cel", replace: true, maxUsd: 2, idempotencyKey: "cel" })).film.id).toBe(filmId);
    await at.settled(filmId);
    expect((await s.repository.getProject(filmId))!.world.memory!.look.stylePackId).toBe("cel"); expect(await cast()).toEqual(was);
    // Somebody new joins, by the name the script calls them, and those in the film stay who they are.
    await ask("plan_film", { filmId, script: "A bakery before dawn.", cast: [{ id: "ast_mara" }, { id: "ast_sol", name: "Ola" }], replace: true, maxUsd: 2, idempotencyKey: "cast" });
    await at.settled(filmId);
    expect(await cast()).toEqual([...was, { name: "Ola", looks: "", wears: undefined, voice: undefined }]);
  }, 60_000);

  it("plans a film again only when told to replace its shots, and keeps the choices it was not given", async () => {
    const at = studio(), { s, ask, jobs, shots } = at;
    const { filmId, ids } = await planned(at, [{ prompt: "Mara opens the oven." }, { prompt: "Smoke." }]);
    await clipOf(at, filmId, ids[0]!, "one"); later();
    const project = (await s.repository.getProject(filmId))!;
    await s.repository.saveProject({ ...project, world: { ...project.world, format: "short-story", genre: "drama", memory: parseMemory({ ...project.world.memory, look: { stylePackId: "clay" } }) } });
    const call = { filmId, script: "The oven explodes.", maxUsd: 2, idempotencyKey: "again" };
    expect((await ask("plan_film", call)).failed).toMatch(/plan of 2 shots, 1 with a clip\. Send replace: true/);
    expect(await shots(filmId)).toHaveLength(2);
    expect((await ask("plan_film", { ...call, replace: true })).film.id).toBe(filmId);
    expect((await jobs("plan"))[0]!.payload).toMatchObject({ projectId: filmId, short: "The oven explodes.", format: "short-story", genre: "drama" });
    expect((await s.repository.getProject(filmId))!.world.memory?.look.stylePackId).toBe("clay");
    // Being planned, it is left alone.
    expect((await ask("edit_plan", { filmId, title: "New" })).failed).toMatch(/being planned/);
  });
});

describe("reading and changing a film from another app", () => {
  const LINES = [{ who: "MARA", line: "Tell me those are the test batch.", delivery: "quietly" }];
  const FILM: Planned[] = [{ prompt: 'Mara stops in the doorway.\nMARA (quietly): "Tell me those are the test batch."', lines: LINES }, { prompt: "Sol hides the tray.", cut: "continue" }, { prompt: "The street outside, dawn.", seconds: 4 }];

  it("shows one person's films to that person only, and as much of one as is asked for", async () => {
    const at = studio(), { ask } = at;
    const { filmId, ids } = await planned(at, FILM), theirs = await planned(at, FILM, { ownerId: "u2" });
    for (const [tool, args] of [["get_film", {}], ["edit_plan", { title: "Mine" }], ["make_film", { step: "clips", maxUsd: 50, idempotencyKey: "x" }], ["plan_film", { script: "x", maxUsd: 5, idempotencyKey: "x", replace: true }], ["cancel_job", {}], ["list_assets", {}]] as const) {
      expect((await ask(tool, { ...args, filmId: theirs.filmId })).failed, tool).toMatch(/film.*not found/i);
    }
    expect((await ask("get_film")).films.map((row: any) => row.id)).toEqual([filmId]);
    const film = await ask("get_film", { filmId });
    expect(film.state).toBe("ready"); expect(shotsOf(film)).toHaveLength(3);
    expect(shotsOf(film)[0]).toMatchObject({ shot: 1, seconds: 5, lines: [{ who: "MARA", line: "Tell me those are the test batch.", how: "quietly" }], picture: { state: "none", needed: true }, clip: { state: "none" } });
    expect(shotsOf(film)[1]).toMatchObject({ starts: "carries on from shot 1" }); expect(shotsOf(film)[1].picture).toBeUndefined();
    const some = await ask("get_film", { filmId, shots: [3] });
    expect(shotsOf(some).map((shot) => shot.shot)).toEqual([3]);
    expect((await ask("get_film", { filmId, shots: [9] })).failed).toMatch(/1 to 3/);
    // Only how far it is: no words, and a clip that failed says why.
    await clipOf(at, filmId, ids[0]!, "bad", { message: "The model refused these faces.", hint: "Change the cast pictures." });
    const far = await ask("get_film", { filmId, progress: true });
    expect(JSON.stringify(far)).not.toContain("doorway");
    expect(shotsOf(far)[0].clip).toMatchObject({ state: "failed", why: "The model refused these faces. Change the cast pictures." });
  });

  it("changes words, lines, seconds, model and order, and the film's own settings, for nothing", async () => {
    const at = studio(), { s, ask, jobs, shots } = at;
    await picture(at, "ast_still"); await picture(at, "ast_bed", "local", "audio");
    const { filmId, ids } = await planned(at, FILM);
    const answer = await ask("edit_plan", {
      filmId, title: "Burnt", quality: "high", captions: true, endCard: "Open at six", music: "ast_bed",
      shots: [{ shot: 1, lines: [{ who: "Mara", line: "Tell me those are not ours.", how: "flat" }], seconds: 6, picture: "ast_still" }, { shot: 2, words: 'Sol swings the tray behind him.\nSOL: "What tray?"', cut: "hard", model: "Kling 4.5" }, { shot: 3, remove: true }],
      add: [{ after: 2, words: "One loaf rolls to her feet.", seconds: 4 }],
    });
    expect(answer.failed).toBeUndefined(); expect(answer.film).toMatchObject({ title: "Burnt", shots: 3 });
    const after = await shots(filmId);
    expect(after.map((shot) => shot.id).slice(0, 2)).toEqual(ids.slice(0, 2));
    expect(after[0]).toMatchObject({ durationSec: 6, startImageAssetId: "ast_still", spec: { sound: { dialogue: [{ who: "Mara", line: "Tell me those are not ours.", delivery: "flat" }] } } });
    expect(after[0]!.prompt).toContain('"Tell me those are not ours."'); expect(after[0]!.prompt).not.toContain("test batch");
    expect(after[1]).toMatchObject({ cut: "hard", spec: { sound: { dialogue: [{ who: "SOL", line: "What tray?" }] }, model: { id: expect.stringContaining("kling") } } });
    expect(after[2]).toMatchObject({ prompt: "One loaf rolls to her feet.", durationSec: 4 });
    const read = await ask("get_film", { filmId });
    expect(read.film).toMatchObject({ captions: true, endCard: "Open at six", music: { assetId: "ast_bed" } });
    expect(shotsOf(read)[1].model).toMatch(/^Kling 4\.5/);
    expect(await jobs()).toHaveLength(0);
    // Back to the film's model, and no music.
    await ask("edit_plan", { filmId, shots: [{ shot: 2, model: "film" }], music: "none" });
    expect((await shots(filmId))[1]!.spec?.model).toBeUndefined(); expect((await s.repository.getProject(filmId))!.world.sound?.music ?? null).toBeNull();
  });

  it("says who is in a shot it added, from the words it is made with", async () => {
    const at = studio(), { ask } = at, { filmId } = await planned(at, FILM);
    const project = (await at.s.repository.getProject(filmId))!, cast = ["MARA", "IVO"].map((name) => ({ id: `cast_${name}`, name, kind: "person", description: "", references: [] }));
    await at.s.repository.saveProject({ ...project, world: { ...project.world, memory: parseMemory({ cast }) } });
    const answer = await ask("edit_plan", { filmId, add: [{ after: 1, words: "Mara and Ivo wrestle over the tray." }, { after: 1, words: "Rain on the empty yard." }] });
    expect(answer.failed).toBeUndefined();
    expect((answer.changed as Array<{ people: string[] }>).map((shot) => shot.people)).toEqual([["MARA", "IVO"], []]);
  });

  it("adds a shot with the pictures of nobody its words leave out", async () => {
    const at = studio(), { ask, s } = at, { filmId } = await planned(at, FILM), project = (await s.repository.getProject(filmId))!;
    const use = (id: string, role: "identity" | "scene") => ({ source: { type: "asset" as const, id }, role, strength: 1 }), place = use("ast_yard", "scene");
    const cast = ["Mara", "Ivo"].map((name) => ({ id: `cast_${name}`, name, kind: "person", description: "", references: [use(`ast_${name}`, "identity")] }));
    await s.repository.saveProject({ ...project, world: { ...project.world, memory: parseMemory({ cast, sceneReferences: [place] }) } });
    const words = ["Mara drops the tray.", "Rain on the empty yard."];
    expect((await ask("edit_plan", { filmId, add: words.map((said) => ({ after: 1, words: said })) })).failed).toBeUndefined();
    // Whoever is named is sent by name. A picture that stayed on the shot was sent whatever its words said, and drawn.
    const added = (await s.repository.listShots(filmId, { limit: 20 })).items.filter((shot) => words.includes(shot.prompt));
    expect(added.map((shot) => shot.references)).toEqual([[place], [place]]);
    s.db.close();
  });

  it("says by how much a shot's words are too long for its model, and saves them whole", async () => {
    const at = studio(), { ask, shots } = at, { filmId } = await planned(at, FILM), O3 = "Kling O3 Standard";
    const room = shotPromptRoom(2_500, "fal-ai/kling-video/o3/standard/reference-to-video"), said = (n: number) => n.toLocaleString("en-US");
    const words = `${"Sol turns the black loaf over in his hands. ".repeat(80).slice(0, room + 194)}.`;
    const note = `Shot 3: about ${said(room)} characters fit on its model and its words are ${said(room + 195)}, so Riff will shorten them. Take out about 195 to keep every word.`;
    const read = async () => shotsOf(await ask("get_film", { filmId })).map((shot) => /Shot \d+: about .+? to keep every word\./.exec(shot.note ?? "")?.[0]);
    expect(await read()).toEqual([undefined, undefined, undefined]);
    const long = await ask("edit_plan", { filmId, shots: [{ shot: 3, words, model: O3 }] });
    expect(long.failed).toBeUndefined(); expect(long.changed[0].note).toContain(note); expect(JSON.stringify(long).split(note)).toHaveLength(2);
    expect((await shots(filmId))[2]!.prompt).toBe(words); expect(await read()).toEqual([undefined, undefined, note]);
    // With that much taken out nothing is said, and nor is it on a model with room for them all.
    expect((await ask("edit_plan", { filmId, shots: [{ shot: 3, words: words.slice(0, room) }] })).changed[0].note ?? "").not.toContain("keep every word");
    expect(JSON.stringify(await ask("edit_plan", { filmId, model: "Kling 4.5", shots: [{ shot: 3, words, model: "film" }] }))).not.toContain("keep every word");
    // A film put on a model with less room says so of the shots nobody asked about, and only then.
    const moved = await ask("edit_plan", { filmId, model: O3 });
    expect(moved.changed).toEqual([]); expect(moved.note).toBe(note);
    expect((await ask("edit_plan", { filmId, shots: [{ shot: 1, seconds: 6 }] })).note ?? "").not.toContain("keep every word");
  }, 60_000);

  it("saves nothing when one part of a change is wrong", async () => {
    const at = studio(), { s, ask, shots } = at;
    await picture(at, "ast_theirs", "u2");
    const { filmId } = await planned(at, [...FILM, { prompt: 'He says "burnt again" to nobody.', lines: [{ who: "SOL", line: "burnt again" }] }]);
    // Read once first: a read notes on each shot the model it goes to.
    await ask("get_film", { filmId });
    const before = JSON.stringify([await shots(filmId), await s.repository.getProject(filmId)]);
    const good = { shot: 1, words: "Changed." };
    for (const [wrong, why] of [
      [{ shots: [good, { shot: 9 }] }, /1 to 4/], [{ shots: [good, { shot: 2, seconds: "long" }] }, /at least 1 second/], [{ shots: [good, good] }, /twice/], [{ shots: [good, { shot: 2, model: "Nonesuch" }] }, /No model/],
      [{ shots: [good, { shot: 3, picture: "ast_theirs" }] }, /not found/], [{ shots: [good, { shot: 3, lines: [{ who: "SOL" }] }] }, /needs who and line/], [{ shots: [good], add: [{ after: 9, words: "x" }] }, /0 to 4/],
      [{ shots: [good, { shot: 4, lines: [{ who: "MARA", line: "Again." }] }] }, /inside a sentence/], [{ shots: [good, { shot: 1, words: "" }] }, /twice|empty/], [{}, /Give shots, add/], [{ shots: [good, { shot: 3, take: "job_nobody" }] }, /finished clip of that shot/], [{ shots: [good], captions: "yes" }, /captions must be/], [{ shots: [good], endCard: "Open at six. ".repeat(20) }, /too long\. This much of it fits: Open at six\./], [{ shots: [good], music: "ast_theirs" }, /not found/],
      [{ shots: [good, { shot: 3, words: 'SOL: "A line."', lines: [{ who: "SOL", line: "Another." }] }] }, /leaves out/],
    ] as Array<[Record<string, unknown>, RegExp]>) expect((await ask("edit_plan", { filmId, ...wrong })).failed, JSON.stringify(wrong)).toMatch(why);
    expect(JSON.stringify([await shots(filmId), await s.repository.getProject(filmId)])).toBe(before);
  });

  it("changes the lines of the one who says them, and keeps what is said unless it is told otherwise", async () => {
    const at = studio(), { ask, shots } = at, words = 'Rain.\nSOL: "No. Not now."\nMARA: "No."';
    const { filmId } = await planned(at, [{ prompt: words, lines: [{ who: "Sol", line: "No. Not now." }, { who: "Mara", line: "No.", delivery: "flat" }] }, { prompt: "Sol runs.", lines: [{ who: "Sol", line: "Go!" }] }, { prompt: 'MARA: "Out."' }]);
    const say = async (change: Record<string, unknown>) => { const got = await ask("edit_plan", { filmId, shots: [change] }); expect(got.failed).toBeUndefined(); return got.changed[0]; };
    expect(await say({ shot: 1, lines: [{ who: "Sol", line: "No. Not now." }] })).toMatchObject({ words: 'Rain.\nSOL: "No. Not now."', lines: [{ who: "Sol", line: "No. Not now." }] });
    // Words alone: a direction in capitals is nobody's line, and with no line in them what is said stays.
    expect(await say({ shot: 2, words: "WIDE SHOT: the street at dawn. Sol runs." })).toMatchObject({ words: "WIDE SHOT: the street at dawn. Sol runs.", lines: [{ who: "Sol", line: "Go!" }] });
    expect(await say({ shot: 3, words: "Mara points at the door." })).toMatchObject({ lines: [{ who: "MARA", line: "Out." }] });
    expect(await say({ shot: 2, words: 'Sol runs.\nSOL: "Run!"' })).toMatchObject({ lines: [{ who: "Sol", line: "Run!" }] });
    // An empty list makes it silent.
    expect(await say({ shot: 2, lines: [] })).toMatchObject({ words: "Sol runs.", lines: [] }); expect((await shots(filmId))[1]!.spec?.sound?.dialogue ?? []).toEqual([]);
  });


  it("splits a shot that is too long for its model where it cuts, alone, and no other", async () => {
    const at = studio(), { ask, s } = at, { filmId, ids } = await planned(at, [{ prompt: "Mara clears the table.", seconds: 40 }, { prompt: "Sol shuts the door.", seconds: 5 }]);
    const angles = ["lifts a plate", "wipes the table", "folds a letter", "turns the lamp"].map((does) => ({ sec: 10, size: "medium" as const, camera: "eye level", action: `Mara ${does}` }));
    const long = (await s.repository.getShot(ids[0]!))!;
    await s.repository.updateShot(long.id, { prompt: `Mara clears the table. Opens with: Mara at the table. Motion: ${angleWords(angles)}`, spec: { ...(long.spec ?? {}), subjects: [], beats: angles.map((angle) => angle.action), angles, camera: { motion: "static" }, durationSec: 40, aspect: "16:9", userText: "" } });
    const before = shotsOf(await ask("get_film", { filmId }));
    expect(before[0].note).toMatch(/makes clips up to \d+ s; this shot is 40 s\. Make it \d+ s, or split it into (?:two|\d+) shots\.$/);
    expect((await ask("edit_plan", { filmId, shots: [{ shot: 1, split: true, seconds: 9 }] })).failed).toMatch(/split goes alone/);
    expect((await ask("edit_plan", { filmId, shots: [{ shot: 2, split: true }] })).failed).toMatch(/Shot 2 cannot be split/);
    expect((await at.shots(filmId)).length).toBe(2);
    const got = await ask("edit_plan", { filmId, shots: [{ shot: 1, split: true }] }), now = await at.shots(filmId);
    expect(got.failed).toBeUndefined(); expect(got.changed.length).toBe(now.length - 1); expect(now.at(-1)!.id).toBe(ids[1]);
    expect(now.slice(0, -1).flatMap((shot) => shot.spec!.angles!.map((angle) => angle.action))).toEqual(angles.map((angle) => angle.action));
    expect(now.slice(0, -1).reduce((sum, shot) => sum + shot.durationSec, 0)).toBe(40);
    s.db.close();
  }, 60_000);

  it("says who looks different in a shot, sets it, takes it back, and moves it on into the shots that carry on", async () => {
    const at = studio(), { ask, s } = at, { filmId, ids } = await planned(at, [{ prompt: "Ivo runs at Mara.", seconds: 5 }, { prompt: "Ivo leaps.", seconds: 5 }, { prompt: "Mara falls.", seconds: 5 }]);
    const people = [{ label: "Ivo", action: "" }, { label: "Mara", action: "" }], GLASS = "All of him clear green glass", WHITE = "Chalk white, steaming";
    for (const [i, id] of ids.entries()) await s.repository.updateShot(id, { cut: i === 1 ? "continue" : "hard", specPart: { subjects: people } });
    const film = async () => shotsOf(await ask("get_film", { filmId })).map((shot: { looks?: unknown }) => shot.looks), edit = async (...shots: object[]) => await ask("edit_plan", { filmId, shots });
    expect(await film()).toEqual([undefined, undefined, undefined]);
    expect((await edit({ shot: 1, looks: [{ who: "ivo", start: WHITE, end: GLASS }] })).changed[0].looks).toEqual([{ who: "Ivo", start: WHITE, end: GLASS }]);
    expect(await film()).toEqual([[{ who: "Ivo", start: WHITE, end: GLASS }], [{ who: "Ivo", start: GLASS }], undefined]);
    // New words, or a line, leave it. Both shots changed at once each keep what the other did.
    expect((await edit({ shot: 1, words: "Ivo stops.", lines: [{ who: "Ivo", line: "Enough." }] })).failed).toBeUndefined(); expect((await film())[0]).toEqual([{ who: "Ivo", start: WHITE, end: GLASS }]);
    await edit({ shot: 1, looks: [{ who: "Ivo", end: WHITE }] }, { shot: 2, lines: [{ who: "Ivo", line: "Again." }], looks: [{ who: "Mara", end: GLASS }] });
    expect(await film()).toEqual([[{ who: "Ivo", start: WHITE, end: WHITE }], [{ who: "Ivo", start: WHITE }, { who: "Mara", end: GLASS }], undefined]);
    await edit({ shot: 1, looks: [{ who: "Ivo", start: "", end: "" }] }); expect(await film()).toEqual([undefined, [{ who: "Mara", end: GLASS }], undefined]);
    for (const [change, why] of [[{ shot: 2, looks: [{ who: "Ivo", start: WHITE }] }, /Shot 2 carries on from shot 1, so Ivo starts as that one leaves them/], [{ shot: 1, looks: [{ who: "Tom", start: WHITE }] }, /Tom is not in shot 1\. In it: Ivo, Mara\./], [{ shot: 1, looks: [{ start: WHITE }] }, /needs who/], [{ shot: 1, looks: WHITE }, /must be a list/], [{ shot: 1, looks: [{ who: "Ivo", end: "x".repeat(601) }] }, /too long/], [{ shot: 1, looks: [{ who: "Ivo", end: true }] }, /must be words/]] as Array<[object, RegExp]>) expect((await edit(change)).failed, JSON.stringify(change)).toMatch(why);
    s.db.close();
  }, 60_000);

  it("says who is in a shot, and their pictures follow", async () => {
    const at = studio(), { ask, s } = at, { filmId, ids } = await planned(at, [{ prompt: "The shadow of two ears slides over the pool.", seconds: 5 }, { prompt: "Ivo looks up.", seconds: 5 }]);
    const project = (await s.repository.getProject(filmId))!, use = (id: string) => ({ source: { type: "asset" as const, id }, role: "identity" as const, strength: 1 });
    const cast = ["Ivo", "Mara"].map((name) => ({ id: `cast_${name}`, name, kind: "character" as const, description: "", pin: "named" as const, references: [use(`ast_${name}`)] }));
    await s.repository.saveProject({ ...project, world: { ...project.world, memory: { ...project.world.memory!, cast: cast as never } } });
    const both = cast.map((item) => ({ castId: item.id, label: item.name, action: "", ...(item.name === "Ivo" ? { changed: "Chalk white" } : {}) }));
    for (const id of ids) await s.repository.updateShot(id, { references: cast.flatMap((item) => item.references), specPart: { subjects: both } });
    const people = async () => shotsOf(await ask("get_film", { filmId })).map((shot: { people: string[] }) => shot.people), edit = async (...shots: object[]) => await ask("edit_plan", { filmId, shots });
    expect(await people()).toEqual([["Ivo", "Mara"], ["Ivo", "Mara"]]);
    // New words alone change nobody. Said with them, whoever is left out goes, and whoever stays keeps how they look.
    await edit({ shot: 1, words: "A long shadow slides over the pool." }); expect((await people())[0]).toEqual(["Ivo", "Mara"]);
    await edit({ shot: 1, words: "A long shadow slides over the pool.", people: [] }, { shot: 2, people: ["ivo"] });
    expect(await people()).toEqual([[], ["Ivo"]]);
    const [first, second] = await Promise.all(ids.map((id) => s.repository.getShot(id)));
    expect(first!.references).toEqual([]); expect(second!.spec!.subjects).toEqual([both[0]]); expect(second!.references.some((row) => (row.source as { id: string }).id === "ast_Mara")).toBe(false);
    await edit({ shot: 1, people: ["Mara"], looks: [{ who: "Mara", start: "Soaked" }] }); expect((await s.repository.getShot(ids[0]!))!.spec!.subjects).toEqual([{ castId: "cast_Mara", label: "Mara", action: "", changed: "Soaked" }]);
    for (const [change, why] of [[{ shot: 1, people: ["Tom"] }, /Tom is not in this film's cast\. In it: Ivo, Mara\./], [{ shot: 1, people: "Ivo" }, /must be a list of names/]] as const) expect(JSON.stringify(await edit(change))).toMatch(why);
    s.db.close();
  }, 60_000);

  it("leaves the shots and models of a film alone while something is made from them", async () => {
    const at = studio(), { ask, shots } = at, { filmId, ids } = await planned(at, FILM);
    await clipOf(at, filmId, ids[0]!, "one");
    // The clip has just ended, and the shot that carries on from it is about to start.
    for (const change of [{ shots: [{ shot: 3, words: "Fog." }] }, { add: [{ after: 3, words: "One more." }] }, { quality: "high" }]) expect((await ask("edit_plan", { filmId, ...change })).failed, JSON.stringify(change)).toMatch(/still making something.*from its shots and models/);
    expect(await shots(filmId)).toHaveLength(3);
    expect((await ask("edit_plan", { filmId, title: "Burnt", captions: true, endCard: "Open at six" })).film.title).toBe("Burnt");
    later(); expect((await ask("edit_plan", { filmId, add: [{ after: 3, words: "One more." }] })).film.shots).toBe(4);
  });

  it("takes the old place's picture off a shot whose new words are somewhere else, and leaves its other pictures", async () => {
    const at = studio(), { ask, s } = at, prompt = "Exterior, wooden bridge, day.\nIvo stops dead.", use = (id: string, role: "scene" | "style") => ({ source: { type: "asset" as const, id }, role, strength: 1 });
    const { filmId, ids } = await planned(at, [{ prompt, seconds: 4 }]), pictures = [use("ast_bridge", "scene"), use("ast_look", "style")];
    const after = async (words: string) => { await s.repository.updateShot(ids[0]!, { prompt, references: pictures }); expect((await ask("edit_plan", { filmId, shots: [{ shot: 1, words }] })).failed).toBeUndefined(); return (await s.repository.getShot(ids[0]!))!.references; };
    expect(await after("Exterior, wooden bridge, day.\nIvo stops dead and turns.")).toEqual(pictures);
    expect(await after("Exterior, pond, night.\nIvo sits by the water.")).toEqual([pictures[1]]);
  });

  it("lets the light and the mood of the old words go with them, and only then", async () => {
    const at = studio(), { ask, s } = at, BRIDGE = "Exterior, wooden bridge, day.\nIvo stops dead. Scene lighting: warm bright day.";
    const { filmId, ids } = await planned(at, [{ prompt: BRIDGE, seconds: 4 }]), set = () => s.repository.updateShot(ids[0]!, { prompt: BRIDGE, mood: "playful", lighting: "hard" });
    const after = async (words: string) => { await set(); expect((await ask("edit_plan", { filmId, shots: [{ shot: 1, words }] })).failed).toBeUndefined(); const { mood, lighting } = (await s.repository.getShot(ids[0]!))!; return [mood, lighting]; };
    await set(); expect(shotsOf(await ask("get_film", { filmId }))[0]).toMatchObject({ mood: "playful", light: "hard" });
    // The same place in the same light: what was set for it still holds.
    expect(await after("Exterior, wooden bridge, day.\nIvo stops dead and turns. Scene lighting: warm bright day.")).toEqual(["playful", "hard"]);
    expect(await after("Ivo stops dead and turns.")).toEqual(["playful", "hard"]);
    // Another place, or another light.
    expect(await after("Exterior, pond, night.\nIvo sits by the water.")).toEqual(["", ""]);
    expect(await after("Exterior, wooden bridge, day.\nIvo stops dead. Scene lighting: deep orange sunset.")).toEqual(["", ""]);
  });

  it("sets the picture a shot's clip ends on, and takes it away", async () => {
    const at = studio(), { ask, s } = at, { filmId, ids } = await planned(at, [{ prompt: "Ivo lies down.", seconds: 4 }]), noon = await picture(at, "ast_noon"), ends = async () => (await s.repository.getShot(ids[0]!))!.endImageAssetId ?? null;
    expect((await ask("edit_plan", { filmId, shots: [{ shot: 1, endPicture: noon }] })).failed).toBeUndefined(); expect(await ends()).toBe(noon);
    expect(shotsOf(await ask("get_film", { filmId }))[0].endPicture).toBe(noon);
    expect((await ask("edit_plan", { filmId, shots: [{ shot: 1, endPicture: "ast_nobody" }] })).failed).toBeTruthy(); expect(await ends()).toBe(noon);
    expect((await ask("edit_plan", { filmId, shots: [{ shot: 1, endPicture: "" }] })).failed).toBeUndefined(); expect(await ends()).toBeNull();
  });

  it("says when words somebody wrote bring a face near that neither of the shot's pictures shows", async () => {
    const at = studio(), { ask, s } = at, { filmId, ids } = await planned(at, [{ prompt: "Ivo waits.", seconds: 6, picture: await picture(at, "ast_phone") }, { prompt: "On the roof. Motion: [0-3s] Full shot from behind Mara: Ivo climbs up behind her. [3-6s] Close-up of the lights below.", seconds: 6, picture: await picture(at, "ast_roof") }]);
    s.settings.set("modelRoles", { ...picksForTier("medium"), videoPreview: "replicate:kwaivgi/kling-v4.5-preview" });
    const project = (await s.repository.getProject(filmId))!, cast = ["Ivo", "Mara"].map((name) => ({ id: `cast_${name}`, name, kind: "person", pin: "named", sourceId: null, references: [], sheetAssetId: null, viewAssetIds: [], description: "", identityAssets: [] }));
    await s.repository.saveProject({ ...project, world: { ...project.world, memory: parseMemory({ cast }) } });
    // Nobody is listed in it, as in a shot put in by hand.
    expect((await s.repository.getShot(ids[0]!))!.spec?.subjects ?? []).toEqual([]);
    const note = async (words: string) => { const answer = await ask("edit_plan", { filmId, shots: [{ shot: 1, words, endPicture: "ast_roof" }] }); expect(answer.failed).toBeUndefined(); expect(shotsOf(await ask("get_film", { filmId }))[0].note).toBe(answer.changed[0].note); return answer.changed[0].note ?? ""; };
    expect(await note("[0-3s] Extreme close-up of a phone: a bridge breaks on its screen. [3-6s] Close-up, side of Ivo's face in the rain.")).toMatch(/^The face of Ivo comes near \(3-6s\) and is not in the picture this shot starts on or the one it ends on\./);
    expect(await note("[0-3s] Extreme close-up of a phone: a bridge breaks on its screen. [3-6s] Medium shot from behind Ivo: he lowers it.")).not.toContain("comes near");
  });

  it("takes one unbroken take whose lines stand in the middle of what happens", async () => {
    const at = studio(), { ask } = at;
    const { filmId, ids } = await planned(at, [{ prompt: "Motion: [0-2s] Close-up: Ivo turns. IVO: He did not! [2-4s] Wide shot: rings run out over the pond.", seconds: 4, lines: [{ who: "Ivo", line: "He did not!" }] }]);
    await at.s.repository.updateShot(ids[0]!, { specPart: { angles: [{ sec: 2, size: "close", action: "Ivo turns", says: ["He did not!"] }, { sec: 2, size: "wide", action: "rings run out over the pond" }] } });
    const words = "Motion: One unbroken shot. The camera glides in to Ivo. IVO: He did not! He slaps the water with his rod, and the camera draws back.";
    const answer = await ask("edit_plan", { filmId, shots: [{ shot: 1, words, lines: [{ who: "Ivo", line: "He did not!", how: "sharp" }] }] });
    expect(answer.failed).toBeUndefined();
    const shot = (await at.shots(filmId))[0]!;
    expect(shot.prompt).toBe('Motion: One unbroken shot. The camera glides in to Ivo. IVO: "He did not!" He slaps the water with his rod, and the camera draws back.');
    expect(shot.spec?.sound?.dialogue).toEqual([{ who: "Ivo", line: "He did not!", delivery: "sharp" }]);
    // It is one view now, and is made and checked as one.
    expect(shotAngles(shot)).toEqual([{ sec: 4, action: "One unbroken shot. The camera glides in to Ivo. He slaps the water with his rod, and the camera draws back", says: ["He did not!"] }]);
    // Without its lines beside them, words whose line runs into the action are read as they stand.
    expect((await ask("edit_plan", { filmId, shots: [{ shot: 1, words, lines: [{ who: "Ivo", line: "Never!" }] }] })).failed).toContain("leaves out");
  });

  it("saves a change to a film whose music or model is gone, and says what went", async () => {
    const at = studio(), { s, ask } = at, { filmId } = await planned(at, FILM), project = (await s.repository.getProject(filmId))!;
    await s.repository.saveProject({ ...project, world: { ...project.world, sound: { talking: "model", music: { assetId: "ast_deleted", volume: 0.8 }, narratorVoiceId: "" }, models: { pictures: { provider: "replicate", id: "gone/picture-model" } } } });
    expect((await ask("get_film", { filmId })).film.music).toEqual({ assetId: "ast_deleted", deleted: true });
    s.settings.set("modelRoster", { roles: { image: ["replicate:bytedance/seedream-4.5"], videoPreview: [picksForTier("medium").videoPreview] } });
    const got = await ask("edit_plan", { filmId, captions: true, model: "Wan 3.0", shots: [{ shot: 3, seconds: 6 }] });
    expect(got.failed).toBeUndefined();
    expect(got.note).toMatch(/music this film had is not in the library any more/); expect(got.note).toMatch(/film's pictures were made on is not offered any more/);
    expect((await s.repository.getProject(filmId))!.world).toMatchObject({ sound: { captions: true, music: null } }); expect((await s.repository.getProject(filmId))!.world.models?.pictures).toBeUndefined();
  });

  it("keeps a made clip until its shot is made again, and puts another version in", async () => {
    const at = studio(), { ask, shots } = at;
    const { filmId, ids } = await planned(at, FILM);
    const first = await clipOf(at, filmId, ids[2]!, "one"); await clipOf(at, filmId, ids[2]!, "two"); later();
    const changed = await ask("edit_plan", { filmId, shots: [{ shot: 3, seconds: 6 }] });
    expect(changed.note).toBe("Shot 3 has a clip from before this change. Make it again with make_film: step clips, shots [3] and again: true.");
    expect(shotsOf(await ask("get_film", { filmId }))[2].clip).toMatchObject({ state: "ready", assetId: "ast_two", others: [{ jobId: first, assetId: "ast_one" }] });
    expect((await ask("edit_plan", { filmId, shots: [{ shot: 3, take: first }] })).note).toBeUndefined();
    expect((await shots(filmId))[2]!.latestGenerationId).toBe("gen_one");
  });

  it("only reads for an app the person did not allow to start jobs", async () => {
    const at = studio({ deps: { canSpend: () => false } }), { ask, tools } = at, { filmId } = await planned(at, FILM);
    expect((await tools()).map((tool) => tool.name)).toEqual(["list_assets", "get_asset", "get_film", "estimate", "job_status"]);
    expect((await ask("get_film", { filmId })).film.id).toBe(filmId);
    for (const [tool, args] of [["edit_plan", { title: "x" }], ["make_film", { step: "clips" }], ["plan_film", { script: "x" }], ["cancel_job", {}]] as const) expect((await ask(tool, { ...args, filmId, maxUsd: 1, idempotencyKey: "k" })).failed, tool).toMatch(/Paid tools are off/);
  });
});

describe("making a film from another app", () => {
  const FILM: Planned[] = [{ prompt: "Mara stops in the doorway." }, { prompt: "Sol hides the tray." }, { prompt: "The street outside, dawn." }];

  it("asks the price the Planner's screen shows, and never starts above the limit", async () => {
    const at = studio(), { ask, jobs, shots, screenPrice } = at, bare = await planned(at, FILM), start = await picture(at, "ast_start");
    const pictures = await screenPrice({ ...picturesQuote({ count: 3, hasReferences: false }) }), first = stepOf(await ask("get_film", { filmId: bare.filmId }), "pictures");
    expect(pictures).toBeGreaterThan(0); expect(first.price.microUsd).toBe(pictures);
    // A picture with a fault is made once more, so its step may come to twice its price, and that is what the limit must cover.
    expect(first.upTo.microUsd).toBe(pictures * 2);
    const low = await ask("make_film", { filmId: bare.filmId, step: "pictures", maxUsd: pictures / 1e6, idempotencyKey: "low" });
    expect(low.refused).toMatch(/may cost more than maxUsd/); expect(low.maxUsd).toBeCloseTo(pictures * 2 / 1e6, 6);
    const { filmId } = await planned(at, FILM.map((row) => ({ ...row, picture: start }))), film = await ask("get_film", { filmId }), rows = await shots(filmId);
    const clips = await screenPrice({ ...clipsQuote(rows, rows, { hasAudio: true }) });
    expect(clips).toBeGreaterThan(0); expect(stepOf(film, "clips").price.microUsd).toBe(clips);
    expect((await ask("make_film", { filmId, step: "clips", maxUsd: clips / 1e6 - 0.01, idempotencyKey: "low" })).refused).toMatch(/above maxUsd/);
    expect(await jobs()).toHaveLength(0);
    // The price it gave is enough, and one shot costs its part of it.
    const one = await ask("make_film", { filmId, step: "clips", shots: [3], maxUsd: clips / 1e6, idempotencyKey: "one" });
    expect(one.shots).toEqual([3]); expect(one.estimate.lines[0].microUsd).toBeLessThan(clips);
    expect((await jobs("video")).map((job) => (job.payload as VideoPayload).shotId)).toEqual([rows[2]!.id]);
  });

  it("makes what is missing, chosen shots or one scene, waits for what is being made, and stops when told", async () => {
    const at = studio(), { ask, jobs } = at, { filmId, ids } = await planned(at, FILM), limit = { maxUsd: 50 };
    await clipOf(at, filmId, ids[0]!, "one"); await clipOf(at, filmId, ids[1]!, "bad", { message: "It failed.", hint: "Try again." }); later();
    expect((await ask("make_film", { filmId, step: "cut", ...limit, idempotencyKey: "c0" })).failed).toMatch(/Shots 2 and 3 have no clip yet/);
    expect((await ask("make_film", { filmId, step: "clips", shots: [1], ...limit, idempotencyKey: "c1" })).failed).toMatch(/Shot 1 has a clip already\. Send again: true/);
    expect((await ask("make_film", { filmId, step: "clips", shots: [1], scene: 1, ...limit, idempotencyKey: "c2" })).failed).toMatch(/not both/);
    expect((await ask("make_film", { filmId, step: "film", ...limit, idempotencyKey: "c3" })).failed).toMatch(/step must be/);
    const rest = await ask("make_film", { filmId, step: "clips", ...limit, idempotencyKey: "rest" });
    expect(rest.shots).toEqual([2, 3]);
    // While they are made: nothing else starts, and the film says what is being made.
    expect((await ask("make_film", { filmId, step: "clips", shots: [1], again: true, ...limit, idempotencyKey: "c4" })).failed).toMatch(/still making something/);
    const busy = await ask("get_film", { filmId, progress: true });
    expect(busy.state).toBe("working"); expect(busy.working.map((row: any) => row.what)).toContain("the clip of shot 2"); expect(busy.steps).toBeUndefined();
    const waiting = (await jobs("video")).filter((job) => job.status === "queued").length;
    expect(await ask("cancel_job", { filmId })).toEqual({ ok: true, film: filmId, stopped: waiting });
    expect((await jobs("video")).some((job) => job.status === "queued")).toBe(false);
    const again = await ask("make_film", { filmId, step: "clips", shots: [1], again: true, ...limit, idempotencyKey: "c5" });
    expect(again.shots).toEqual([1]); expect(again.failed).toBeUndefined();
  });

  it("says how to make a shot in the middle of a run, and that sound, music and the cut are for the whole film", async () => {
    const at = studio(), { ask } = at, limit = { maxUsd: 50 };
    const { filmId, ids } = await planned(at, [{ prompt: "One." }, { prompt: "Two.", cut: "continue" }, { prompt: "Three.", cut: "continue" }, { prompt: "Four.", cut: "continue" }, { prompt: "Five." }]);
    expect((await ask("make_film", { filmId, step: "clips", shots: [3], ...limit, idempotencyKey: "a" })).failed).toBe("Shot 3 carries on from shot 2, which has no clip yet. Make shot 2 first, or both together.");
    await clipOf(at, filmId, ids[0]!, "one"); await clipOf(at, filmId, ids[3]!, "four"); await clipOf(at, filmId, ids[4]!, "five"); later();
    const film = await ask("get_film", { filmId }), says = "Shot 4 carries on from shot 3, so it is made again with it. Ask for shots 2 to 4 together with again: true, or give shot 4 cut: hard.";
    expect(stepOf(film, "clips")).toMatchObject({ ready: false, waitsFor: says }); expect((await ask("make_film", { filmId, step: "clips", ...limit, idempotencyKey: "b" })).failed).toBe(says);
    for (const step of ["sounds", "music", "cut"]) expect((await ask("make_film", { filmId, step, shots: [1], ...limit, idempotencyKey: step })).failed, step).toBe(`${step} is for the whole film: leave out shots and scene.`);
    expect((await ask("make_film", { filmId, step: "clips", shots: [2, 3, 4], again: true, ...limit, idempotencyKey: "c" })).shots).toEqual([2, 3, 4]);
  });

  it("says why a step cannot be priced, as asking for it would", async () => {
    const at = studio(), { s, ask, as } = at, { filmId } = await planned(at, [{ prompt: "One." }]);
    // What the price needs cannot be had, for a reason with words of its own.
    const no = async () => { throw invalidInput("Veo accepts 4, 6 or 8 seconds.", "Choose a listed duration."); }, stuck = as({ repository: new Proxy(s.repository, { get: (target, prop) => (prop === "getShot" ? no : Reflect.get(target, prop, target)) }) });
    const says = "Veo accepts 4, 6 or 8 seconds. Choose a listed duration.", film = await stuck("get_film", { filmId });
    expect(stepOf(film, "clips")).toMatchObject({ ready: false, waitsFor: says }); expect(stepOf(film, "clips").price).toBeUndefined();
    expect((await stuck("make_film", { filmId, step: "clips", maxUsd: 50, idempotencyKey: "a" })).failed).toBe(says);
    expect(stepOf(await ask("get_film", { filmId }), "clips")).toMatchObject({ ready: true });
  });

  it("joins the cut again once its captions, end card or music are other than the ones on it", async () => {
    const at = studio(), { ask, jobs } = at, { filmId, ids } = await planned(at, [{ prompt: "One." }, { prompt: "Two." }]);
    await picture(at, "ast_bed", "local", "audio");
    for (const [i, id] of ids.entries()) await clipOf(at, filmId, id, `c${i}`);
    later();
    let n = 0;
    const join = async () => { const made = await ask("make_film", { filmId, step: "cut", maxUsd: 0, idempotencyKey: `cut-${++n}` }); expect(made.failed ?? made.refused).toBeUndefined(); await joined(at, `cut${n}`); later(20_000 * n); return (await ask("get_film", { filmId })).cut; };
    expect(await join()).toMatchObject({ state: "ready", assetId: "ast_cut1" });
    // Asked for again as it is, it is the cut there is.
    expect((await ask("make_film", { filmId, step: "cut", maxUsd: 0, idempotencyKey: "same" })).jobs[0].status).toBe("succeeded"); expect(await jobs("stitch")).toHaveLength(1);
    for (const change of [{ endCard: "Open at six" }, { music: "ast_bed" }]) {
      await ask("edit_plan", { filmId, ...change });
      const film = await ask("get_film", { filmId });
      expect(film.cut, JSON.stringify(change)).toMatchObject({ state: "old", notes: [expect.stringMatching(/captions, end card or music changed.*Join it again: it is free/)] }); expect(stepOf(film, "cut")).toMatchObject({ ready: true, price: "free" });
      expect(await join(), JSON.stringify(change)).toMatchObject({ state: "ready", assetId: `ast_cut${n}` });
    }
    // Taken back, a change leaves the cut that was joined before it.
    for (const [change, cut] of [[{ music: "none" }, "ast_cut2"], [{ endCard: "" }, "ast_cut1"]] as const) { await ask("edit_plan", { filmId, ...change }); expect((await ask("get_film", { filmId })).cut).toMatchObject({ state: "ready", assetId: cut }); }
  });

  it("makes HD of the cut it is asked for, whole or some shots, and takes that as a yes to the cut", async () => {
    const at = studio(), { s, ask, jobs } = at, { filmId, ids } = await planned(at, FILM), limit = { maxUsd: 50 };
    for (const [i, id] of ids.entries()) await clipOf(at, filmId, id, `c${i}`);
    later();
    expect((await ask("make_film", { filmId, step: "hd", ...limit, idempotencyKey: "early" })).failed).toMatch(/Join the cut first/);
    const cut = await ask("make_film", { filmId, step: "cut", ...limit, idempotencyKey: "cut" });
    expect(cut.estimate.lines).toEqual([expect.objectContaining({ label: "Join", microUsd: 0 })]);
    const join = await joined(at, "cut"); later(20_000);
    expect(await s.qa.takeApproved(join.jobId, join.sha)).toBe(false);
    const film = await ask("get_film", { filmId });
    expect(film.cut).toMatchObject({ state: "ready", assetId: "ast_cut" }); expect(stepOf(film, "hd").shots).toEqual([1, 2, 3]);
    const hd = await ask("make_film", { filmId, step: "hd", shots: [2], ...limit, idempotencyKey: "hd" });
    expect(hd.shots).toEqual([2]); expect(hd.estimate.lines[0].label).toBe("HD");
    expect(await s.qa.takeApproved(join.jobId, join.sha)).toBe(true);
    expect((await jobs("video")).filter((job) => job.status === "queued").map((job) => [(job.payload as VideoPayload).shotId, (job.payload as VideoPayload).quality])).toEqual([[ids[1], "final"]]);
    expect(await ask("make_film", { filmId, step: "hd", shots: [2], ...limit, idempotencyKey: "hd" })).toMatchObject({ repeated: true });
    expect((await ask("get_film", { filmId, progress: true })).working.map((row: any) => row.what)).toEqual(["the HD clip of shot 2"]);
  });

  it("points a film's own take back to the film, instead of making one outside it", async () => {
    const at = studio(), { ask, jobs } = at, { filmId, ids } = await planned(at, FILM), take = await clipOf(at, filmId, ids[1]!, "one"); later();
    expect((await ask("reshoot", { jobId: take, maxUsd: 5, idempotencyKey: "r" })).failed).toBe(`That is shot 2 of a film. Make it again there: make_film with filmId ${filmId}, step clips, shots [2] and again: true.`);
    expect(await ask("job_status", { id: take })).toMatchObject({ film: filmId, shot: 2, status: "succeeded" });
    // An improved clip comes back as another version of its shot.
    const better = await ask("improve_take", { jobId: take, kind: "cut", startSec: 2, maxUsd: 1, idempotencyKey: "i" });
    expect(better.job.kind).toBe("edit"); expect(await jobs()).toHaveLength(2);
    expect(await ask("job_status", { id: better.job.id })).toMatchObject({ film: filmId, shot: 2 });
  });

  it("says what started when a step stops partway, and gives the same work back when asked again", async () => {
    let n = 0;
    const full = (queue: JobQueue) => new Proxy(queue, { get: (target, prop) => (prop === "enqueue" ? async (input: never) => { if (++n === 2) throw conflict("The library is full.", "Delete something."); return target.enqueue(input); } : Reflect.get(target, prop, target)) });
    const at = studio({ queue: full }), { ask, jobs } = at, { filmId } = await planned(at, FILM.map((row) => ({ ...row, picture: "ast_start" }))); await picture(at, "ast_start");
    const call = { filmId, step: "pictures", again: true, maxUsd: 50, idempotencyKey: "a" }, made = await ask("make_film", call);
    expect(made.jobs).toHaveLength(1); expect(made.note).toBe("Some of this started and the rest did not: The library is full. Delete something.");
    expect((await ask("make_film", call)).jobs.map((job: any) => job.id)).toEqual(made.jobs.map((job: any) => job.id)); expect(await jobs("image")).toHaveLength(1);
  });

  it("makes a run whose every check fails no more often than its limit pays for", async () => {
    const at = studio({ start: true }), { s, ask, settled, jobs } = at, spent = () => s.usage.total("local", {});
    s.settings.set("qa", { ...s.settings.getQa(), autoReshoot: true, maxReshoots: 1 }); await picture(at, "ast_start");
    // The looks have a price here, so that all a clip leads to is counted.
    const eyes = parseRolePick(picksForTier("medium").qaVision)!.id; writeRatesCache(at.dataDir, { [eyes]: { model: eyes, unit: "run", microUsd: 1_000 } });
    const { filmId, ids } = await planned(at, [{ prompt: "One. [qa-fail]", picture: "ast_start" }, { prompt: "Two. [qa-fail]", cut: "continue" }]);
    const step = stepOf(await ask("get_film", { filmId }), "clips");
    expect((await ask("make_film", { filmId, step: "clips", maxUsd: step.upTo.usd, idempotencyKey: "c" })).jobs).toHaveLength(1); await settled(filmId);
    const made = await jobs("video"), of = ids.map((id) => made.filter((job) => (job.payload as VideoPayload).shotId === id).length);
    // Two takes of the first, and three of the one that carries on from it, where counting its retakes afresh came to four.
    expect(of).toEqual([2, 3]); expect(await spent()).toBeGreaterThan(step.price.microUsd * 2); expect(await spent()).toBeLessThanOrEqual(step.upTo.microUsd);
  }, 60_000);

  it("starts nothing where something it makes has no listed price, and leaves out only a check that has none", () => {
    const line = (label: string, microUsd: number | null, later?: true) => ({ label, model: "m", microUsd, ...(later ? { later } : {}) }), quote = (...lines: Array<ReturnType<typeof line>>) => ({ oneTake: null, upTo: null, lines });
    expect(onceThrough(quote(line("Draft · 3 shots", 300), line("QA", null), line("HD · 3 shots", 900, true)))).toBe(300);
    expect(onceThrough(quote(line("HD · 3 shots", 900), line("Edit", null)))).toBeNull();
    expect(onceThrough(quote(line("Draft · 3 shots", null), line("QA", 10)))).toBeNull();
    expect(onceThrough(quote(line("QA", 10)))).toBeNull();
    // The most is the dearest way it may go, and a check whose answer cannot be read is asked once more.
    const clip = quote(line("Draft", 300), line("QA", 10), line("Tags", 1), line("HD", 900, true)), other = quote(line("Draft", 900));
    expect(mostOf({ quote: clip })).toBe(321); expect(mostOf(upToTimes(clip, 3))).toBe(963); expect(mostOf({ quote: clip, most: [[{ times: 2, quote: clip }], [{ times: 1, quote: other }]] })).toBe(900);
    expect(mostOf({ quote: clip, most: [[{ times: 1, quote: quote(line("Draft", null)) }]] })).toBeNull();
  });

  it("leaves a film the person wants to approve until they have", async () => {
    const at = studio(), { s, ask } = at, { filmId } = await planned(at, FILM), project = (await s.repository.getProject(filmId))!;
    await s.repository.saveProject({ ...project, world: { ...project.world, approveFilm: true } });
    expect((await ask("make_film", { filmId, step: "clips", maxUsd: 50, idempotencyKey: "a" })).failed).toMatch(/asked to approve this film/);
    expect(stepOf(await ask("get_film", { filmId }), "clips")).toMatchObject({ ready: false, waitsFor: expect.stringMatching(/approve/) });
  });
});

describe("films from another app, in the online service", () => {
  const FILM: Planned[] = [{ prompt: "Mara stops in the doorway.", lines: [{ who: "MARA", line: "Well?" }] }, { prompt: "Sol hides the tray." }];
  async function service(opts: { capMicroUsd?: number | null; aboveMicroUsd?: number; balance?: McpDeps["balance"]; canSpend?: boolean; deployment?: Deployment } = {}) {
    const clock = new ManualClock(), access = new MemoryMcpAccess(clock);
    const key = await access.createKey("local", { name: "Agent", scopes: ["riff.read", "riff.spend"], dailyCapMicroUsd: opts.capMicroUsd ?? null });
    const caller = (await access.authenticate(key.secret, "https://mcp.example.test/mcp"))!;
    return studio({ deployment: opts.deployment ?? ONLINE, deps: {
      canSpend: () => opts.canSpend ?? true, ...(opts.balance ? { balance: opts.balance } : {}),
      cap: { claim: (k, upTo) => access.claimSpend(caller, k, upTo), release: (k) => access.releaseSpend(caller, k), dailyCapMicroUsd: caller.dailyCapMicroUsd },
      confirm: { secret: new Uint8Array(32).fill(7), aboveMicroUsd: opts.aboveMicroUsd ?? 100_000_000, now: () => clock.now() },
    } });
  }
  const credits = (microUsd: number) => microUsd / MICRO_USD_PER_CREDIT;

  it("prices in credits and names no provider anywhere, the tools' own words included", async () => {
    const at = await service(), { ask, tools } = at, { filmId, ids } = await planned(at, FILM);
    await clipOf(at, filmId, ids[0]!, "one"); await clipOf(at, filmId, ids[1]!, "two"); later();
    const listed = (await tools()).filter((tool) => ["plan_film", "get_film", "edit_plan", "make_film"].includes(tool.name));
    expect(listed).toHaveLength(4); expect(listed.find((tool) => tool.name === "make_film")!.inputSchema.required).toEqual(["filmId", "step", "maxCredits", "idempotencyKey"]);
    const answers = [listed, await ask("get_film", { filmId }), await ask("get_film"), await ask("edit_plan", { filmId, quality: "high" }), await ask("make_film", { filmId, step: "clips", again: true, maxCredits: 5000, idempotencyKey: "a" }), await ask("plan_film", { script: "A fox.", maxCredits: 100, idempotencyKey: "b" }), await ask("estimate", { kind: "plan" })];
    for (const answer of answers) expect(JSON.stringify(answer)).not.toMatch(/\bfal\b|fal-ai|replicate|microUsd|maxUsd|undefined/i);
    expect(answers[4].jobs).toHaveLength(2); expect(answers[4].estimate.lines[0].price.credits).toBeGreaterThan(0); expect(answers[4].estimate.lines[0]).not.toHaveProperty("model");
    // Models are named by the names people pick them by.
    expect(answers[1].film.model).toBe("Wan 3.0");
  });

  it("says that words are too long for a shot's model, and not whose model it is", async () => {
    const at = await service(), { ask } = at, { filmId } = await planned(at, FILM);
    const answer = await ask("edit_plan", { filmId, shots: [{ shot: 1, words: "Mara waits. ".repeat(6_000).trim() }] });
    expect(answer.changed[0].note).toMatch(/Shot 1: about [\d,]+ characters fit on its model and its words are 71,999, so Riff will shorten them\. Take out about [\d,]+ to keep every word\.$/);
    for (const told of [answer, await ask("get_film", { filmId })]) expect(JSON.stringify(told)).not.toMatch(/\bfal\b|fal-ai|replicate/i);
  });

  it("waits for the person above the set price, for that very request, and for no other", async () => {
    const at = await service({ aboveMicroUsd: 200_000 }), { ask, jobs } = at, { filmId } = await planned(at, FILM);
    const call = { filmId, step: "clips", maxCredits: 5000, idempotencyKey: "big" };
    const held = await ask("make_film", call);
    expect(held.needsConfirmation).toMatchObject({ price: { credits: expect.any(Number) }, say: expect.stringMatching(/call make_film again/) }); expect(await jobs()).toHaveLength(0);
    const confirmToken = held.needsConfirmation.confirmToken;
    expect((await ask("make_film", { ...call, shots: [1], confirmToken })).failed).toMatch(/not for this request/);
    expect((await ask("make_film", { ...call, confirmToken })).jobs).toHaveLength(2);
    // A plan is held the same way, and the free cut never is.
    expect((await ask("plan_film", { script: "A fox.", maxCredits: 100, idempotencyKey: "p" })).needsConfirmation).toBeTruthy();
  });

  it("keeps an app inside its daily limit, counting each request once and none under another's key", async () => {
    const price = credits(await (await service()).screenPrice({ kind: "plan", film: true, planReview: true, durationSec: 0 })), room = Math.ceil(price * 1.5 * MICRO_USD_PER_CREDIT);
    const at = await service({ capMicroUsd: room }), { ask, jobs } = at, call = { script: "A fox.", maxCredits: 100, idempotencyKey: "k" };
    expect((await ask("plan_film", call)).film.id).toBeTruthy(); expect((await ask("plan_film", call)).repeated).toBe(true);
    // Other words under the same key are another plan, so they count on their own.
    const over = await ask("plan_film", { ...call, script: "A crow." });
    expect(over.refused).toMatch(/daily limit/); expect(over.spentToday.credits).toBeCloseTo(price, 2); expect(await jobs("plan")).toHaveLength(1);
    expect((await ask("get_film")).films).toHaveLength(1);
  });

  it("starts no step the person's credit cannot see through, and lets free pictures pay for pictures", async () => {
    const left = { availableMicroUsd: 100_000, free: { left: 5, models: ["replicate:bytedance/seedream-4.5"] } };
    const at = await service({ balance: async () => left }), { ask, jobs } = at, { filmId } = await planned(at, FILM);
    const short = await ask("make_film", { filmId, step: "clips", maxCredits: 5000, idempotencyKey: "c" });
    expect(short.refused).toMatch(/credit does not cover/); expect(short.available).toEqual({ credits: 10 }); expect(await jobs()).toHaveLength(0);
    left.availableMicroUsd = 200_000;
    // The pictures of people who have none are pictures too: with three to make and two free, credit pays for all of them. With
    // three free it pays for looking at them, and no more.
    const project = (await at.s.repository.getProject(filmId))!;
    await at.s.repository.saveProject({ ...project, world: { ...project.world, memory: parseMemory({ cast: [{ id: "cast_mara", name: "Mara", kind: "person", description: "60, a baker" }] }) } });
    await at.s.repository.updateShot((await at.shots(filmId))[0]!.id, { specPart: { subjects: [{ castId: "cast_mara", label: "Mara" }] } as never });
    left.free.left = 2; left.availableMicroUsd = 150_000;
    expect((await ask("make_film", { filmId, step: "pictures", maxCredits: 5000, idempotencyKey: "p" })).refused).toMatch(/credit does not cover/);
    left.free.left = 3;
    expect((await ask("make_film", { filmId, step: "pictures", maxCredits: 5000, idempotencyKey: "p" })).jobs.length).toBeGreaterThan(0);
  });

  it("lets free pictures pay for those of the models they are for, beside an edit of a product's own photo", async () => {
    const left = { availableMicroUsd: 0, free: { left: 10, models: [] as string[] } }, at = await service({ balance: async () => left }), { ask, s } = at;
    s.settings.set("modelRoles", { ...picksForTier("medium"), image: "replicate:bytedance/seedream-4.5", imageEdit: "fal:google/nano-banana-2.1/edit" });
    const { filmId, ids } = await planned(at, [{ prompt: "Mara opens the oven." }, { prompt: "The mug alone on the counter." }]), project = (await s.repository.getProject(filmId))!; await picture(at, "ast_mug");
    await s.repository.saveProject({ ...project, world: { ...project.world, memory: parseMemory({ cast: [{ id: "cast_mug", name: "The mug", kind: "product", description: "a red mug", references: [{ source: { type: "asset", id: "ast_mug" }, role: "object", strength: 1 }] }] }) } });
    await s.repository.updateShot(ids[1]!, { specPart: { subjects: [{ castId: "cast_mug", label: "The mug" }] } as never });
    const call = { filmId, step: "pictures", maxCredits: 500, idempotencyKey: "p" }, { lines } = (await ask("make_film", { ...call, maxCredits: 0 })).estimate;
    left.availableMicroUsd = (lines.reduce((sum: number, line: any) => sum + line.price.credits, 0) - 1) * MICRO_USD_PER_CREDIT;
    expect((await ask("make_film", call)).refused).toMatch(/credit does not cover/);
    // The first picture is one a free generation pays for. The edit, and the looks at both, are paid from credit.
    left.free.models = ["replicate:bytedance/seedream-4.5"];
    expect((await ask("make_film", call)).jobs.length).toBeGreaterThan(0);
  });

  it("makes every picture of a film as its person chose, the ones Riff starts by itself included", async () => {
    const mine = { tier: "low", qa: "fast", provider: "replicate" } as const;
    const at = studio({ deployment: ONLINE, queue: (queue) => stampChoices(queue, mine) }), { s, as, settled, jobs } = at;
    // The service's own worker: its queue saves on each job the choices of the job that led to it.
    const { worker } = openRuntime({ stores: { ...s, jobQueue: stampChoices(s.jobQueue) }, dataDir: at.dataDir, clock: systemClock, deployment: ONLINE, start: true });
    open.unshift(() => worker.stop());
    const ask = as({ settings: s.settings.withChoices(mine), canSpend: () => true });
    const { filmId } = await planned(at, [{ prompt: "Mara stops in the doorway of the bakery." }, { prompt: "Mara opens the oven of the bakery." }, { prompt: "Sol runs out of the bakery." }]);
    const step = stepOf(await ask("get_film", { filmId }), "pictures"), made = await ask("make_film", { filmId, step: "pictures", maxCredits: 500, idempotencyKey: "p" });
    // One is made first, and the rest follow it by themselves, so that a scene looks like one place.
    expect(made.jobs.length).toBeLessThan(3);
    await settled(filmId);
    const pictures = (await jobs("image")).map((job) => job.payload as { personChoices?: unknown; model?: string; check?: unknown });
    expect(pictures).toHaveLength(3); expect(new Set(pictures.map((row) => row.model)).size).toBe(1);
    for (const row of pictures) { expect(row.personChoices).toEqual(mine); expect(row.check).toBeUndefined(); }
    expect((await s.usage.total("local", {})) / MICRO_USD_PER_CREDIT).toBeLessThanOrEqual(step.price.credits + 0.01);
  }, 60_000);

  it("takes for each step what it said, HD that is enlarged afterwards included", async () => {
    const at = studio({ start: true, deployment: ONLINE, deps: { canSpend: () => true } }), { s, ask, settled } = at;
    s.settings.set("modelRoles", picksForTier("medium", "fal")); s.settings.set("autoTagNewItems", true);
    const { filmId } = await planned(at, [{ prompt: "The street outside, dawn." }, { prompt: "A van stops.", cut: "continue" }]), spent = async () => (await s.usage.total("local", {})) / MICRO_USD_PER_CREDIT;
    for (const step of ["pictures", "clips", "cut", "hd"]) {
      const next = stepOf(await ask("get_film", { filmId }), step), before = await spent(), price = next.price === "free" ? 0 : next.price.credits;
      const made = await ask("make_film", { filmId, step, maxCredits: next.upTo?.credits ?? price, idempotencyKey: step });
      expect(made.failed ?? made.refused, step).toBeUndefined(); if (step === "hd") expect(made.estimate.lines.map((line: any) => line.label.split(" · ")[0])).toEqual(expect.arrayContaining(["HD", "Upscale"]));
      await settled(filmId);
      // A tag is written a moment after what it is for.
      await vi.waitFor(async () => expect((await s.jobQueue.list({ ownerId: "local", status: ["queued", "running"] }, { limit: 5 })).items).toHaveLength(0), { timeout: 20_000 });
      expect((await spent()) - before, step).toBeCloseTo(price, 1);
    }
    expect((await ask("get_film", { filmId })).cut).toMatchObject({ state: "ready", hd: true });
  }, 90_000);

  it("counts one look at a last frame for each shot carried on with people in it, and takes what it said", async () => {
    const at = studio({ start: true, deployment: ONLINE, deps: { canSpend: () => true } }), { s, ask, settled } = at, KLING = "replicate:kwaivgi/kling-v4.5-preview";
    s.settings.set("modelRoles", { ...picksForTier("medium"), videoPreview: KLING });
    const { filmId, ids } = await planned(at, [{ prompt: "Ivo runs at Mara." }, { prompt: "Ivo throws Mara.", cut: "continue" }, { prompt: "The gate swings shut.", cut: "continue" }]), people = ["Ivo", "Mara"].map((label) => ({ label, action: "" }));
    for (const id of ids.slice(0, 2)) await s.repository.updateShot(id, { specPart: { subjects: people } });
    const spent = async () => (await s.usage.total("local", {})) / MICRO_USD_PER_CREDIT, quoted = async () => { const quote = await ask("make_film", { filmId, step: "clips", maxCredits: 0, idempotencyKey: "ask" }); return { credits: quote.maxCredits, look: quote.estimate.lines.find((line: any) => line.label.startsWith("Checking the last frame")) }; };
    await ask("make_film", { filmId, step: "pictures", maxCredits: stepOf(await ask("get_film", { filmId }), "pictures").upTo?.credits ?? 99, idempotencyKey: "pictures" }); await settled(filmId);
    // Two shots carry on; only one of them has anybody in it.
    const on = await quoted(); expect(on.look).toBeTruthy(); s.settings.set("qa", { ...s.settings.getQa(), pictureCheck: false }); const off = await quoted(); expect(off.look).toBeUndefined(); expect(on.credits).toBeGreaterThan(off.credits); s.settings.set("qa", { ...s.settings.getQa(), pictureCheck: true });
    const next = stepOf(await ask("get_film", { filmId }), "clips"), before = await spent();
    await ask("make_film", { filmId, step: "clips", maxCredits: next.upTo?.credits ?? next.price.credits, idempotencyKey: "clips" }); await settled(filmId);
    await vi.waitFor(async () => expect((await s.jobQueue.list({ ownerId: "local", status: ["queued", "running"] }, { limit: 5 })).items).toHaveLength(0), { timeout: 20_000 });
    expect((await spent()) - before).toBeCloseTo(next.price.credits, 1);
    expect(shotsOf(await ask("get_film", { filmId })).map((shot: any) => shot.clip.state)).toEqual(["ready", "ready", "ready"]);
  }, 90_000);

  it("says what clips cost from their pictures and, where one has none yet, what they cost made now, and takes that", async () => {
    // This model takes a start picture or pictures of people, never both: with no picture to start from, a shot with people goes to another.
    const at = studio({ start: true, deployment: ONLINE, deps: { canSpend: () => true } }), { s, ask, settled, shots, screenPrice } = at;
    s.settings.set("modelRoles", { ...picksForTier("medium"), videoPreview: "replicate:kwaivgi/kling-v4.5-preview" });
    const { filmId, ids } = await planned(at, [{ prompt: "Mara stops in the doorway." }, { prompt: "Mara turns round." }]);
    await ask("make_film", { filmId, step: "pictures", shots: [1], maxCredits: 99, idempotencyKey: "one" }); await settled(filmId);
    const mara = (await shots(filmId))[0]!.startImageAssetId!; expect(mara).toBeTruthy();
    for (const id of ids) await s.repository.updateShot(id, { references: [{ source: { type: "asset", id: mara }, role: "identity", strength: 1 }] });
    const rows = await shots(filmId), clips = clipsQuote(rows, rows, { hasAudio: true }), ahead = credits(await screenPrice(clips)), now = credits(await screenPrice({ ...clips, asItIs: true }));
    const step = stepOf(await ask("get_film", { filmId }), "clips");
    expect(now).toBeGreaterThan(ahead); expect(step.price.credits).toBeCloseTo(ahead, 1); expect(step.withoutPictures.price.credits).toBeCloseTo(now, 1);
    expect(step.note).toMatch(/^Shot 2 has no picture to start from.*made now they cost withoutPictures\.$/);
    const spent = async () => (await s.usage.total("local", {})) / MICRO_USD_PER_CREDIT, before = await spent();
    expect((await ask("make_film", { filmId, step: "clips", maxCredits: step.upTo?.credits ?? step.price.credits, idempotencyKey: "low" })).refused).toBeTruthy();
    const made = await ask("make_film", { filmId, step: "clips", maxCredits: step.withoutPictures.upTo?.credits ?? step.withoutPictures.price.credits, idempotencyKey: "now" });
    expect(made.failed ?? made.refused).toBeUndefined(); await settled(filmId);
    await vi.waitFor(async () => expect((await s.jobQueue.list({ ownerId: "local", status: ["queued", "running"] }, { limit: 5 })).items).toHaveLength(0), { timeout: 20_000 });
    expect((await spent()) - before).toBeCloseTo(now, 1);
    expect(shotsOf(await ask("get_film", { filmId })).map((shot: any) => shot.clip.state)).toEqual(["ready", "ready"]);
  }, 90_000);

  it("counts a plan's looks at the pictures it is given, and says which small checks have no listed price", async () => {
    const at = await service(), { ask } = at, plan = { script: "A mug that never spills.", idempotencyKey: "p", maxCredits: 0 };
    for (const id of ["ast_mug", "ast_shop", "ast_hall", "ast_mara"]) await picture(at, id);
    const looks = async (more: Record<string, unknown>) => { const quote = await ask("plan_film", { ...plan, ...more }), line = quote.estimate.lines.find((row: any) => row.label === "Looking at the pictures"); return { maxCredits: quote.maxCredits, looks: line?.price.credits ?? 0 }; };
    const none = await looks({}), one = await looks({ cast: [{ id: "ast_mug", as: "product" }] }), all = await looks({ cast: [{ id: "ast_mug", as: "product" }, { id: "ast_shop", as: "place" }, { id: "ast_hall", as: "place" }, { id: "ast_mara" }] });
    expect(none.looks).toBe(0); expect(one.looks).toBeGreaterThan(0); expect(all.looks).toBeCloseTo(one.looks * 4, 1); expect(all.maxCredits).toBeCloseTo(none.maxCredits + all.looks, 1);
    // Where the model that looks lists no price, the app is told that this part is not in the price.
    const unpriced = await service({ deployment: { ...ONLINE, checks: { provider: "fal", id: "acme/eyes" } } }), later = unpriced.ask;
    unpriced.s.settings.set("autoTagNewItems", true);
    const { filmId } = await planned(unpriced, FILM), says = /No price is listed for the check of each picture or the tags it gets in the library, so it is not in this price/;
    expect(stepOf(await later("get_film", { filmId }), "pictures").notCounted).toMatch(says); expect((await later("make_film", { filmId, step: "pictures", maxCredits: 0, idempotencyKey: "x" })).notCounted).toMatch(says);
  });

  it("says each tool in few enough words that no app cuts them", async () => {
    // Apps that load a tool's words up front read as few as 2,048 characters of them.
    for (const at of [studio(), await service({ capMicroUsd: 5_000_000 })]) for (const tool of await at.tools()) expect(tool.description.length, tool.name).toBeLessThanOrEqual(2048);
  });

  it("offers no film tool where the Planner is not part of the service", async () => {
    const at = await service({ deployment: { ...ONLINE, tools: { ...ONLINE.tools, planner: "hidden" } } }), names = (await at.tools()).map((tool) => tool.name);
    for (const name of ["plan_film", "get_film", "edit_plan", "make_film"]) { expect(names).not.toContain(name); expect((await at.ask(name, {})).failed).toMatch(/Unknown tool/); }
  });
});
