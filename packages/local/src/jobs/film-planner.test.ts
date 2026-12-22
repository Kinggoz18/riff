import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ACTIVE_PROVIDER_KEY, FILM_CALL_BOUND, LOCAL, ONLINE, picksForTier, type Deployment, type ImagePayload, type ModelRole, type PlanPayload, type QualityTier } from "@riff/core";
import { createFakeProvider, fakeStillBytes } from "@riff/core/testing";
import { nodeSha256 } from "../hash.js";
import { openLocal } from "../runtime.js";
import { estimateFromQuery } from "../usage/estimate-job.js";
import { createPlanHandler } from "../worker/handlers/plan.js";
import { resetWorkerForTests } from "../worker/loop.js";
import { clearHandlers } from "../worker/registry.js";
import { enqueuePromptImprove } from "./improve-api.js";
import { enqueuePlanJob } from "./plan-api.js";
import { alternateImagePick, enqueueShotPictureModels } from "./shot-pictures.js";
import { addPlannerShot } from "./shot-authoring.js";
import { forgetRoutes, routeShot } from "./shot-route.js";

/**
 * What a service that chooses the models changes about a film: one planner for every film, and pictures and clips only on the
 * models it lists. The free app keeps the person's own picks throughout.
 */
const SOL = "replicate:openai/gpt-5.6-sol";
const WAN = "fal:alibaba/wan-3.0/reference-to-video";
const KLING = "fal:fal-ai/kling-video/o3/standard/reference-to-video";

type ModelRoles = Record<ModelRole, string>;
const dirs: string[] = [];
afterEach(() => { resetWorkerForTests(); clearHandlers(); forgetRoutes(); for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function open(deployment: Deployment, keys: ReadonlyArray<"fal" | "replicate"> = ["fal", "replicate"]) {
  const dataDir = mkdtempSync(join(tmpdir(), "riff-film-planner-")); dirs.push(dataDir);
  mkdirSync(join(dataDir, "files")); mkdirSync(join(dataDir, "tmp")); writeFileSync(join(dataDir, "secret.key"), randomBytes(32));
  const s = openLocal({ dataDir, start: false, deployment });
  for (const kind of keys) s.secrets.set(kind, Buffer.from("fake-token"));
  s.settings.set("autoTagNewItems", false);
  const deps = { queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, hash: nodeSha256 };
  return { s, dataDir, deps };
}

describe("the planner a film is made with", () => {
  it("follows the level in the free app, whatever a person picked", () => {
    const { s } = open(LOCAL);
    s.settings.set("modelRoles", { ...picksForTier("medium"), planner: "replicate:anthropic/claude-4.5-sonnet" });
    expect(s.settings.getFilmRoles()).toEqual(s.settings.getModelRoles());
    expect(s.settings.getFilmRoles().planner).toBe("replicate:anthropic/claude-4.5-sonnet");
    s.db.close();
  });

  it("is one model online, at every level and whichever provider the service runs on; the other roles keep the level's", () => {
    const { s } = open(ONLINE);
    for (const provider of ["fal", "replicate"] as const) {
      s.settings.set(ACTIVE_PROVIDER_KEY, provider);
      for (const tier of ["low", "medium", "high"] as QualityTier[]) {
        s.settings.set("modelRoles", picksForTier(tier, provider));
        const film = s.settings.getFilmRoles();
        expect(film.planner, `${provider} ${tier}`).toBe(SOL);
        expect({ ...film, planner: "" }).toEqual({ ...s.settings.getModelRoles(), planner: "" });
      }
    }
    s.db.close();
  });

  /** Runs the queued plan job with the fake planner and says which model it was sent to, and what was set aside for each call. */
  async function runsOn(services: ReturnType<typeof open>): Promise<{ model: string; held: Array<number | null | undefined> }> {
    const { s, dataDir } = services;
    const asked: ModelRoles[] = [], held: Array<number | null | undefined> = [];
    const reserve = s.ledger.reserve.bind(s.ledger);
    s.ledger.reserve = (input) => { held.push(input.upToMicroUsd); return reserve(input); };
    const handler = createPlanHandler(() => ({
      sleep: async () => undefined, queue: s.jobQueue, settings: s.settings, secrets: s.secrets, storage: s.getStorage(), artifacts: s.getArtifacts(), repository: s.repository,
      usage: s.usage, ledger: s.ledger, log: s.log, dataDir, clock: { now: () => Date.now() }, hash: nodeSha256,
      clientFor: ({ roles }: { roles: ModelRoles }) => {
        asked.push(roles);
        const [provider, ...id] = roles.planner.split(":");
        return { pick: { provider: provider as "fal" | "replicate", id: id.join(":"), version: null }, client: createFakeProvider({ kind: provider as "fal" | "replicate" }) };
      },
    }) as never);
    const claimed = (await s.jobQueue.claim({ kinds: ["plan"] }))!;
    await handler(claimed, { queue: s.jobQueue, heartbeat: (update) => s.jobQueue.heartbeat(claimed.id, claimed.claimToken, update) }, new AbortController().signal).catch(() => undefined);
    s.db.close();
    return { model: asked[0]!.planner, held };
  }

  it("writes the film's plan and improves its shots online, while Improve in Create stays on the level's own", async () => {
    const level = "fal:fal-ai/any-llm:deepseek/deepseek-v3.1-terminus";
    const online = () => {
      const services = open(ONLINE);
      services.s.settings.set(ACTIVE_PROVIDER_KEY, "fal");
      services.s.settings.set("modelRoles", { ...picksForTier("medium", "fal"), planner: level });
      return services;
    };
    const plan = online();
    const job = await enqueuePlanJob({ ownerId: "local", body: { short: "[plan] A paper boat crosses a rainy city.", groupId: "group_FILM" }, ...plan.deps });
    expect((job.payload as PlanPayload).mode).toBeUndefined();
    const planned = await runsOn(plan);
    expect(planned.model).toBe(SOL);

    const shot = online();
    const made = await addPlannerShot({ ownerId: "local", repository: shot.s.repository, prompt: "A paper boat turns in the gutter." });
    await enqueuePromptImprove({ ...shot.deps, ownerId: "local", projectId: made.projectId, groupId: "group_FILM", prompt: "A paper boat turns in the gutter.", modelId: null, media: "video", shotId: made.id });
    const improved = await runsOn(shot);
    expect(improved.model).toBe(SOL);
    // Writing a film sets aside what the page prices it at, a long call's worth; one shot's words are a short call.
    const cost = (bound: { input: number; output: number }) => 2 * bound.input + 10 * bound.output;
    expect(planned.held.length).toBeGreaterThan(0);
    expect(new Set(planned.held)).toEqual(new Set([cost(FILM_CALL_BOUND.write)]));
    expect(improved.held[0]).toBeGreaterThan(0);
    expect(improved.held[0]).toBeLessThan(cost(FILM_CALL_BOUND.write) / 2);

    const create = online();
    const other = await addPlannerShot({ ownerId: "local", repository: create.s.repository, prompt: "Anything." });
    await enqueuePromptImprove({ ...create.deps, ownerId: "local", projectId: other.projectId, groupId: "group_CREATE", prompt: "A paper boat in the rain.", modelId: null, media: "video" });
    expect((await runsOn(create)).model).toBe(level);
  });

  it("is what a plan is priced on, where the page says it is a film's", async () => {
    const { s, dataDir } = open(ONLINE);
    s.settings.set(ACTIVE_PROVIDER_KEY, "fal");
    s.settings.set("modelRoles", { ...picksForTier("medium", "fal"), planner: "fal:fal-ai/any-llm:deepseek/deepseek-v3.1-terminus" });
    const query = { kind: "plan", durationSec: 5, shots: 1, count: 1, packs: 1, motionGuide: "fast", upscale: false, missing: false };
    const film = await estimateFromQuery({ dataDir, settings: s.settings, query: { ...query, film: true } });
    const other = await estimateFromQuery({ dataDir, settings: s.settings, query });
    expect(film.lines[0]!.model).toBe("openai/gpt-5.6-sol");
    expect(film.oneTake).toBeGreaterThan(0);
    expect(other.lines[0]!.model).not.toBe("openai/gpt-5.6-sol");
    s.db.close();
  });

  it("needs only its own provider's key, not the active provider's", async () => {
    const { s, deps } = open(ONLINE, ["replicate"]);
    s.settings.set(ACTIVE_PROVIDER_KEY, "fal");
    s.settings.set("modelRoles", picksForTier("medium", "fal"));
    await expect(enqueuePlanJob({ ownerId: "local", body: { short: "A paper boat crosses a rainy city.", groupId: "group_FILM" }, ...deps })).resolves.toMatchObject({ kind: "plan" });
    s.db.close();
  });
});

describe("a film's pictures and clips where a service lists the models", () => {
  /** The service's list, set the way its admin's list reaches a job. */
  const listed = (services: ReturnType<typeof open>, roles: Record<string, string[]>) => services.s.settings.set("modelRoster", { roles, cutout: {} });

  async function pictured(services: ReturnType<typeof open>) {
    const { s } = services;
    const bytes = fakeStillBytes(); const key = "assets/local/ast_start/original.png";
    await s.getStorage().put(key, (async function* () { yield bytes; })(), { contentType: "image/png" });
    await s.repository.saveAsset({ id: "ast_start", ownerId: "local", kind: "image", source: "upload", storageKey: key, contentType: "image/png", bytes: bytes.length, width: 64, height: 64, durationSec: null, posterKey: null, createdAt: new Date().toISOString() });
    return { startFrame: true, references: [], durationSec: 5 };
  }
  const env = ({ s, dataDir }: ReturnType<typeof open>) => ({ settings: s.settings, secrets: s.secrets, repository: s.repository, storage: s.getStorage(), dataDir, ownerId: "local" });

  it("a shot its model cannot make goes to another on the list, and to none that is not", async () => {
    const services = open(ONLINE);
    services.s.settings.set(ACTIVE_PROVIDER_KEY, "fal");
    services.s.settings.set("modelRoles", { ...picksForTier("medium", "fal"), videoPreview: WAN });
    const need = await pictured(services);
    listed(services, { videoPreview: [WAN, KLING] });
    const route = await routeShot(env(services), need);
    expect(route.model).toBe(KLING);
    expect(route.problem ?? null).toBeNull();
    forgetRoutes();
    listed(services, { videoPreview: [WAN] });
    const refused = await routeShot(env(services), need);
    // Refused before anything is made, in words that name no provider and no setting the service keeps to itself.
    expect(refused.problem).toBeTruthy();
    expect(refused.problem!.fix).toBe("Choose another model, or change what goes with it.");
    expect(JSON.stringify(refused.problem)).not.toMatch(/\bfal\b|replicate|Settings|key/i);
    services.s.db.close();
  }, 60_000);

  it("says why a shot is on another model only to someone who picked the first one", async () => {
    for (const [deployment, says] of [[LOCAL, true], [ONLINE, false]] as const) {
      const services = open(deployment);
      if (deployment === ONLINE) services.s.settings.set(ACTIVE_PROVIDER_KEY, "fal");
      services.s.settings.set("modelRoles", { ...picksForTier("medium", "fal"), videoPreview: WAN });
      listed(services, { videoPreview: [WAN, KLING] });
      const route = await routeShot(env(services), await pictured(services));
      expect(route.model, deployment.name).toBe(KLING);
      expect(Boolean(route.reason), deployment.name).toBe(says);
      services.s.db.close();
      forgetRoutes();
    }
  }, 60_000);

  it("Try 2 models takes its second model from the list", async () => {
    const services = open(ONLINE);
    services.s.settings.set(ACTIVE_PROVIDER_KEY, "fal");
    const [first, second] = ["fal:alibaba/qwen-image-3/text-to-image", "fal:google/nano-banana-2.1/edit"] as const;
    services.s.settings.set("modelRoles", { ...picksForTier("medium", "fal"), image: first });
    listed(services, { image: [first, second] });
    const shot = await addPlannerShot({ ownerId: "local", repository: services.s.repository, prompt: "A lighthouse at dusk" });
    const jobs = await enqueueShotPictureModels({ ...services.deps, ownerId: "local", groupId: "group_two", shotId: shot.id });
    expect(new Set(jobs.map((job) => `fal:${(job.payload as ImagePayload).model}`))).toEqual(new Set([first, second]));
    const roster = services.s.settings.getModelRoster();
    expect(alternateImagePick(first, roster)).toBe(second);
    expect(alternateImagePick(second, roster)).toBe(first);
    // One picture model on the list: said plainly, with something the person can do.
    listed(services, { image: [first] });
    await expect(enqueueShotPictureModels({ ...services.deps, ownerId: "local", groupId: "group_two", shotId: shot.id })).rejects.toMatchObject({ message: "No second image model is available.", hint: "Make another picture instead." });
    services.s.db.close();
  });
});
