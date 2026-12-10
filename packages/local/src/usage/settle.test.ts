import { afterEach, describe, expect, it } from "vitest";
import {
  billedCost,
  iso,
  ManualClock,
  SETTLE_FOR_MS,
  usageFromPaid,
  type BilledCost,
  type NewUsageEntry,
  type ProviderClient,
  type UsageMeter,
} from "@riff/core";
import { createFakeProvider } from "@riff/core/testing";
import { openDatabase, type AppDatabase } from "../db/database.js";
import { migrate } from "../db/migrate.js";
import { subscribeSpent } from "./events.js";
import { settleDue } from "./settle.js";
import { SqliteUsageMeter } from "./sqlite-usage-meter.js";

const opened: AppDatabase[] = [];
afterEach(() => { for (const db of opened.splice(0)) db.close(); });

function meter(clock: ManualClock): UsageMeter {
  const db = openDatabase(":memory:");
  migrate(db);
  opened.push(db);
  return new SqliteUsageMeter(db, clock);
}

const row = (entryKey: string, over: Partial<NewUsageEntry> = {}): NewUsageEntry => ({
  userId: "local",
  entryKey,
  jobId: `job_${entryKey}`,
  kind: "video",
  model: "alibaba/wan-3.0/reference-to-video",
  units: 5,
  unit: "second",
  costMicroUsd: 0,
  costSource: "settling",
  estimateMicroUsd: 250_000,
  provider: "fal",
  providerJobId: `ep::${entryKey}`,
  ...over,
});

const bill = (usd: number): BilledCost => billedCost("test bill", [{ unit: "second", quantity: 5, unitPriceUsd: usd / 5, subtotalMicroUsd: Math.round(usd * 1e6), discountMicroUsd: 0, totalMicroUsd: Math.round(usd * 1e6) }]);

/** A client that reads a bill: what it has billed so far, by prediction id, and every look-up it was asked for. */
function billReader(billed: Record<string, BilledCost>, calls: Array<{ ids: string[]; since: string }> = []): ProviderClient {
  return { kind: "fal", billedCosts: async (ids: string[], opts: { since: string }) => {
    calls.push({ ids, since: opts.since });
    return Object.fromEntries(ids.filter((id) => billed[id]).map((id) => [id, billed[id]!]));
  } } as unknown as ProviderClient;
}

describe("settling costs from the provider's bill", () => {
  it("looks a cost up on its schedule until the bill appears, then stores the actual cost and its lines", async () => {
    const clock = new ManualClock(Date.parse("2026-12-05T10:00:00.000Z"));
    const usage = meter(clock);
    const recorded = await usage.record(row("a"));
    const billed: Record<string, BilledCost> = {};
    const calls: Array<{ ids: string[]; since: string }> = [];
    const sweep = () => settleDue({ usage, now: () => clock.now(), billingClient: () => billReader(billed, calls) });
    let spent = 0;
    const stop = subscribeSpent(() => { spent += 1; });
    try {
      expect(await sweep()).toEqual({ looked: 0, reported: 0, ended: 0 });
      clock.advance(5_000);
      expect(await sweep()).toEqual({ looked: 1, reported: 0, ended: 0 });
      expect(calls).toEqual([{ ids: ["ep::a"], since: iso(Date.parse(recorded.at) - 6 * 3_600_000) }]);
      clock.advance(5_000);
      expect((await sweep()).looked).toBe(0);
      billed["ep::a"] = bill(0.225);
      clock.advance(5_000);
      expect(await sweep()).toEqual({ looked: 1, reported: 1, ended: 0 });
      const [settled] = (await usage.list("local")).items;
      expect(settled).toMatchObject({ costSource: "reported", costMicroUsd: 225_000, estimateMicroUsd: 250_000, billing: bill(0.225).evidence });
      expect(await usage.total("local")).toBe(225_000);
      expect(spent).toBe(1);
      clock.advance(SETTLE_FOR_MS);
      expect((await sweep()).looked).toBe(0);
    } finally {
      stop();
    }
  });

  it("keeps the estimate when no bill appears within a day", async () => {
    const clock = new ManualClock(Date.parse("2026-12-05T10:00:00.000Z"));
    const usage = meter(clock);
    await usage.record(row("late"));
    let looks = 0;
    for (let i = 0; i < 200; i++) {
      clock.advance(15 * 60_000);
      looks += (await settleDue({ usage, now: () => clock.now(), billingClient: () => billReader({}) })).looked;
      if ((await usage.list("local")).items[0]!.costSource !== "settling") break;
    }
    const [ended] = (await usage.list("local")).items;
    expect(ended).toMatchObject({ costSource: "not_reported", costMicroUsd: 0, billing: null });
    expect(looks).toBe(96);
    expect(await usage.total("local")).toBe(250_000);
  });

  it("ends at once, with the estimate, when the provider's bill cannot be read", async () => {
    const clock = new ManualClock();
    const usage = meter(clock);
    await usage.record(row("no-key"));
    await usage.record(row("replicate", { provider: "replicate", providerJobId: "pred_1" }));
    await usage.record(row("no-id", { providerJobId: null }));
    clock.advance(5_000);
    const replicate = { kind: "replicate" } as unknown as ProviderClient;
    const done = await settleDue({ usage, now: () => clock.now(), billingClient: (provider) => (provider === "replicate" ? replicate : null) });
    expect(done).toEqual({ looked: 3, reported: 0, ended: 3 });
    expect((await usage.list("local")).items.map((e) => e.costSource)).toEqual(["not_reported", "not_reported", "not_reported"]);
  });

  it("a failed look-up is logged and only moves the next one", async () => {
    const clock = new ManualClock();
    const usage = meter(clock);
    await usage.record(row("x"));
    clock.advance(5_000);
    const logged: unknown[] = [];
    const failing = { kind: "fal", billedCosts: async () => { throw new Error("Access denied"); } } as unknown as ProviderClient;
    expect(await settleDue({ usage, now: () => clock.now(), billingClient: () => failing, log: (entry) => logged.push(entry) })).toEqual({ looked: 1, reported: 0, ended: 0 });
    expect(logged).toEqual([{ action: "settle-lookup-failed", detail: { provider: "fal", calls: 1, code: "internal", message: "Something went wrong." } }]);
    expect((await usage.list("local")).items[0]!.costSource).toBe("settling");
    clock.advance(10_000);
    expect((await settleDue({ usage, now: () => clock.now(), billingClient: () => billReader({ "ep::x": bill(0.1) }) })).reported).toBe(1);
  });

  it("asks each provider once per sweep, for all its due calls", async () => {
    const clock = new ManualClock();
    const usage = meter(clock);
    for (const key of ["a", "b", "c"]) await usage.record(row(key));
    await usage.record(row("other", { provider: "replicate", providerJobId: "pred_9" }));
    clock.advance(5_000);
    const fal: Array<{ ids: string[]; since: string }> = [];
    const rep: Array<{ ids: string[]; since: string }> = [];
    await settleDue({ usage, now: () => clock.now(), billingClient: (provider) => (provider === "fal" ? billReader({ "ep::b": bill(0.05) }, fal) : billReader({}, rep)) });
    expect(fal.map((call) => call.ids.sort())).toEqual([["ep::a", "ep::b", "ep::c"]]);
    expect(rep.map((call) => call.ids)).toEqual([["pred_9"]]);
    expect(Object.fromEntries((await usage.list("local")).items.map((e) => [e.entryKey, e.costSource]))).toEqual({ a: "settling", b: "reported", c: "settling", other: "settling" });
  });

  it("settles a call made on the fake provider from the fake bill it replays", async () => {
    const clock = new ManualClock();
    const usage = meter(clock);
    const client = createFakeProvider({ kind: "fal" });
    const results: string[] = [];
    for (const prompt of ["boat [cost]", "boat"]) {
      const started = await client.submit({ version: "v1", input: { prompt } });
      let pred = started;
      while (pred.status !== "succeeded") pred = await client.getPrediction(started.id);
      expect(pred.costUsd).toBeNull();
      const entry = usageFromPaid({ userId: "local", jobId: `job_${results.length}`, role: "videoPreview", pick: { provider: "fal", id: "alibaba/wan-3.0/reference-to-video", version: null }, result: { artifacts: [], costMicroUsd: 0, costSource: "not_reported", predictionId: started.id }, estimateMicroUsd: 250_000 });
      results.push((await usage.record(entry)).costSource);
    }
    expect(results).toEqual(["settling", "settling"]);
    clock.advance(5_000);
    expect(await settleDue({ usage, now: () => clock.now(), billingClient: () => client })).toEqual({ looked: 2, reported: 2, ended: 0 });
    const rows = (await usage.list("local")).items;
    expect(rows.every((e) => e.costSource === "reported" && e.billing?.source === "fake billing events")).toBe(true);
    expect(rows.map((e) => e.costMicroUsd).sort((a, b) => a - b)).toEqual([10_000, 200_000]);
    expect(await usage.total("local")).toBe(210_000);
  });
});

describe("costs after the service switches providers", () => {
  it("Fal calls made before a switch to Replicate still settle from Fal's bill", async () => {
    const { SettingsStore } = await import("../settings/settings-store.js");
    const { setActiveProvider } = await import("../settings/choice-scope.js");
    const { ONLINE } = await import("@riff/core");
    const { mkdtempSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const clock = new ManualClock(Date.parse("2026-12-05T10:00:00.000Z"));
    const usage = meter(clock);
    const values = new Map<string, unknown>();
    const settings = new SettingsStore({ get: (key) => values.get(key) ?? null, set: (key, value) => void values.set(key, value) }, ONLINE);
    settings.set("activeProvider", "fal");
    await usage.record(row("before"));
    setActiveProvider({ settings, dataDir: mkdtempSync(join(tmpdir(), "riff-switch-")) }, "replicate");
    expect(settings.getActiveProvider()).toBe("replicate");
    clock.advance(5_000);
    expect(await settleDue({ usage, now: () => clock.now(), billingClient: (provider) => (provider === "fal" ? billReader({ "ep::before": bill(0.225) }) : null) })).toEqual({ looked: 1, reported: 1, ended: 0 });
    expect((await usage.list("local")).items[0]).toMatchObject({ provider: "fal", costSource: "reported", costMicroUsd: 225_000 });
  });
});
