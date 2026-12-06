import { describe, expect, it } from "vitest";
import { isRiffError, type UsageMeter } from "@riff/core";
import { recordCharge } from "./record.js";

describe("recordCharge", () => {
  it("usage throw prevents complete", async () => {
    const usage = {
      record: async () => {
        throw new Error("db");
      },
    } as unknown as UsageMeter;
    await expect(
      recordCharge(usage, {
        userId: "local",
        entryKey: "k1",
        jobId: "job_1",
        kind: "video",
        model: "fake",
        units: 1,
        unit: "request",
        costMicroUsd: 0,
        costSource: "not_reported",
        estimateMicroUsd: null,
        provider: "fal",
        providerJobId: "p1",
      }),
    ).rejects.toSatisfy((e) => isRiffError(e, "internal") && (e as { message: string; retryable: boolean }).message === "The charge could not be recorded." && (e as { retryable: boolean }).retryable);
  });
});

it("records a per-run tariff as one request when the clip is four seconds", async () => {
  const { paidWithEstimate } = await import("./record.js");
  const paid = paidWithEstimate({ userId: "local", jobId: "job", role: "videoPreview", pick: { provider: "fal", id: "per-run", version: null }, result: { predictionId: "p", costMicroUsd: 0, costSource: "not_reported" } as import("@riff/core").PaidResult, units: 4, unit: "second", modelRates: { usd_per_run: "0.2" } });
  expect(paid).toMatchObject({ units: 1, unit: "request", estimateMicroUsd: 200000 });
});

it("uses the actual video resolution and billed input seconds for unreported charges", async () => {
  const { paidWithEstimate } = await import("./record.js");
  const paid = paidWithEstimate({ userId: "local", jobId: "job", role: "videoPreview", pick: { provider: "fal", id: "video", version: null }, result: { predictionId: "p", costMicroUsd: 0, costSource: "not_reported" } as import("@riff/core").PaidResult, units: 4, unit: "second", resolution: "480p", inputDurationSec: 10, billsInput: true, modelRates: { usd_per_second_480p: "0.05" } });
  expect(paid.units).toBe(14); expect(paid.estimateMicroUsd).toBe(700_000);
});

it("prices a call before it is made by the same rule as its estimate after", async () => {
  const { listedCallCost, paidWithEstimate } = await import("./record.js");
  const pick = { provider: "fal" as const, id: "video", version: null };
  const price = { pick, modelRates: { usd_per_second_480p: "0.05" }, units: 4, resolution: "480p", inputDurationSec: 10, billsInput: true };
  expect(listedCallCost(price)).toBe(700_000);
  const after = paidWithEstimate({ ...price, userId: "local", jobId: "job", role: "videoPreview", result: { predictionId: "p", costMicroUsd: 0, costSource: "not_reported" } as import("@riff/core").PaidResult, unit: "second" });
  expect(after.estimateMicroUsd).toBe(listedCallCost(price));
  expect(listedCallCost({ pick: { id: "img" }, modelRates: { usd_per_image: "0.04" }, units: 3 })).toBe(120_000);
  expect(listedCallCost({ pick: { id: "run" }, modelRates: { usd_per_run: "0.2" }, units: 9 })).toBe(200_000);
  expect(listedCallCost({ pick: { id: "unpriced" }, modelRates: {} })).toBeNull();
  expect(listedCallCost({ pick: { id: "unpriced" }, modelRates: null })).toBeNull();
});

it("reads how many pictures a call asks for from the input Riff built", async () => {
  const { requestedImages } = await import("./record.js");
  expect(requestedImages({ prompt: "x" })).toBe(1);
  expect(requestedImages({ num_images: 2 })).toBe(2);
  expect(requestedImages({ num_outputs: 4 })).toBe(4);
  expect(requestedImages({ num_images: 0 })).toBe(1);
  expect(requestedImages(null)).toBe(1);
});
