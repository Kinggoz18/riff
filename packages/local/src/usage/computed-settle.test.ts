import { afterEach, describe, expect, it } from "vitest";
import {
  billedCost,
  COMPUTED_COST_SOURCE,
  DEFAULT_BUDGET,
  GPU_SECOND_RATE,
  ManualClock,
  outputsPerCall,
  parsePrediction,
  REPLICATE_SCHEMA_SNAPSHOT,
  replicateListedRates,
  runPaid,
  setPaidOutputMeasure,
  TEXT_ESTIMATE_SOURCE,
  type BilledCost,
  type Json,
  type PaidCheckpoint,
  type PaidCtx,
  type Prediction,
  type ProviderClient,
  type RolePick,
  type UsageEntry,
} from "@riff/core";
import recorded from "../../../core/src/provider/fixtures/replicate/predictions.json";
import { openDatabase, type AppDatabase } from "../db/database.js";
import { migrate } from "../db/migrate.js";
import { SqliteLedger } from "../ledger/reservations.js";
import { listedCallCost, paidWithEstimate, recordCharge, requestedImages } from "./record.js";
import { settleDue } from "./settle.js";
import { SqliteUsageMeter } from "./sqlite-usage-meter.js";

/**
 * Replicate sends no bill. Riff works each call's cost out the way Replicate bills it, from Replicate's recorded
 * responses (`fixtures/replicate/predictions.json`), and settles the usage row at once. These replay each price
 * kind through the paid-call wrapper, the call ledger and the usage meter, and check the ledger balances to the cent.
 */
const RATES: Record<string, Record<string, string>> = {
  "google/nano-banana-2.1": { usd_per_image: "0.1134", usd_per_image_1k: "0.0336", usd_per_image_2k: "0.0504", usd_per_image_4k: "0.1134" },
  "bytedance/seedance-2.0-fast": { usd_per_second_480p: "0.08", usd_per_second_720p: "0.17" },
  "lucataco/remove-bg": { usd_per_run: "0.0002", [GPU_SECOND_RATE]: "0.000225" },
  "google/gemini-3-pro": { usd_per_million_input_tokens: "2", usd_per_million_output_tokens: "12" },
  "openai/gpt-5-nano": { usd_per_million_input_tokens: "0.05", usd_per_million_output_tokens: "0.4" },
};

const opened: AppDatabase[] = [];
afterEach(() => {
  for (const db of opened.splice(0)) db.close();
  setPaidOutputMeasure(null);
});

function stores(clock: ManualClock) {
  const db = openDatabase(":memory:");
  migrate(db);
  opened.push(db);
  return { usage: new SqliteUsageMeter(db, clock), ledger: new SqliteLedger(db, clock), db };
}

type Recorded = keyof typeof recorded;

/** The recorded prediction as the adapter hands it on: how it is billed, and a GPU-time run's own bill. */
function asAdapterGives(name: Recorded, extra: Partial<Prediction> = {}): Prediction {
  const pred = parsePrediction(recorded[name])!;
  const basis = recorded[name].version === "hidden" ? "output" : "gpu-time";
  const billed: BilledCost | undefined = basis === "gpu-time" && pred.metrics?.predictTimeSec
    ? billedCost(COMPUTED_COST_SOURCE, [{ unit: "gpu second", quantity: pred.metrics.predictTimeSec, unitPriceUsd: 0.000225, subtotalMicroUsd: Math.round(pred.metrics.predictTimeSec * 225), discountMicroUsd: 0, totalMicroUsd: Math.round(pred.metrics.predictTimeSec * 225) }])
    : undefined;
  return { ...pred, provider: "replicate", basis, ...(billed ? { billed } : {}), ...extra };
}

/** Runs one recorded call through `runPaid` on the real ledger, then records its usage as a handler does. */
async function replay(name: Recorded, opts: { clock: ManualClock; usage: SqliteUsageMeter; ledger: SqliteLedger; jobId: string; outputs?: Partial<Prediction>; stored?: string; rates?: Record<string, string> }) {
  const row = recorded[name];
  const pick: RolePick = { provider: "replicate", id: row.model, version: null };
  let saved: PaidCheckpoint | null = null;
  const done = asAdapterGives(name, opts.outputs);
  const ctx: PaidCtx = {
    timeoutMs: 10 * 60_000,
    startedAt: opts.clock.now(),
    now: () => opts.clock.now(),
    sleep: async (ms) => { opts.clock.advance(ms); },
    submit: async () => ({ id: row.id, urls: null, provider: "replicate" }),
    get: async () => done,
    cancel: async () => undefined,
    streamOutputs: async (urls) => urls.map((_, i) => ({ key: `out/${i}`, bytes: 4, contentType: opts.stored ?? "image/png" })),
    reserve: async () => ({ id: (await opts.ledger.reserve({ jobId: opts.jobId, projectId: null, caps: DEFAULT_BUDGET, provider: "replicate", model: row.model, upToMicroUsd: 500_000 })).id }),
    settle: (callId, cost, predictionId) => opts.ledger.settle(callId, cost, predictionId),
    release: (callId) => opts.ledger.release(callId),
    checkpoint: async () => saved,
    saveCheckpoint: async (cp) => { saved = cp; },
    log: async () => undefined,
  };
  const result = await runPaid({ jobId: opts.jobId, projectId: null, role: "image", inputs: row.input }, ctx);
  const entry = paidWithEstimate({ userId: "local", jobId: opts.jobId, role: "image", pick, result, modelRates: opts.rates ?? RATES[row.model]!, units: 1, unit: "image" });
  await recordCharge(opts.usage, entry);
  return { result, row: (await opts.usage.list("local", { jobId: opts.jobId })).items[0]! };
}

/** Each line is its quantity × its unit price, and the row's cost is the sum of its lines. */
function expectBalanced(row: UsageEntry): void {
  const lines = row.billing!.lines;
  for (const line of lines) expect(Math.abs(line.totalMicroUsd - line.quantity! * line.unitPriceUsd! * 1_000_000)).toBeLessThanOrEqual(0.5);
  const sum = lines.reduce((total, line) => total + line.totalMicroUsd, 0);
  expect(row.costSource === "reported" ? row.costMicroUsd : row.estimateMicroUsd).toBe(sum);
}

describe("Replicate's computed cost, replayed from recorded responses", () => {
  it("settles each call at once, as the actual cost with its evidence, for every price kind; the ledger balances", async () => {
    const clock = new ManualClock(Date.parse("2026-12-10T07:00:00.000Z"));
    const { usage, ledger, db } = stores(clock);
    const picture = await replay("image-official", { clock, usage, ledger, jobId: "job_picture" });
    expect(picture.row).toMatchObject({ costSource: "reported", costMicroUsd: 33_600, units: 1, unit: "image", provider: "replicate", providerJobId: recorded["image-official"].id, billing: { source: COMPUTED_COST_SOURCE, lines: [{ unit: "image_output_count", quantity: 1, unitPriceUsd: 0.0336 }] } });
    // Seedance's page prices a clip by its tier: this one was made at 480p with no video in ("non_video_in"), $0.07 a second.
    const video = await replay("video-official", { clock, usage, ledger, jobId: "job_video", stored: "video/mp4" });
    expect(video.row).toMatchObject({ costSource: "reported", costMicroUsd: 280_000, units: 4, unit: "second", billing: { lines: [{ unit: "video_output_duration_seconds", quantity: 4, unitPriceUsd: 0.07 }] } });
    const gpu = await replay("gpu-time", { clock, usage, ledger, jobId: "job_gpu" });
    expect(gpu.row).toMatchObject({ costSource: "reported", costMicroUsd: 65, unit: "second", billing: { lines: [{ unit: "gpu second", quantity: 0.287140588 }] } });
    const tokens = await replay("language-tokens", { clock, usage, ledger, jobId: "job_tokens" });
    expect(tokens.row).toMatchObject({ costSource: "reported", costMicroUsd: 26, units: 8, unit: "token" });
    // A language model that reports no tokens: an estimate from the text it read and wrote, marked as one.
    const guess = await replay("language-no-tokens", { clock, usage, ledger, jobId: "job_guess" });
    expect(guess.row).toMatchObject({ costSource: "not_reported", costMicroUsd: 0, units: 13, unit: "token", billing: { source: TEXT_ESTIMATE_SOURCE } });
    // Two micro-dollars for 11 tokens in and 2 out, where the fixed bound for one call (12,000 in, 2,000 out) was 1,400.
    expect(guess.row.estimateMicroUsd).toBe(2);
    const rows = (await usage.list("local")).items;
    for (const row of rows) expectBalanced(row);
    // One rule for every total: the actual cost where it is known, else the estimate.
    expect(await usage.total("local")).toBe(33_600 + 280_000 + 65 + 26 + guess.row.estimateMicroUsd!);
    // Each call's hold was settled against its prediction, and nothing is left held.
    expect(await ledger.listHeld()).toEqual([]);
    const reservations = db.prepare("SELECT state, prediction_id FROM reservations ORDER BY created_at").all() as Array<{ state: string; prediction_id: string }>;
    expect(reservations.map((r) => r.state)).toEqual(["settled", "settled", "settled", "settled", "settled"]);
    expect(new Set(reservations.map((r) => r.prediction_id))).toEqual(new Set(rows.map((r) => r.providerJobId)));
    // Nothing is left for the bill look-ups: no billing key is needed.
    clock.advance(10_000);
    expect(await settleDue({ usage, now: () => clock.now(), billingClient: () => null })).toEqual({ looked: 0, reported: 0, ended: 0 });
  });

  it("measures seconds on the stored file where the run does not count them", async () => {
    const clock = new ManualClock(Date.parse("2026-12-10T07:00:00.000Z"));
    const { usage, ledger } = stores(clock);
    const measured: string[] = [];
    setPaidOutputMeasure(async (artifacts) => { measured.push(...artifacts.map((a) => a.contentType)); return { seconds: 4.04 }; });
    const counted = await replay("video-official", { clock, usage, ledger, jobId: "job_counted", stored: "video/mp4" });
    expect(measured).toEqual([]);
    expect(counted.row.costMicroUsd).toBe(280_000);
    const metrics = { ...parsePrediction(recorded["video-official"])!.metrics!, counts: { predict_time: 72 } };
    const probed = await replay("video-official", { clock, usage, ledger, jobId: "job_probed", stored: "video/mp4", outputs: { metrics } });
    expect(measured).toEqual(["video/mp4"]);
    expect(probed.row).toMatchObject({ costSource: "reported", costMicroUsd: 282_800, units: 4.04 });
    expectBalanced(probed.row);
  });

  it("keeps the listed estimate where the cost cannot be worked out, and the bill look-up ends it at once", async () => {
    const clock = new ManualClock(Date.parse("2026-12-10T07:00:00.000Z"));
    const { usage, ledger } = stores(clock);
    const noRate = asAdapterGives("gpu-time", { billed: null });
    expect(noRate.billed).toBeNull();
    const plain = await replay("gpu-time", { clock, usage, ledger, jobId: "job_plain", outputs: { billed: null }, rates: { usd_per_run: "0.0002" } });
    expect(plain.row).toMatchObject({ costSource: "settling", costMicroUsd: 0 });
    clock.advance(10_000);
    await settleDue({ usage, now: () => clock.now(), billingClient: () => ({ kind: "replicate" }) as unknown as ProviderClient });
    expect((await usage.list("local")).items[0]).toMatchObject({ costSource: "not_reported", estimateMicroUsd: 200 });
  });

  it("is recorded once, however often the job records it", async () => {
    const clock = new ManualClock(Date.parse("2026-12-10T07:00:00.000Z"));
    const { usage, ledger } = stores(clock);
    const first = await replay("image-official", { clock, usage, ledger, jobId: "job_twice" });
    const entry = paidWithEstimate({ userId: "local", jobId: "job_twice", role: "image", pick: { provider: "replicate", id: "google/nano-banana-2.1", version: null }, result: first.result, modelRates: RATES["google/nano-banana-2.1"]!, units: 1, unit: "image" });
    await recordCharge(usage, entry);
    expect((await usage.list("local")).items).toHaveLength(1);
    expect(await usage.total("local")).toBe(33_600);
  });
});

/** Runs one made-up official run through `runPaid`, the ledger and the recorder, as `replay` does a recorded one. */
async function settleRun(opts: { clock: ManualClock; usage: SqliteUsageMeter; ledger: SqliteLedger; jobId: string; model: string; input: { [key: string]: Json }; output: unknown; metrics: Record<string, unknown>; stored: string; outputs?: number; upTo?: number }) {
  const pick: RolePick = { provider: "replicate", id: opts.model, version: null };
  let saved: PaidCheckpoint | null = null;
  const done = { ...parsePrediction({ id: `${opts.jobId}_pred`, status: "succeeded", model: opts.model, version: "hidden", input: opts.input, output: opts.output, metrics: opts.metrics })!, provider: "replicate", basis: "output" as const, metered: false };
  const rates = replicateListedRates(opts.model);
  const result = await runPaid({ jobId: opts.jobId, projectId: null, role: "sfx", inputs: opts.input }, {
    timeoutMs: 10 * 60_000,
    startedAt: opts.clock.now(),
    now: () => opts.clock.now(),
    sleep: async (ms) => { opts.clock.advance(ms); },
    submit: async () => ({ id: done.id, urls: null, provider: "replicate" }),
    get: async () => done,
    cancel: async () => undefined,
    // Only the first output is kept, as the edit step keeps one sample.
    streamOutputs: async (urls) => urls.slice(0, 1).map((_, i) => ({ key: `out/${i}`, bytes: 4, contentType: opts.stored })),
    reserve: async () => ({ id: (await opts.ledger.reserve({ jobId: opts.jobId, projectId: null, caps: DEFAULT_BUDGET, provider: "replicate", model: opts.model, upToMicroUsd: opts.upTo ?? 1_000_000 })).id }),
    settle: (callId, cost, predictionId) => opts.ledger.settle(callId, cost, predictionId),
    release: (callId) => opts.ledger.release(callId),
    checkpoint: async () => saved,
    saveCheckpoint: async (cp) => { saved = cp; },
    log: async () => undefined,
  });
  await recordCharge(opts.usage, paidWithEstimate({ userId: "local", jobId: opts.jobId, role: "sfx", pick, result, modelRates: rates, units: 1, unit: "second", outputs: opts.outputs }));
  return (await opts.usage.list("local", { jobId: opts.jobId })).items[0]!;
}

describe("models whose run reports no billed unit", () => {
  it("Topaz bills the seconds of the stored clip at its size and frame rate, unless Replicate counts its own unit", async () => {
    const clock = new ManualClock(Date.parse("2026-12-10T07:00:00.000Z"));
    const { usage, ledger } = stores(clock);
    setPaidOutputMeasure(async () => ({ seconds: 5, height: 1080, fps: 29.97 }));
    const input = { video: "https://files.example/in.mp4", target_resolution: "1080p", target_fps: 30 };
    const framed = await settleRun({ clock, usage, ledger, jobId: "job_topaz", model: "topazlabs/video-upscale", input, output: "https://replicate.delivery/fixture/topaz/out.mp4", metrics: { predict_time: 40 }, stored: "video/mp4" });
    // 5 seconds at 1080p and 30 frames a second: the page's $0.0186 a second.
    expect(framed).toMatchObject({ costSource: "reported", costMicroUsd: 93_000, units: 5, unit: "second", billing: { source: COMPUTED_COST_SOURCE, lines: [{ unit: "second at 1080p 30fps", quantity: 5, unitPriceUsd: 0.0186 }] } });
    expectBalanced(framed);
    // A 4K clip at 60 frames a second takes the 4K 60fps price.
    setPaidOutputMeasure(async () => ({ seconds: 5, height: 2160, fps: 60 }));
    const big = await settleRun({ clock, usage, ledger, jobId: "job_topaz_4k", model: "topazlabs/video-upscale", input, output: "https://replicate.delivery/fixture/topaz/out4k.mp4", metrics: { predict_time: 90 }, stored: "video/mp4" });
    expect(big).toMatchObject({ costMicroUsd: 747_000 });
    // Where Replicate counts the unit it bills, that count is the bill, at the page's $0.08 a unit.
    const counted = await settleRun({ clock, usage, ledger, jobId: "job_topaz_counted", model: "topazlabs/video-upscale", input, output: "https://replicate.delivery/fixture/topaz/out2.mp4", metrics: { predict_time: 40, unspecified_billing_metric: 3 }, stored: "video/mp4" });
    expect(counted).toMatchObject({ costSource: "reported", costMicroUsd: 240_000, billing: { lines: [{ unit: "unspecified_billing_metric", quantity: 3 }] } });
  });

  it("Mirelo bills every sample it returns: the seconds kept stand for each, times the price", async () => {
    const clock = new ManualClock(Date.parse("2026-12-10T07:00:00.000Z"));
    const { usage, ledger } = stores(clock);
    setPaidOutputMeasure(async () => ({ seconds: 6, height: null, fps: null }));
    const samples = ["https://replicate.delivery/fixture/sfx/0.wav", "https://replicate.delivery/fixture/sfx/1.wav"];
    const row = await settleRun({ clock, usage, ledger, jobId: "job_sfx", model: "mirelo/video-to-sfx-v1.5", input: { video_path: "https://files.example/clip.mp4", duration: 6 }, output: samples, metrics: { predict_time: 9 }, stored: "audio/wav", outputs: 2 });
    // Two 6-second samples at $0.01 a second.
    expect(row).toMatchObject({ costSource: "reported", costMicroUsd: 120_000, units: 12, unit: "second" });
    expectBalanced(row);
    // The hold counts every sample the request asks for; Riff's own sound request asks for one.
    expect(listedCallCost({ pick: { id: "mirelo/video-to-sfx-v1.5" }, modelRates: replicateListedRates("mirelo/video-to-sfx-v1.5"), units: 6, outputs: 2 })).toBe(120_000);
    expect(outputsPerCall(REPLICATE_SCHEMA_SNAPSHOT["mirelo/video-to-sfx-v1.5"] ?? { components: { schemas: { Input: { properties: { num_samples: { type: "integer", default: 2 } } } } } })).toBe(2);
    expect(outputsPerCall(REPLICATE_SCHEMA_SNAPSHOT["mirelo/video-to-sfx-v1.5"], { num_samples: 1 })).toBe(1);
  });

  it("Kling 4.0 and 4.0 Flash, sent a clip to edit, are held for the clip's seconds as well as the seconds they make", () => {
    // 5 seconds made at 720p ($0.157) and a 5-second clip sent at the clip rate ($0.094).
    expect(listedCallCost({ pick: { id: "kwaivgi/kling-v4.0" }, modelRates: replicateListedRates("kwaivgi/kling-v4.0"), units: 5, resolution: "720p", inputDurationSec: 5 })).toBe(1_255_000);
    expect(listedCallCost({ pick: { id: "kwaivgi/kling-v4.0" }, modelRates: replicateListedRates("kwaivgi/kling-v4.0"), units: 5, resolution: "720p" })).toBe(785_000);
    // Flash makes 720p only: $0.094 a second made, $0.063 a second of clip sent.
    expect(listedCallCost({ pick: { id: "kwaivgi/kling-v4-flash" }, modelRates: replicateListedRates("kwaivgi/kling-v4-flash"), units: 5, inputDurationSec: 5 })).toBe(785_000);
  });
});

describe("the picture count on the hold", () => {
  it("reads every way a model asks for several pictures", () => {
    expect(requestedImages({ number_of_images: 3 })).toBe(3);
    expect(requestedImages({ max_images: 4 })).toBe(4);
    expect(requestedImages({ num_images: 2 })).toBe(2);
    expect(requestedImages({ prompt: "x" })).toBe(1);
  });
});
