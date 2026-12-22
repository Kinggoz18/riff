import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { ManualClock, type UsageEntry, type UsageMeter } from "@riff/core";
import { openLocal } from "../runtime.js";
import { listUsage, usageForJobs } from "./usage-api.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tmp(): string {
  const dir = mkdtempSync(join(tmpdir(), "riff-usage-api-"));
  dirs.push(dir);
  mkdirSync(join(dir, "files"), { recursive: true });
  mkdirSync(join(dir, "tmp"), { recursive: true });
  writeFileSync(join(dir, "secret.key"), randomBytes(32));
  return dir;
}

describe("usage api", () => {
  it("range excludes an older row", async () => {
    const clock = new ManualClock(1_700_000_000_000);
    const s = openLocal({ dataDir: tmp(), clock, start: false });
    await s.usage.record({
      userId: "local",
      entryKey: "old",
      jobId: "job_old",
      kind: "video",
      model: "fake",
      units: 1,
      unit: "request",
      costMicroUsd: 1000,
      costSource: "reported",
      estimateMicroUsd: 1000,
      provider: "fal",
      providerJobId: "p0",
    });
    clock.advance(86_400_000);
    await s.usage.record({
      userId: "local",
      entryKey: "new",
      jobId: "job_new",
      kind: "image",
      model: "fake",
      units: 1,
      unit: "request",
      costMicroUsd: 2000,
      costSource: "reported",
      estimateMicroUsd: 2000,
      provider: "fal",
      providerJobId: "p1",
    });
    const since = new Date(clock.now() - 1000).toISOString();
    const got = await listUsage({ ownerId: "local", usage: s.usage, since });
    expect(got.rows.map((row) => row.id).length).toBe(1);
    expect(got.rows[0]?.costMicroUsd).toBe(2000);
    expect(got.totalMicroUsd).toBe(2000);
    expect(got.nextCursor).toBeNull();
    s.db.close();
  });

  it("pages ledger rows while keeping the range total on the first page", async () => {
    const clock = new ManualClock(1_700_000_000_000);
    const s = openLocal({ dataDir: tmp(), clock, start: false });
    for (let i = 0; i < 3; i++) {
      await s.usage.record({
        userId: "local",
        entryKey: `row-${i}`,
        jobId: `job_${i}`,
        kind: "image",
        model: "fake",
        units: 1,
        unit: "request",
        costMicroUsd: 1000 * (i + 1),
        costSource: "reported",
        estimateMicroUsd: 1000,
        provider: "fal",
        providerJobId: `p${i}`,
      });
    }
    const first = await listUsage({ ownerId: "local", usage: s.usage, page: { limit: 2 } });
    expect(first.rows).toHaveLength(2);
    expect(first.nextCursor).toBeTruthy();
    expect(first.totalMicroUsd).toBe(6000);
    expect(first.daily).toEqual([{ day: new Date(clock.now()).toISOString().slice(0, 10), microUsd: 6000, estimatedMicroUsd: 0, calls: 3, unreported: 0 }]);
    const second = await listUsage({
      ownerId: "local",
      usage: s.usage,
      page: { limit: 2, cursor: first.nextCursor ?? undefined },
    });
    expect(second.rows).toHaveLength(1);
    expect(second.nextCursor).toBeNull();
    expect(second.totalMicroUsd).toBe(0);
    expect(second.daily).toEqual([]);
    s.db.close();
  });
});

it("counts finished unreported costs at their estimate and excludes local jobs from Spent", async () => {
  const s = openLocal({ dataDir: tmp(), start: false });
  try {
    const entry = await s.usage.record({ userId: "local", entryKey: "unknown", jobId: "done", kind: "describe", model: "unknown", units: 1, unit: "request", costMicroUsd: 0, costSource: "not_reported", estimateMicroUsd: 10000, provider: "fal", providerJobId: "remote" });
    const listed = await listUsage({ ownerId: "local", usage: s.usage });
    expect(listed).toMatchObject({ totalMicroUsd: 10000, estimated: true, reported: false });
    expect(listed.daily[0]).toMatchObject({ microUsd: 10000, estimatedMicroUsd: 10000, calls: 1, unreported: 1 });
    expect(listed.rows[0]).toMatchObject({ id: entry.id, jobId: "done", kind: "describe", costSource: "not_reported" });
    const queue = { list: async () => ({ items: [{ id: "stitch", kind: "stitch", status: "running", payload: {} }, { id: "trim", kind: "trim", status: "queued", payload: {} }, { id: "export", kind: "export", status: "running", payload: {} }], nextCursor: null }) } as unknown as import("@riff/core").JobQueue;
    const { usageHeaderTotal } = await import("./usage-api.js");
    expect(await usageHeaderTotal({ ownerId: "local", usage: s.usage, queue, rates: { video: { model: "video", microUsd: 100, unit: "second" } }, settings: { autoReshoot: false, maxReshoots: 2, autoRetry: false, maxRetries: 3, perJobCalls: 8 }, models: { preview: "video", final: "video", image: "video" } })).toEqual({ microUsd: 10000, estimated: true, running: false, count: 0 });
  } finally { s.db.close(); }
});

it("counts a running clip on its own model at the size it was sent at", async () => {
  const s = openLocal({ dataDir: tmp(), start: false });
  try {
    const sized = "kwaivgi/kling-v4.5-preview";
    const rates = { [sized]: { model: sized, microUsd: 197_000, unit: "second" as const, tariffs: { usd_per_second_480p: "0.049", usd_per_second_1080p: "0.197" } }, other: { model: "other", microUsd: 900_000, unit: "second" as const } };
    const running = (payload: object) => ({ list: async () => ({ items: [{ id: "clip", kind: "video", status: "running", payload: { durationSec: 12, ...payload } }], nextCursor: null }) }) as unknown as import("@riff/core").JobQueue;
    const { usageHeaderTotal } = await import("./usage-api.js");
    const total = (payload: object) => usageHeaderTotal({ ownerId: "local", usage: s.usage, queue: running(payload), rates, settings: { autoReshoot: false, maxReshoots: 2, autoRetry: false, maxRetries: 3, perJobCalls: 8 }, models: { preview: "other", final: "other", image: "other" } });
    expect(await total({ quality: "draft", model: sized, resolution: "480p" })).toEqual({ microUsd: 588_000, estimated: true, running: true, count: 1 });
    expect(await total({ quality: "final", model: sized, resolution: "1080p" })).toMatchObject({ microUsd: 2_364_000 });
  } finally { s.db.close(); }
});

it("keeps a finished call with no estimate and no reported cost at zero", async () => {
  const s = openLocal({ dataDir: tmp(), start: false });
  try {
    await s.usage.record({ userId: "local", entryKey: "none", jobId: "done", kind: "qa", model: "unknown", units: 1, unit: "request", costMicroUsd: 0, costSource: "not_reported", estimateMicroUsd: null, provider: "fal", providerJobId: "remote" });
    const listed = await listUsage({ ownerId: "local", usage: s.usage });
    expect(listed).toMatchObject({ totalMicroUsd: 0, estimated: false, reported: false });
  } finally { s.db.close(); }
});

it("prefers a reported cost over the estimate", async () => {
  const s = openLocal({ dataDir: tmp(), start: false });
  try {
    await s.usage.record({ userId: "local", entryKey: "r", jobId: "j", kind: "video", model: "m", units: 1, unit: "request", costMicroUsd: 3000, costSource: "reported", estimateMicroUsd: 9000, provider: "fal", providerJobId: "p" });
    const listed = await listUsage({ ownerId: "local", usage: s.usage });
    expect(listed).toMatchObject({ totalMicroUsd: 3000, estimated: false, reported: true });
  } finally { s.db.close(); }
});

it("quotes Upscale on HD only when the final model cannot list 1080p", async () => {
  const s = openLocal({ dataDir: tmp(), start: false });
  try {
    const { picksForTier } = await import("@riff/core");
    const { estimateFromQuery } = await import("./estimate-job.js");
    s.settings.set("modelRoles", picksForTier("medium"));
    s.settings.set("autoTagNewItems", false);
    const omni = await estimateFromQuery({
      dataDir: s.dataDir,
      settings: s.settings,
      query: { kind: "hd", durationSec: 4, shots: 1, count: 1, packs: 1, motionGuide: "fast", upscale: true, missing: false },
    });
    expect(omni.lines.some((line) => line.label === "Upscale")).toBe(false);
    s.settings.set("modelRoles", {
      ...picksForTier("medium"),
      videoFinal: "fal:fal-ai/kling-video/o3/standard/reference-to-video",
    });
    const o3 = await estimateFromQuery({
      dataDir: s.dataDir,
      settings: s.settings,
      query: { kind: "hd", durationSec: 4, shots: 1, count: 1, packs: 1, motionGuide: "fast", upscale: true, missing: false },
    });
    expect(o3.lines.some((line) => line.label === "Upscale")).toBe(true);
  } finally {
    s.db.close();
  }
});

it("prices a cast Recast call plan with QA and explicit unknown input terms", async () => {
  const s = openLocal({ dataDir: tmp(), start: false });
  try {
    const { picksForTier } = await import("@riff/core");
    const { estimateFromQuery } = await import("./estimate-job.js");
    s.settings.set("modelRoles", picksForTier("medium"));
    s.settings.set("autoTagNewItems", false);
    const result = await estimateFromQuery({ dataDir: s.dataDir, settings: s.settings, query: { kind: "recast", durationSec: 2.2, shots: 1, count: 1, packs: 1, motionGuide: "advanced-face", upscale: false, missing: false, hasReferences: true, hasAudio: true } });
    expect(result.lines.map(line => line.label)).toEqual(expect.arrayContaining(["Voice", "Depth", "Mask", "Describe", "Draft", "HD", "QA"]));
    expect(result.unknownReasons).toEqual(["The clip sent with this may be billed by the second as input; that part is not worked out", "Replacement-check calls depend on the model's piece length"]);
    expect(result.oneTake).toBeNull();
    expect(result.upTo).toBeNull();
  } finally { s.db.close(); }
});

it("prices no voice split for a Recast source without sound", async () => {
  const s = openLocal({ dataDir: tmp(), start: false });
  try {
    const { picksForTier } = await import("@riff/core");
    const { estimateFromQuery } = await import("./estimate-job.js");
    s.settings.set("modelRoles", picksForTier("medium"));
    s.settings.set("autoTagNewItems", false);
    const query = { kind: "recast" as const, durationSec: 5, shots: 1, count: 1, packs: 1, motionGuide: "fast" as const, upscale: false, missing: false, hasReferences: true };
    const sound = await estimateFromQuery({ dataDir: s.dataDir, settings: s.settings, query: { ...query, hasAudio: true } });
    const silent = await estimateFromQuery({ dataDir: s.dataDir, settings: s.settings, query: { ...query, hasAudio: false } });
    expect(sound.lines.map(line => line.label)).toContain("Voice");
    expect(silent.lines.map(line => line.label)).not.toContain("Voice");
    expect(silent.lines.find(line => line.label === "Draft")?.microUsd).toBe(sound.lines.find(line => line.label === "Draft")?.microUsd);
  } finally { s.db.close(); }
});

it("prices Recast on the model Settings name, and a started take on its own", async () => {
  const s = openLocal({ dataDir: tmp(), start: false });
  try {
    const { picksForTier } = await import("@riff/core");
    const { estimateFromQuery } = await import("./estimate-job.js");
    s.settings.set("modelRoles", picksForTier("medium"));
    s.settings.set("autoTagNewItems", false);
    const query = { kind: "recast" as const, durationSec: 5, shots: 1, count: 1, packs: 1, motionGuide: "fast" as const, upscale: false, missing: false };
    const model = async (label: string, extra: Record<string, unknown> = {}) => (await estimateFromQuery({ dataDir: s.dataDir, settings: s.settings, query, ...extra })).lines.find((line) => line.label.startsWith(label))?.model;
    expect(await model("Draft")).toBe("kwaivgi/kling-v3-omni-video");
    expect(await model("HD")).toBe("kwaivgi/kling-v3-omni-video");
    s.settings.set("recast", { ...s.settings.getRecast(), videoModel: "fal-o3-edit" });
    expect(await model("Draft")).toBe("fal-ai/kling-video/o3/standard/video-to-video/edit");
    expect(await model("HD")).toBe("fal-ai/kling-video/o3/pro/video-to-video/edit");
    const fal = await estimateFromQuery({ dataDir: s.dataDir, settings: s.settings, query });
    expect(fal.lines.find((line) => line.label.startsWith("Draft"))?.microUsd).toBe(5 * 126_000);
    // A take that started on Replicate is priced on Replicate.
    expect(await model("HD", { recastStarted: { provider: "replicate", id: "kwaivgi/kling-v3-omni-video" } })).toBe("kwaivgi/kling-v3-omni-video");
  } finally { s.db.close(); }
});

it("prices a layout clip at the per-shot minimum plus the request fee, and says so on its own line", async () => {
  const s = openLocal({ dataDir: tmp(), start: false });
  try {
    const { picksForTier } = await import("@riff/core");
    const { estimateFromQuery } = await import("./estimate-job.js");
    s.settings.set("modelRoles", { ...picksForTier("medium"), videoPreview: "fal:minimax/h3-max/3d-to-video" });
    s.settings.set("autoTagNewItems", false);
    // This test is about the layout clip's own fees, so the check every draft gets is left out of the sums.
    s.settings.set("qa", { floor: 70, maxReshoots: 2, autoReshoot: false, checkEveryDraft: false });
    const query = { kind: "video", durationSec: 3, shots: 1, count: 1, packs: 1, motionGuide: "fast", upscale: false, missing: false, resolution: "768P", modelRates: { id: "minimax/h3-max/3d-to-video", rates: { usd_per_second_480p: "0.05", usd_per_second_768p: "0.08", usd_per_second_1080p: "0.16" } } };
    const plain = await estimateFromQuery({ dataDir: s.dataDir, settings: s.settings, query });
    const blocked = await estimateFromQuery({ dataDir: s.dataDir, settings: s.settings, query: { ...query, layout: { durationSec: 3, cuts: [] } } });
    expect(blocked.lines.map((line) => line.label)).toContain("Request fee");
    expect(blocked.lines.find((line) => line.label === "Request fee")?.microUsd).toBe(500_000);
    // 3 s clip billed as 5 s: two more seconds than the plain quote, plus the fee.
    expect(plain.oneTake).toBe(3 * 80_000);
    // No pictures of your own, so the model makes one and it is billed too.
    expect(blocked.lines.map((line) => line.label)).toContain("Reference picture made for you");
    expect(blocked.oneTake! - plain.oneTake!).toBe(500_000 + 2 * 80_000 + 100_000);
    const withPictures = await estimateFromQuery({ dataDir: s.dataDir, settings: s.settings, query: { ...query, hasReferences: true, layout: { durationSec: 3, cuts: [] } } });
    expect(withPictures.lines.map((line) => line.label)).not.toContain("Reference picture made for you");
  } finally { s.db.close(); }
});

it("prices the check on a draft with no pictures while every draft is checked, and leaves it out when that is off", async () => {
  const s = openLocal({ dataDir: tmp(), start: false });
  try {
    const { picksForTier } = await import("@riff/core");
    const { estimateFromQuery } = await import("./estimate-job.js");
    s.settings.set("modelRoles", picksForTier("medium"));
    s.settings.set("autoTagNewItems", false);
    const query = { kind: "video" as const, durationSec: 4, shots: 1, count: 1, packs: 1, motionGuide: "fast" as const, upscale: false, missing: false, hasReferences: false };
    const on = await estimateFromQuery({ dataDir: s.dataDir, settings: s.settings, query });
    expect(on.lines.map((line) => line.label)).toContain("QA");
    s.settings.set("qa", { floor: 70, maxReshoots: 2, autoReshoot: false, checkEveryDraft: false });
    const off = await estimateFromQuery({ dataDir: s.dataDir, settings: s.settings, query });
    expect(off.lines.map((line) => line.label)).not.toContain("QA");
  } finally { s.db.close(); }
});

it("prices a grouped scene as one request with each shot at the route's minimum, one fee less than its shots apart", async () => {
  const s = openLocal({ dataDir: tmp(), start: false });
  try {
    const { picksForTier } = await import("@riff/core");
    const { estimateFromQuery } = await import("./estimate-job.js");
    s.settings.set("modelRoles", { ...picksForTier("medium"), videoPreview: "fal:minimax/h3-max/3d-to-video" });
    s.settings.set("autoTagNewItems", false);
    s.settings.set("qa", { floor: 70, maxReshoots: 2, autoReshoot: false, checkEveryDraft: false });
    const base = { kind: "video" as const, shots: 1, count: 1, packs: 1, motionGuide: "fast" as const, upscale: false, missing: false, resolution: "768P", modelRates: { id: "minimax/h3-max/3d-to-video", rates: { usd_per_second_480p: "0.05", usd_per_second_768p: "0.08", usd_per_second_1080p: "0.16" } } };
    const grouped = await estimateFromQuery({ dataDir: s.dataDir, settings: s.settings, query: { ...base, durationSec: 9, layout: { durationSec: 9, cuts: [4] } } });
    const first = await estimateFromQuery({ dataDir: s.dataDir, settings: s.settings, query: { ...base, durationSec: 4, layout: { durationSec: 4, cuts: [] } } });
    const second = await estimateFromQuery({ dataDir: s.dataDir, settings: s.settings, query: { ...base, durationSec: 5, layout: { durationSec: 5, cuts: [] } } });
    // One request fee and one picture made for it; the 4 s shot is billed at the route's 5 s minimum, the 5 s shot at 5 s.
    expect(grouped.lines.filter((l) => l.label === "Request fee")).toHaveLength(1);
    expect(grouped.oneTake).toBe(10 * 80_000 + 500_000 + 100_000);
    expect(first.oneTake! + second.oneTake! - grouped.oneTake!).toBe(500_000 + 100_000);
  } finally { s.db.close(); }
});

it("a take with cast pictures and the model's own sound is priced from the rate for what is sent", async () => {
  const s = openLocal({ dataDir: tmp(), start: false });
  try {
    const { falListedRates, picksForTier } = await import("@riff/core");
    const { estimateFromQuery } = await import("./estimate-job.js");
    const id = "fal-ai/kling-video/o3/standard/reference-to-video";
    s.settings.set("modelRoles", { ...picksForTier("medium"), videoPreview: `fal:${id}` });
    s.settings.set("autoTagNewItems", false);
    s.settings.set("qa", { floor: 70, maxReshoots: 2, autoReshoot: false, checkEveryDraft: false });
    const query = { kind: "reshoot" as const, durationSec: 6, shots: 1, count: 1, packs: 1, motionGuide: "fast" as const, upscale: false, missing: false, hasReferences: true, modelRates: { id, rates: falListedRates(id) } };
    // The T1 dialog: 6 s with sound at the listed rate with sound, about $0.67. It read "Full price unknown".
    const sound = await estimateFromQuery({ dataDir: s.dataDir, settings: s.settings, query: { ...query, hasAudio: true } });
    expect(sound.unknownReasons).toBeUndefined();
    expect(sound.lines.find((line) => line.label === "Draft")?.microUsd).toBe(672_000);
    // Sound off: the rate without sound, never the dearer one.
    const silent = await estimateFromQuery({ dataDir: s.dataDir, settings: s.settings, query: { ...query, hasAudio: false } });
    expect(silent.lines.find((line) => line.label === "Draft")?.microUsd).toBe(504_000);
    // A model whose own rates charge for each picture sent still says that part is not worked out.
    const charged = await estimateFromQuery({ dataDir: s.dataDir, settings: s.settings, query: { ...query, modelRates: { id, rates: { ...falListedRates(id), usd_per_reference_image: "0.02" } } } });
    expect(charged.unknownReasons).toEqual(["This model charges for each picture sent; that part is not worked out"]);
    // A start or end picture is a picture, not a clip: priced the same.
    const framed = await estimateFromQuery({ dataDir: s.dataDir, settings: s.settings, query: { ...query, hasAudio: true, hasFrames: true } });
    expect(framed.unknownReasons).toBeUndefined();
    expect(framed.oneTake).toBe(sound.oneTake);
    // A guide clip may be billed as input: still said.
    const guided = await estimateFromQuery({ dataDir: s.dataDir, settings: s.settings, query: { ...query, hasGuide: true } });
    expect(guided.unknownReasons?.[0]).toMatch(/billed by the second as input/);
  } finally { s.db.close(); }
});

it("a project's spend counts only its own jobs, reported cost first and the listed-rate estimate otherwise", async () => {
  const s = openLocal({ dataDir: tmp(), clock: new ManualClock(1_700_000_000_000), start: false });
  const base = { userId: "local", kind: "video" as const, model: "fake", units: 1, unit: "request" as const, provider: "fal" as const };
  await s.usage.record({ ...base, entryKey: "a", jobId: "job_a", providerJobId: "pa", costMicroUsd: 1_200_000, costSource: "reported", estimateMicroUsd: 1_000_000 });
  await s.usage.record({ ...base, entryKey: "b", jobId: "job_b", providerJobId: "pb", costMicroUsd: 0, costSource: "not_reported", estimateMicroUsd: 500_000 });
  await s.usage.record({ ...base, entryKey: "c", jobId: "job_other", providerJobId: "pc", costMicroUsd: 9_000_000, costSource: "reported", estimateMicroUsd: 9_000_000 });
  expect(await usageForJobs({ ownerId: "local", usage: s.usage, jobIds: ["job_a", "job_b"] })).toEqual({ microUsd: 1_700_000, estimated: true });
  expect(await usageForJobs({ ownerId: "local", usage: s.usage, jobIds: ["job_a"] })).toEqual({ microUsd: 1_200_000, estimated: false });
  expect(await usageForJobs({ ownerId: "local", usage: s.usage, jobIds: [] })).toEqual({ microUsd: 0, estimated: false });
});

it("counts only what was paid where a free generation paid for a take, in totals, the chart and a project's spend", async () => {
  const row = (id: string, jobId: string, cost: number, free?: number): UsageEntry => ({
    id, userId: "u", entryKey: id, jobId, kind: "image", model: "m", units: 1, unit: "image", costMicroUsd: cost, costSource: "reported",
    estimateMicroUsd: cost, provider: "fal", providerJobId: null, billing: null, at: "2026-12-06T10:00:00.000Z", ...(free ? { freeMicroUsd: free } : {}),
  });
  const rows = [row("free", "job_free", 25_000, 25_000), row("paid", "job_paid", 150_000)];
  const usage = { list: async () => ({ items: rows, nextCursor: null }), total: async () => 150_000 } as unknown as UsageMeter;
  const got = await listUsage({ ownerId: "u", usage });
  expect(got.totalMicroUsd).toBe(150_000);
  expect(got.daily).toEqual([{ day: "2026-12-06", microUsd: 150_000, estimatedMicroUsd: 0, calls: 2, unreported: 0 }]);
  expect(got.rows.find((r) => r.id === "free")?.freeMicroUsd).toBe(25_000);
  expect(got.rows.find((r) => r.id === "paid")?.freeMicroUsd).toBeUndefined();
  expect(await usageForJobs({ ownerId: "u", usage, jobIds: ["job_free"] })).toEqual({ microUsd: 0, estimated: false });
});
