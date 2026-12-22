import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync, rmSync, existsSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_BUDGET, DEFAULT_ESTIMATE_SETTINGS, ManualClock } from "@riff/core";
import { MemoryStorage } from "@riff/core/testing";
import { openDatabase } from "../db/database.js";
import { migrate } from "../db/migrate.js";
import { SqliteJobQueue } from "../jobs/sqlite-job-queue.js";
import { SqliteRepository } from "../repository/sqlite-repository.js";
import { billingSecretName, SqliteSecretBox } from "../secrets/secrets.js";
import { applyPresets, dropUnknownPreset, EMPTY_LISTS, testProviderKey } from "./key-test.js";
import { runRetention } from "./retention.js";
import { applySettingsPatch, buildSnapshot } from "./snapshot.js";
import { DEFAULT_ROLES, parseBudget, SettingsStore } from "./settings-store.js";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
  dirs.length = 0;
});

describe("budget", () => {
  it("ignores leftover money caps and uses call counts", () => {
    expect(
      parseBudget({
        perJobMicroUsd: 5_000_000,
        perProjectMicroUsd: 25_000_000,
        perJobCalls: 4,
        perProjectCalls: 10,
        perJobRetries: 1,
        perProjectRetries: 2,
      }),
    ).toEqual({ perJobCalls: 4, perProjectCalls: 10, perJobRetries: 1, perProjectRetries: 2 });
    expect(parseBudget({})).toEqual({ perJobCalls: 20, perProjectCalls: 250, perJobRetries: 3, perProjectRetries: 12 });
    expect(parseBudget({})).toEqual(DEFAULT_BUDGET);
    expect(DEFAULT_ESTIMATE_SETTINGS.perJobCalls).toBe(DEFAULT_BUDGET.perJobCalls);
  });
});

describe("presets", () => {
  it("unknown preset id is dropped", () => {
    expect(dropUnknownPreset("missing-model", new Set(["live/one"]))).toBe("");
    expect(dropUnknownPreset("live/one", new Set(["live/one"]))).toBe("live/one");
    const roles = applyPresets(
      { ...DEFAULT_ROLES },
      {
        ...EMPTY_LISTS,
        videoPreview: [{ id: "live/one", name: "One", price: null, provider: "replicate" }],
      },
    );
    expect(roles.videoPreview).toBe("");
  });

  it("does not fill a role from the other provider", () => {
    const roles = applyPresets(
      { ...DEFAULT_ROLES },
      {
        ...EMPTY_LISTS,
        videoPreview: [{ id: "alibaba/wan-3", name: "Wan", price: null, provider: "replicate" }],
      },
      new Set(["replicate"]),
    );
    expect(roles.videoPreview).toBe("");
  });

  it("fills the default provider pin when that key is connected", () => {
    const roles = applyPresets(
      { ...DEFAULT_ROLES },
      {
        ...EMPTY_LISTS,
        videoPreview: [{ id: "alibaba/wan-3.0/reference-to-video", name: "Wan", price: null, provider: "fal" }],
      },
      new Set(["fal"]),
    );
    expect(roles.videoPreview).toBe("fal:alibaba/wan-3.0/reference-to-video");
  });
});

describe("test-key", () => {
  it("empty key asks to paste one", async () => {
    const result = await testProviderKey("   ", fetch);
    expect(result).toEqual({ ok: false, message: "Paste a key to continue.", hint: "" });
  });

  it("a saved key still cannot make a live call during tests", async () => {
    const calls: string[] = [];
    const fetchFn: typeof fetch = async (input) => {
      calls.push(String(input));
      return new Response(JSON.stringify({ detail: "http://provider.example/fail" }), { status: 401 });
    };
    const result = await testProviderKey("saved-key-value-xxxx", fetchFn);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.modelCount).toBeGreaterThan(0);
    expect(calls).toEqual([]);
  });
});

describe("retention", () => {
  it("retention deletes a finished job and a temp dir and keeps an asset", async () => {
    const dir = mkdtempSync(join(tmpdir(), "riff-ret-"));
    dirs.push(dir);
    mkdirSync(join(dir, "tmp", "oldjob"), { recursive: true });
    writeFileSync(join(dir, "tmp", "oldjob", "x"), "t");
    const db = openDatabase(":memory:");
    migrate(db);
    const clock = new ManualClock();
    const queue = new SqliteJobQueue(db, clock);
    const repository = new SqliteRepository(db);
    const settings = new SettingsStore(db);
    settings.set("retentionDays", 14);
    const job = await queue.enqueue({ ownerId: "local", kind: "video", payload: { n: 1 } });
    const claimed = await queue.claim();
    expect(claimed).not.toBeNull();
    if (!claimed) return;
    await queue.complete(job.id, claimed.claimToken, { ok: true });
    await repository.saveAsset({
      id: "ast_keep",
      ownerId: "local",
      kind: "image",
      source: "upload",
      storageKey: "assets/local/ast_keep/original",
      contentType: "image/png",
      bytes: 4,
      width: 1,
      height: 1,
      durationSec: null,
      posterKey: null,
      createdAt: "2026-01-01T00:00:00.000Z",
    });
    clock.advance(15 * 86_400_000);
    const tmpOld = join(dir, "tmp", job.id);
    mkdirSync(tmpOld, { recursive: true });
    writeFileSync(join(tmpOld, "y"), "t");
    const old = (clock.now() - 15 * 86_400_000) / 1000;
    utimesSync(tmpOld, old, old);
    rmSync(join(dir, "tmp", "oldjob"), { recursive: true, force: true });
    await runRetention({ queue, repository, settings, dataDir: dir, clock });
    expect(await queue.get(job.id)).toBeNull();
    expect(existsSync(tmpOld)).toBe(false);
    expect(await repository.getAsset("ast_keep")).not.toBeNull();
    db.close();
  });
});

describe("quality retries", () => {
  it("defaults automatic reshoots and retries off", () => {
    const db = openDatabase(":memory:");
    migrate(db);
    const settings = new SettingsStore(db);
    expect(settings.getQa()).toEqual({ floor: 70, maxReshoots: 2, autoReshoot: false, gateMotion: false, checkEveryDraft: true, draftTakes: 1, trimDeadTime: true, planInPasses: false, planReview: true, pictureCheck: true, measureFixes: false });
    expect(settings.getRecast()).toEqual({ motionGuide: "fast", autoRetry: false, videoModel: "replicate-omni" });
    settings.set("qa", { floor: 70, maxReshoots: 2, autoReshoot: true });
    settings.set("recast", { motionGuide: "advanced", autoRetry: true });
    expect(settings.getQa().autoReshoot).toBe(true);
    // Settings saved before the Recast model choice existed read as the default model.
    expect(settings.getRecast()).toEqual({ motionGuide: "advanced", autoRetry: true, videoModel: "replicate-omni" });
    settings.set("recast", { motionGuide: "advanced", autoRetry: true, videoModel: "fal-o3-edit" });
    expect(settings.getRecast().videoModel).toBe("fal-o3-edit");
    settings.set("recast", { motionGuide: "advanced", autoRetry: true, videoModel: "something-else" });
    expect(settings.getRecast().videoModel).toBe("replicate-omni");
    db.close();
  });
});

describe("auto-tag", () => {
  it("defaults on", () => {
    const db = openDatabase(":memory:");
    migrate(db);
    const settings = new SettingsStore(db);
    expect(settings.getAutoTagNewItems()).toBe(true);
    settings.set("autoTagNewItems", false);
    expect(settings.getAutoTagNewItems()).toBe(false);
    db.close();
  });
});

describe("snapshot", () => {
  it("skips storage.usage unless disk is requested", async () => {
    const db = openDatabase(":memory:");
    migrate(db);
    const clock = new ManualClock();
    const settings = new SettingsStore(db);
    const secrets = new SqliteSecretBox(db, randomBytes(32), clock);
    const queue = new SqliteJobQueue(db, clock);
    let walks = 0;
    const inner = new MemoryStorage();
    const storage = new Proxy(inner, {
      get(target, prop, receiver) {
        if (prop === "usage") {
          return async () => {
            walks += 1;
            return target.usage();
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });
    const base = { settings, secrets, storage, queue, extraVideoProvider: false };
    const skip = await buildSnapshot(base);
    expect(walks).toBe(0);
    expect(skip.disk).toEqual({ bytesUsed: 0, bytesFree: null });
    const withDisk = await buildSnapshot({ ...base, includeDisk: true });
    expect(walks).toBe(1);
    expect(withDisk.disk.bytesUsed).toBe(0);
    db.close();
  });
});

describe("billing keys", () => {
  it("keeps a key that may read a provider's bill apart from its model key, through a restart's purge", async () => {
    const db = openDatabase(":memory:");
    migrate(db);
    const clock = new ManualClock();
    const settings = new SettingsStore(db);
    const secrets = new SqliteSecretBox(db, randomBytes(32), clock);
    const queue = new SqliteJobQueue(db, clock);
    const base = { settings, secrets, storage: new MemoryStorage(), queue, extraVideoProvider: false };
    applySettingsPatch(settings, secrets, { falKey: "model-key-1111", billingKeys: { fal: " admin-key-2222 ", "not a provider": "x" } });
    expect(secrets.getText("fal")).toBe("model-key-1111");
    expect(secrets.getText(billingSecretName("fal"))).toBe("admin-key-2222");
    expect((await buildSnapshot(base)).billingKeys.fal).toEqual({ last4: "2222" });
    migrate(db);
    expect(secrets.getText(billingSecretName("fal"))).toBe("admin-key-2222");
    applySettingsPatch(settings, secrets, { billingKeys: { fal: "" } });
    expect(secrets.getText(billingSecretName("fal"))).toBeNull();
    expect(secrets.getText("fal")).toBe("model-key-1111");
    expect((await buildSnapshot(base)).billingKeys.fal).toEqual({ last4: null });
    db.close();
  });
});

describe("routing mode", () => {
  it("defaults to the role picks and accepts only the two modes", () => {
    const db = openDatabase(":memory:");
    migrate(db);
    const settings = new SettingsStore(db);
    expect(settings.getRoutingMode()).toBe("settings");
    settings.set("routingMode", "auto");
    expect(settings.getRoutingMode()).toBe("auto");
    settings.set("routingMode", "whatever");
    expect(settings.getRoutingMode()).toBe("settings");
    db.close();
  });
});


describe("Quality is one choice", () => {
  it("Careful turns every check on, Fast turns them off, and each is read back as that choice", async () => {
    const { openLocal } = await import("../runtime.js");
    const { applySettingsPatch } = await import("./snapshot.js");
    const { qaModeOf } = await import("./settings-store.js");
    const dataDir = mkdtempSync(join(tmpdir(), "riff-quality-"));
    writeFileSync(join(dataDir, "secret.key"), randomBytes(32));
    const s = openLocal({ dataDir, start: false });
    try {
      const mode = () => qaModeOf(s.settings.getQa(), s.settings.getRecast());
      // Nothing chosen yet: the settings from before the choice existed stand, and are named as the person's own.
      const before = s.settings.getQa();
      expect(mode()).toBe("own");
      applySettingsPatch(s.settings, s.secrets, { qa: { mode: "careful" } });
      expect(s.settings.getQa()).toMatchObject({ autoReshoot: true, gateMotion: true, checkEveryDraft: true, planInPasses: true, planReview: true, pictureCheck: true, measureFixes: true, trimDeadTime: true });
      expect(s.settings.getRecast().autoRetry).toBe(true);
      expect(mode()).toBe("careful");
      applySettingsPatch(s.settings, s.secrets, { qa: { mode: "fast" } });
      expect(s.settings.getQa()).toMatchObject({ autoReshoot: false, gateMotion: false, checkEveryDraft: false, planInPasses: false, planReview: false, pictureCheck: false, measureFixes: false, trimDeadTime: true });
      expect(s.settings.getRecast().autoRetry).toBe(false);
      expect(mode()).toBe("fast");
      // The floor, the reshoot count and the takes are not part of the choice.
      expect(s.settings.getQa()).toMatchObject({ floor: before.floor, maxReshoots: before.maxReshoots, draftTakes: before.draftTakes });
      // A patch in the old shape still works, and is then the person's own mix.
      applySettingsPatch(s.settings, s.secrets, { qa: { pictureCheck: true } });
      expect(mode()).toBe("own");
    } finally { s.db.close(); rmSync(dataDir, { recursive: true, force: true }); }
  });
});

describe("The online service's fixed settings", () => {
  it("keeps the online service's caps, its one Recast model and no automatic reshoots, and refuses its hidden tools at the queue", async () => {
    const { ONLINE } = await import("@riff/core");
    const { openLocal } = await import("../runtime.js");
    const { applySettingsPatch } = await import("./snapshot.js");
    const { qaModeOf } = await import("./settings-store.js");
    const dataDir = mkdtempSync(join(tmpdir(), "riff-online-"));
    writeFileSync(join(dataDir, "secret.key"), randomBytes(32));
    const s = openLocal({ dataDir, start: false, deployment: ONLINE });
    try {
      expect(s.deployment).toBe(ONLINE);
      expect(s.settings.getBudget()).toEqual(ONLINE.budget);
      expect(() => s.settings.set("budget", { ...DEFAULT_BUDGET, perJobCalls: 99 })).toThrow(/fixed in this version/);
      expect(s.settings.getRecast().videoModel).toBe("fal-one-step");
      expect(() => s.settings.set("recast", { motionGuide: "fast", autoRetry: false, videoModel: "replicate-omni" })).toThrow();
      applySettingsPatch(s.settings, s.secrets, { qa: { mode: "careful" } });
      expect(s.settings.getQa().autoReshoot).toBe(false);
      expect(qaModeOf(s.settings.getQa(), s.settings.getRecast(), s.deployment)).toBe("careful");
      // Scene blocking's layout draft, and an extension's run.
      await expect(s.jobQueue.enqueue({ ownerId: "local", kind: "plan", payload: { mode: "scene" } })).rejects.toMatchObject({ code: "unsupported" });
      await expect(s.jobQueue.enqueue({ ownerId: "local", kind: "extension", payload: {} })).rejects.toMatchObject({ code: "unsupported" });
    } finally { s.db.close(); rmSync(dataDir, { recursive: true, force: true }); }
  });
});
