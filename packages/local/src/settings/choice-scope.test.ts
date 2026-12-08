import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CHOICE_DEFAULTS_KEY, JOB_CHOICES_KEY, ONLINE, picksForTier, type SettingsBackend } from "@riff/core";
import { openLocal } from "../runtime.js";
import { runWithChoices, scopedChoices, stampChoices } from "./choice-scope.js";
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
