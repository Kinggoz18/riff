import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseMemory, picksForTier, resolveRole, type NewIdea, type Repository, type Shot } from "@riff/core";
import { createFakeProvider } from "@riff/core/testing";
import { nodeSha256 } from "../hash.js";
import { openLocal } from "../runtime.js";
import { createPlanHandler } from "../worker/handlers/plan.js";
import { resetWorkerForTests } from "../worker/loop.js";
import { clearHandlers } from "../worker/registry.js";
import { readFilm } from "./film-read.js";
import { enqueuePlanJob } from "./plan-api.js";
import { addPlannerShot, renamePlannerProject } from "./shot-authoring.js";

/** A film planned again from another idea, or from its own, by the real handler on a stand-in planner. */

const dirs: string[] = [], open: Array<() => void> = [];
afterEach(() => { for (const close of open.splice(0)) close(); resetWorkerForTests(); clearHandlers(); for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const OLD = "A bakery before dawn.", NEW = "A lighthouse keeper finds a door in the sea.";
const PLAN = JSON.stringify({
  story: "The sea gives up a door.", scene: null,
  characters: [{ name: "Ines", look: "50s, a yellow raincoat, grey plait" }],
  shots: [1, 2, 3].map((n) => ({ prompt: `Ines walks to the door, step ${n}.`, durationSec: 5, cut: "hard", mood: "quiet", lighting: "dusk", people: ["Ines"] })),
});

type Bench = ReturnType<typeof bench>;
/** `during` runs while the planner is answering; `reply` is what it answers, or an error it ends in. */
function bench(opts: { reply?: string | Error; during?: (at: Bench) => Promise<unknown>; repository?: (repository: Repository) => Repository } = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), "riff-another-idea-")); dirs.push(dataDir);
  mkdirSync(join(dataDir, "files")); mkdirSync(join(dataDir, "tmp")); writeFileSync(join(dataDir, "secret.key"), randomBytes(32));
  const s = openLocal({ dataDir, start: false }); open.push(() => s.db.close());
  s.secrets.set("fal", Buffer.from("fake-token")); s.secrets.set("replicate", Buffer.from("fake-token"));
  const roles = picksForTier("medium"); s.settings.set("modelRoles", roles); s.settings.set("autoTagNewItems", false);
  const repository = opts.repository?.(s.repository) ?? s.repository, prompts: string[] = [];
  let asked = 0;
  const plan = createPlanHandler(() => ({
    sleep: async () => undefined, queue: s.jobQueue, settings: s.settings, secrets: s.secrets, storage: s.getStorage(), artifacts: s.getArtifacts(), repository,
    usage: s.usage, ledger: s.ledger, log: s.log, dataDir, clock: { now: () => Date.now() }, hash: nodeSha256,
    clientFor: ({ role }) => {
      const pick = resolveRole(roles, role), client = createFakeProvider({ kind: pick.provider === "fal" ? "fal" : "replicate" });
      const submit = client.submit.bind(client), get = client.getPrediction.bind(client);
      client.submit = async (req, signal) => { prompts.push(String((req.input as { prompt?: unknown }).prompt ?? "")); return submit(req, signal); };
      client.getPrediction = async (...args) => {
        if (asked++ === 0) await opts.during?.(at);
        if (opts.reply instanceof Error) throw opts.reply;
        const got = await get(...args); return got.status === "succeeded" ? { ...got, output: opts.reply ?? PLAN } : got;
      };
      return { client, pick };
    },
  }));
  const ask = (projectId: string, body: { short: string; newIdea?: NewIdea; replace?: boolean; format?: string }) => enqueuePlanJob({
    ownerId: "local", body: { projectId, groupId: "group_1", ...body }, queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository, hash: nodeSha256,
  });
  const run = async () => {
    const claimed = (await s.jobQueue.claim({ kinds: ["plan"] }))!;
    const ctx = { queue: s.jobQueue, heartbeat: (update?: Parameters<typeof s.jobQueue.heartbeat>[2]) => s.jobQueue.heartbeat(claimed.id, claimed.claimToken, update) };
    try { const result = await plan(claimed, ctx, new AbortController().signal); await s.jobQueue.complete(claimed.id, claimed.claimToken, result); return result as { shotCount: number }; }
    catch (error) { await s.jobQueue.fail(claimed.id, claimed.claimToken, { code: "provider", message: String((error as Error).message), hint: "" } as never); throw error; }
  };
  const film = async (id: string) => ({ project: (await s.repository.getProject(id))!, shots: (await s.repository.listShots(id, { limit: 50 })).items });
  const at = { s, dataDir, ask, run, film, prompts };
  return at;
}

const person = (name: string, extra: object = {}) => ({ id: `cast_${name.toLowerCase()}`, name, kind: "person", description: `${name} in an apron`, references: [], ...extra });
/** A film of the old idea: two shots, the first with a clip, somebody its plan made up and somebody the person added. */
async function planned({ s }: Bench, title = "The bakery") {
  const shot = await addPlannerShot({ ownerId: "local", repository: s.repository, prompt: "Mara opens the oven." }), projectId = shot.projectId, now = new Date().toISOString();
  await addPlannerShot({ ownerId: "local", projectId, atIndex: 1, repository: s.repository, prompt: "Smoke fills the shop." });
  await s.repository.saveGeneration({ id: "gen_1", ownerId: "local", kind: "video", prompt: "", model: "fake", params: {}, references: [], jobId: "job_1", outputAssetId: null, seed: null, createdAt: now });
  await s.repository.updateShot(shot.id, { latestGenerationId: "gen_1" });
  const project = (await s.repository.getProject(projectId))!;
  await s.repository.saveProject({ ...project, title, world: { ...project.world, logline: OLD, story: "Bread burns.", keptJoins: [`${shot.id}:gen_1`], memory: parseMemory({ cast: [person("Mara", { by: "plan" }), person("Ada")] }) } });
  return projectId;
}
const names = (project: { world: { memory?: { cast: Array<{ name: string }> } } }) => project.world.memory!.cast.map((item) => item.name);

describe("a film planned again from another idea", () => {
  it("stays as it was, word for word, until the new plan is ready, then is the new one whole", async () => {
    let before = "", during = "", id = "";
    const at = bench({ during: async (self) => { during = JSON.stringify(await self.film(id)); } });
    id = await planned(at); before = JSON.stringify(await at.film(id));
    await at.ask(id, { short: NEW, newIdea: { title: "The door", aspectRatio: "9:16" } });
    expect(JSON.stringify(await at.film(id))).toBe(before);
    await at.run();
    expect(during).toBe(before);
    const { project, shots } = await at.film(id);
    expect(shots.map((shot) => [shot.index, shot.title, shot.latestGenerationId])).toEqual([[0, "Shot 1", null], [1, "Shot 2", null], [2, "Shot 3", null]]);
    expect(shots.every((shot) => shot.prompt.includes("Ines"))).toBe(true);
    expect(project).toMatchObject({ title: "The door", aspectRatio: "9:16", world: { logline: NEW, story: "The sea gives up a door." } });
    expect(project.world).not.toHaveProperty("keptJoins");
    // Whoever the last plan made up has gone with it, and was never told to the planner; the person's own stay.
    expect(names(project)).toEqual(["Ada", "Ines"]); expect(at.prompts.join("\n")).not.toContain("Mara"); expect(at.prompts[0]).toContain("Ada");
  });

  it.each([["the planner fails", new Error("The planner did not answer.")], ["the answer cannot be read", "nothing to plan"]])("stays as it was when %s", async (_why, reply) => {
    const at = bench({ reply }), id = await planned(at), before = JSON.stringify(await at.film(id));
    await at.ask(id, { short: NEW, newIdea: {} });
    await expect(at.run()).rejects.toThrow();
    expect(JSON.stringify(await at.film(id))).toBe(before);
  });

  it("stays as it was when one of the new shots cannot be written", async () => {
    let written = 0;
    const at = bench({ repository: (repository) => new Proxy(repository, { get: (target, prop) => {
      const value = Reflect.get(target, prop, target) as unknown;
      if (prop === "insertShot") return async (shot: Shot) => { if (++written === 3) throw new Error("The disk is full."); return target.insertShot(shot); };
      return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    } }) });
    const id = await planned(at), before = JSON.stringify(await at.film(id));
    await at.ask(id, { short: NEW, newIdea: {} });
    await expect(at.run()).rejects.toThrow("The disk is full.");
    expect(JSON.stringify(await at.film(id))).toBe(before);
  });

  it("stays as it was when the plan is stopped before its turn comes", async () => {
    const at = bench(), id = await planned(at), before = JSON.stringify(await at.film(id));
    const job = await at.ask(id, { short: NEW, newIdea: {} });
    // Pressed twice, it is one plan.
    expect((await at.ask(id, { short: NEW, newIdea: {} })).id).toBe(job.id);
    await at.s.jobQueue.cancel(job.id);
    expect(JSON.stringify(await at.film(id))).toBe(before);
    expect((await at.ask(id, { short: NEW, newIdea: {} })).id).not.toBe(job.id);
  });

  it("keeps what the person changed of the film while it was being planned", async () => {
    let id = "";
    const at = bench({ during: async ({ s }) => {
      await renamePlannerProject({ ownerId: "local", projectId: id, title: "My film", repository: s.repository });
      const now = (await s.repository.getProject(id))!;
      await s.repository.saveProject({ ...now, aspectRatio: "1:1", aspectSource: "user", world: { ...now.world, sound: { talking: "model", music: null, narratorVoiceId: "", captions: true }, memory: parseMemory({ ...now.world.memory, cast: [...now.world.memory!.cast, person("Bo")] }) } });
    } });
    id = await planned(at, "Untitled 1");
    // A film with a name Riff gave it, of a kind made upright: both are set by the new idea, unless the person chose since.
    await at.ask(id, { short: NEW, newIdea: {}, format: "influencer" }); await at.run();
    const { project } = await at.film(id);
    expect(project).toMatchObject({ title: "My film", aspectRatio: "1:1", world: { logline: NEW, sound: { captions: true } } });
    expect(names(project)).toEqual(["Ada", "Bo", "Ines"]);
  });

  it("is not brought back when it was deleted while it was being planned", async () => {
    let id = "";
    const at = bench({ during: ({ s }) => s.repository.deleteProject(id) });
    id = await planned(at); await at.ask(id, { short: NEW, newIdea: {} });
    await expect(at.run()).rejects.toThrow("The project was not found.");
    expect(await at.s.repository.getProject(id)).toBeNull();
  });
});

describe("a film planned again from its own idea", () => {
  it("keeps its people and the shots that have a clip, and what changed meanwhile", async () => {
    let id = "";
    const at = bench({ during: ({ s }) => renamePlannerProject({ ownerId: "local", projectId: id, title: "My film", repository: s.repository }) });
    id = await planned(at); const [clip] = (await at.film(id)).shots;
    await at.ask(id, { short: OLD, replace: true }); await at.run();
    const { project, shots } = await at.film(id);
    expect(shots.map((shot) => [shot.index, shot.title])).toEqual([[0, clip!.title], [1, "Shot 2"], [2, "Shot 3"], [3, "Shot 4"]]); expect(shots[0]!.id).toBe(clip!.id);
    expect(project.title).toBe("My film"); expect(names(project)).toEqual(["Mara", "Ada", "Ines"]);
  });
});

describe("a look at a film whose plan lands meanwhile", () => {
  it("never shows the plan as done beside the shots it took the place of, and never puts the last plan's words back", async () => {
    const at = bench(), id = await planned(at), { s } = at, opened = (await s.repository.getProject(id))!;
    await at.ask(id, { short: NEW, newIdea: {} });
    // The look has begun, on the film as it was; by the time it has read the work, the plan is in.
    const env = { ownerId: "local", repository: s.repository, queue: s.jobQueue, settings: s.settings, secrets: s.secrets, getStorage: s.getStorage, dataDir: at.dataDir, usage: s.usage, ledger: s.ledger, qa: s.qa };
    await at.run();
    const film = await readFilm(env as never, opened, [opened]);
    expect(film.jobs[0]).toMatchObject({ kind: "plan", status: "succeeded" });
    expect(film.shots).toHaveLength(3); expect(film.project.world.logline).toBe(NEW);
    expect((await at.film(id)).project.world).toMatchObject({ logline: NEW, story: "The sea gives up a door." });
  });
});
