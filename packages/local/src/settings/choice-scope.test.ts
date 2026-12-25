import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { CHOICE_DEFAULTS_KEY, JOB_CHOICES_KEY, ONLINE, jobChoicesOf, picksForTier, type SettingsBackend } from "@riff/core";
import { openLocal } from "../runtime.js";
import { runWithChoices, scopedChoices, setActiveProvider, stampChoices, watchActiveProvider } from "./choice-scope.js";
import { assetLink, inputLinkTtlSec } from "../worker/handlers/input-urls.js";
import { readPersonChoices } from "./person-choices.js";
import { SettingsStore } from "./settings-store.js";
import { SettingsPreferences } from "./preferences.js";

class MemoryBackend implements SettingsBackend {
  readonly values = new Map<string, unknown>();
  get(key: string): unknown { return this.values.get(key) ?? null; }
  set(key: string, value: unknown): void { this.values.set(key, value); }
}

function tmp(): string {
  const dir = mkdtempSync(join(tmpdir(), "riff-choices-"));
  mkdirSync(join(dir, "files"), { recursive: true });
  mkdirSync(join(dir, "tmp"), { recursive: true });
  writeFileSync(join(dir, "secret.key"), randomBytes(32));
  return dir;
}

describe("a person's choices over the shared settings", () => {
  it("leaves the settings as saved for a store with no choices (the free app)", () => {
    const backend = new MemoryBackend();
    backend.set("modelRoles", picksForTier("high"));
    const settings = new SettingsStore(backend);
    expect(settings.getModelRoles().image).toBe(picksForTier("high").image);
    expect(settings.activeChoices()).toBeNull();
  });

  it("gives each role the level's pick only where the service's roster lists it", () => {
    const backend = new MemoryBackend();
    const low = picksForTier("low");
    const service = { ...picksForTier("medium"), image: "replicate:service/own-image" };
    backend.set("modelRoles", service);
    // The roster lists the low pick for video, and only the service's own model for image.
    backend.set("modelRoster", { roles: { videoPreview: [service.videoPreview, low.videoPreview], image: ["replicate:service/own-image"] } });
    const settings = new SettingsStore(backend, ONLINE).withChoices({ tier: "low", qa: "fast" });
    const roles = settings.getModelRoles();
    expect(roles.videoPreview).toBe(low.videoPreview);
    expect(roles.image).toBe("replicate:service/own-image");
    // A role the roster leaves out keeps the service's pick.
    expect(roles.music).toBe(service.music);
  });

  it("turns every check on for Careful and off for Fast, keeping the service's other values", () => {
    const backend = new MemoryBackend();
    backend.set("qa", { floor: 80, maxReshoots: 1, draftTakes: 2, pictureCheck: true, planReview: true });
    const base = new SettingsStore(backend, ONLINE);
    const fast = base.withChoices({ tier: "medium", qa: "fast" }).getQa();
    expect([fast.pictureCheck, fast.planReview, fast.checkEveryDraft, fast.planInPasses, fast.gateMotion, fast.measureFixes]).toEqual([false, false, false, false, false, false]);
    expect([fast.floor, fast.maxReshoots, fast.draftTakes, fast.trimDeadTime]).toEqual([80, 1, 2, true]);
    const careful = base.withChoices({ tier: "medium", qa: "careful" });
    const qa = careful.getQa();
    expect([qa.pictureCheck, qa.planReview, qa.checkEveryDraft, qa.planInPasses, qa.gateMotion, qa.measureFixes]).toEqual([true, true, true, true, true, true]);
    expect(careful.getRecast().autoRetry).toBe(true);
    expect(base.withChoices({ tier: "medium", qa: "fast" }).getRecast().autoRetry).toBe(false);
    // The shared store itself is unchanged.
    expect(base.getQa().pictureCheck).toBe(true);
    expect(base.getQa().checkEveryDraft).toBe(true);
  });

  it("reads a job's choices inside it, so every store in the worker follows them, and only there", async () => {
    const backend = new MemoryBackend();
    const settings = new SettingsStore(backend, ONLINE);
    expect(scopedChoices()).toBeNull();
    const seen = await runWithChoices({ tier: "high", qa: "careful" }, async () => {
      await new Promise((done) => setTimeout(done, 1));
      return { choices: scopedChoices(), check: settings.getQa().pictureCheck, image: settings.getModelRoles().image };
    });
    expect(seen).toEqual({ choices: { tier: "high", qa: "careful" }, check: true, image: picksForTier("high").image });
    expect(settings.getQa().pictureCheck).toBe(DEFAULT_PICTURE_CHECK);
  });

  it("saves the choices on every job queued, from the request or from the job running", async () => {
    const s = openLocal({ dataDir: tmp(), start: false });
    try {
      const queue = stampChoices(s.jobQueue, { tier: "low", qa: "careful" });
      const job = await queue.enqueue({ ownerId: "u1", kind: "tag", payload: { assetId: "a1" } });
      expect((job.payload as Record<string, unknown>)[JOB_CHOICES_KEY]).toEqual({ tier: "low", qa: "careful" });
      const fromScope = stampChoices(s.jobQueue);
      const child = await runWithChoices({ tier: "high", qa: "fast" }, () => fromScope.enqueue({ ownerId: "u1", kind: "tag", payload: { assetId: "a2" } }));
      expect((child.payload as Record<string, unknown>)[JOB_CHOICES_KEY]).toEqual({ tier: "high", qa: "fast" });
      const plain = await fromScope.enqueue({ ownerId: "u1", kind: "tag", payload: { assetId: "a3" } });
      expect((plain.payload as Record<string, unknown>)[JOB_CHOICES_KEY]).toBeUndefined();
      // Everything else on the queue still works through it.
      expect((await queue.get(job.id))?.id).toBe(job.id);
    } finally { s.db.close(); }
  });

  it("reads a person's saved choices, else the admin's defaults, with Careful off meaning Fast", async () => {
    const backend = new MemoryBackend();
    const settings = new SettingsStore(backend, ONLINE);
    const prefs = new SettingsPreferences(new MemoryBackend());
    expect(await readPersonChoices(prefs, settings, "u1")).toEqual({ tier: "medium", qa: "fast" });
    backend.set(CHOICE_DEFAULTS_KEY, { tier: "high", qa: "careful", carefulOffered: true });
    expect(await readPersonChoices(prefs, settings, "u1")).toEqual({ tier: "high", qa: "careful" });
    await prefs.set("u1", "modelTier", "low");
    expect(await readPersonChoices(prefs, settings, "u1")).toEqual({ tier: "low", qa: "careful" });
    expect(await readPersonChoices(prefs, settings, "u2")).toEqual({ tier: "high", qa: "careful" });
    backend.set(CHOICE_DEFAULTS_KEY, { tier: "high", qa: "careful", carefulOffered: false });
    expect(await readPersonChoices(prefs, settings, "u1")).toEqual({ tier: "low", qa: "fast" });
  });

  it("prices Careful with its checks and Fast without them", async () => {
    const s = openLocal({ dataDir: tmp(), start: false });
    try {
      const { estimateFromQuery } = await import("../usage/estimate-job.js");
      s.settings.set("modelRoles", picksForTier("medium"));
      s.settings.set("autoTagNewItems", false);
      const query = { kind: "video" as const, durationSec: 4, shots: 1, count: 1, packs: 1, motionGuide: "fast" as const, upscale: false, missing: false };
      const careful = await estimateFromQuery({ dataDir: s.dataDir, settings: s.settings.withChoices({ tier: "medium", qa: "careful" }), query });
      const fast = await estimateFromQuery({ dataDir: s.dataDir, settings: s.settings.withChoices({ tier: "medium", qa: "fast" }), query });
      expect(careful.lines.some((line) => line.label === "QA")).toBe(true);
      expect(fast.lines.some((line) => line.label === "QA")).toBe(false);
    } finally { s.db.close(); }
  });
});

const DEFAULT_PICTURE_CHECK = new SettingsStore(new MemoryBackend()).getQa().pictureCheck;

describe("one active provider in a service", () => {
  const providerOf = (pick: string) => pick.split(":")[0];
  /** The roles that follow the active provider: all but the two that look at pictures and clips, which run on one model (`deployment.checks`). */
  const LOOKS = "replicate:google/gemini-3-pro", WRITES = "replicate:openai/gpt-5.6-sol";
  const following = (roles: Record<string, string>) => Object.entries(roles).filter(([role, pick]) => pick && !["qaVision", "describe", "planner"].includes(role)).map(([, pick]) => pick);

  it("gives every role of a level the active provider's pin, never a mix by role, but for the models that look and write", () => {
    for (const provider of ["fal", "replicate"] as const) {
      for (const tier of ["low", "medium", "high"] as const) {
        const backend = new MemoryBackend();
        backend.set("activeProvider", provider);
        const roles = new SettingsStore(backend, ONLINE).withChoices({ tier, qa: "fast" }).getModelRoles();
        expect(new Set(following(roles).map(providerOf)), `${provider} ${tier}`).toEqual(new Set([provider]));
        expect(roles).toEqual({ ...picksForTier(tier, provider), qaVision: LOOKS, describe: LOOKS, planner: WRITES });
      }
    }
  });

  it("leaves the free app's picks as its keys make them, and refuses an active provider there", () => {
    const backend = new MemoryBackend();
    backend.set("activeProvider", "replicate");
    const free = new SettingsStore(backend);
    expect(free.getActiveProvider()).toBeNull();
    expect(free.getModelRoles()).toEqual(new SettingsStore(new MemoryBackend()).getModelRoles());
    expect(() => free.set("activeProvider", "fal")).toThrow(/keys/);
    expect(() => new SettingsStore(new MemoryBackend(), ONLINE).set("activeProvider", "other")).toThrow();
    // A service with none chosen keeps its saved picks too.
    const unset = new MemoryBackend();
    unset.set("modelRoles", picksForTier("medium"));
    expect(new SettingsStore(unset, ONLINE).getModelRoles()).toEqual(picksForTier("medium"));
  });

  it("reads the active provider's own roster and role picks where the service saved them", () => {
    const backend = new MemoryBackend();
    backend.set("activeProvider", "replicate");
    backend.set("modelRoster", { roles: { image: ["fal:fal/image"] } });
    backend.set("modelRoster:replicate", { roles: { image: ["replicate:acme/image"] } });
    backend.set("modelRoles:replicate", { ...picksForTier("medium", "replicate"), image: "replicate:acme/image" });
    const settings = new SettingsStore(backend, ONLINE);
    expect(settings.getModelRoster()).toEqual({ roles: { image: ["replicate:acme/image"] } });
    expect(settings.getModelRoles().image).toBe("replicate:acme/image");
    // A level whose pin the roster does not list keeps the provider's own pick.
    expect(settings.withChoices({ tier: "high", qa: "fast" }).getModelRoles().image).toBe("replicate:acme/image");
  });

  it("stamps every new job with the provider active when it is queued; a queued job keeps it across a switch", async () => {
    const s = openLocal({ dataDir: tmp(), start: false, deployment: ONLINE });
    try {
      s.settings.set("activeProvider", "fal");
      const prefs = new SettingsPreferences(new MemoryBackend());
      const queue = stampChoices(s.jobQueue, await readPersonChoices(prefs, s.settings, "u1"));
      const queued = await queue.enqueue({ ownerId: "u1", kind: "tag", payload: { assetId: "a1" } });
      expect((queued.payload as Record<string, unknown>)[JOB_CHOICES_KEY]).toEqual({ tier: "medium", qa: "fast", provider: "fal" });
      // The admin switches. New jobs go to Replicate; the queued one still runs on Fal, as its children do.
      expect(setActiveProvider({ settings: s.settings, dataDir: s.dataDir }, "replicate")).toBe("fal");
      const after = stampChoices(s.jobQueue, await readPersonChoices(prefs, s.settings, "u1"));
      const fresh = await after.enqueue({ ownerId: "u1", kind: "tag", payload: { assetId: "a2" } });
      expect(jobChoicesOf(fresh.payload)?.provider).toBe("replicate");
      const stamp = jobChoicesOf((await s.jobQueue.get(queued.id))!.payload);
      expect(stamp?.provider).toBe("fal");
      const inside = await runWithChoices(stamp, async () => {
        const child = await stampChoices(s.jobQueue).enqueue({ ownerId: "u1", kind: "tag", payload: { assetId: "a3" } });
        return { active: s.settings.getActiveProvider(), roles: s.settings.getModelRoles(), child: jobChoicesOf(child.payload)?.provider, link: inputLinkTtlSec() };
      });
      expect(inside.active).toBe("fal");
      expect(new Set(following(inside.roles).map(providerOf))).toEqual(new Set(["fal"]));
      expect(inside.child).toBe("fal");
      expect(inside.link).toBe(600);
      expect(s.settings.getActiveProvider()).toBe("replicate");
    } finally { s.db.close(); }
  });

  it("forgets the old provider's prices when the provider is switched, here or in another process", async () => {
    const s = openLocal({ dataDir: tmp(), start: false, deployment: ONLINE });
    try {
      const cache = join(s.dataDir, "rates-cache.json");
      writeFileSync(cache, JSON.stringify({ version: 2, fetchedAt: new Date().toISOString(), rates: {} }));
      setActiveProvider({ settings: s.settings, dataDir: s.dataDir }, "replicate");
      expect(existsSync(cache)).toBe(false);
      const watch = watchActiveProvider({ settings: s.settings, dataDir: s.dataDir });
      expect(await watch()).toBe(false);
      writeFileSync(cache, "{}");
      // Another process switches back: this one notices on its next round and forgets its prices too.
      s.settings.set("activeProvider", "fal");
      expect(await watch()).toBe(true);
      expect(existsSync(cache)).toBe(false);
      expect(await watch()).toBe(false);
    } finally { s.db.close(); }
  });

  it("gives an input link the lifetime its provider needs: half an hour for Replicate, ten minutes for Fal", async () => {
    expect(inputLinkTtlSec("replicate")).toBe(1800);
    expect(inputLinkTtlSec("fal")).toBe(600);
    expect(inputLinkTtlSec()).toBe(600);
    expect(await runWithChoices({ tier: "low", qa: "fast", provider: "replicate" }, async () => inputLinkTtlSec())).toBe(1800);
    const signed: number[] = [];
    const storage = { kind: "s3", presignGet: async (_key: string, ttl: number) => { signed.push(ttl); return "https://bucket.example/x"; } } as unknown as Parameters<typeof assetLink>[0]["storage"];
    const live = process.env.NODE_ENV;
    vi.stubEnv("VITEST", "false");
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("RIFF_E2E", "");
    vi.stubEnv("RIFF_FAKE_PROVIDER", "");
    try {
      await assetLink({ storage, storageKey: "k", assetId: "a", provider: "replicate" });
      await runWithChoices({ tier: "low", qa: "fast", provider: "replicate" }, () => assetLink({ storage, storageKey: "k", assetId: "a" }));
      await assetLink({ storage, storageKey: "k", assetId: "a", provider: "fal" });
    } finally {
      vi.unstubAllEnvs();
    }
    expect(live).toBe(process.env.NODE_ENV);
    expect(signed).toEqual([1800, 1800, 600]);
  });
});
