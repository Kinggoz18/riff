import { describe, expect, it } from "vitest";
import { iso } from "../clock.js";
import { billedCost, billedLine, nextSettleCheck, paidAmount, settledAmount, SETTLE_CHECKS_MS, SETTLE_EVERY_MS, SETTLE_FOR_MS } from "./settle.js";

const at = "2026-12-05T10:00:00.000Z";
const t0 = Date.parse(at);

describe("paidAmount", () => {
  it("is the settled amount less what a free generation paid, never below nothing", () => {
    expect(paidAmount({ costSource: "reported", costMicroUsd: 25_000, estimateMicroUsd: 30_000 })).toEqual({ microUsd: 25_000, estimated: false, free: false });
    expect(paidAmount({ costSource: "reported", costMicroUsd: 25_000, estimateMicroUsd: 30_000, freeMicroUsd: 25_000 })).toEqual({ microUsd: 0, estimated: false, free: true });
    expect(paidAmount({ costSource: "settling", costMicroUsd: 0, estimateMicroUsd: 30_000, freeMicroUsd: 40_000 })).toEqual({ microUsd: 0, estimated: false, free: true });
    expect(paidAmount({ costSource: "reported", costMicroUsd: 45_000, estimateMicroUsd: 30_000, freeMicroUsd: 30_000 })).toEqual({ microUsd: 15_000, estimated: false, free: true });
    expect(paidAmount({ costSource: "not_reported", costMicroUsd: 0, estimateMicroUsd: 30_000, freeMicroUsd: 10_000 })).toEqual({ microUsd: 20_000, estimated: true, free: true });
  });
});

describe("settledAmount", () => {
  it("counts the reported cost, else a positive estimate, else nothing", () => {
    expect(settledAmount({ costSource: "reported", costMicroUsd: 120_000, estimateMicroUsd: 200_000 })).toEqual({ microUsd: 120_000, estimated: false });
    expect(settledAmount({ costSource: "reported", costMicroUsd: 0, estimateMicroUsd: 200_000 })).toEqual({ microUsd: 0, estimated: false });
    expect(settledAmount({ costSource: "settling", costMicroUsd: 0, estimateMicroUsd: 200_000 })).toEqual({ microUsd: 200_000, estimated: true });
    expect(settledAmount({ costSource: "not_reported", costMicroUsd: 0, estimateMicroUsd: 200_000 })).toEqual({ microUsd: 200_000, estimated: true });
    expect(settledAmount({ costSource: "not_reported", costMicroUsd: 0, estimateMicroUsd: null })).toEqual({ microUsd: 0, estimated: false });
    expect(settledAmount({ costSource: "settling", costMicroUsd: 0, estimateMicroUsd: 0 })).toEqual({ microUsd: 0, estimated: false });
  });
});

describe("nextSettleCheck", () => {
  it("looks quickly at first, then every 15 minutes, then stops a day after the call", () => {
    expect(nextSettleCheck(at, t0)).toBe(iso(t0 + 5_000));
    expect(nextSettleCheck(at, t0 + 5_000)).toBe(iso(t0 + 15_000));
    expect(nextSettleCheck(at, t0 + 7 * 60_000)).toBe(iso(t0 + 8 * 60_000));
    expect(nextSettleCheck(at, t0 + 8 * 60_000)).toBe(iso(t0 + 15 * 60_000));
    expect(nextSettleCheck(at, t0 + 15 * 60_000)).toBe(iso(t0 + 30 * 60_000));
    expect(nextSettleCheck(at, t0 + 61 * 60_000)).toBe(iso(t0 + 75 * 60_000));
    expect(nextSettleCheck(at, t0 + SETTLE_FOR_MS - 1)).toBe(iso(t0 + SETTLE_FOR_MS));
    expect(nextSettleCheck(at, t0 + SETTLE_FOR_MS)).toBeNull();
    expect(nextSettleCheck("not a time", t0)).toBeNull();
  });

  it("walks every look-up in order: about 15 minutes of quick ones, then one each 15 minutes, 103 in all", () => {
    const seen: number[] = [];
    let now = t0;
    for (;;) {
      const next = nextSettleCheck(at, now);
      if (!next) break;
      const ms = Date.parse(next);
      expect(ms).toBeGreaterThan(now);
      seen.push(ms - t0);
      now = ms;
    }
    expect(seen.slice(0, SETTLE_CHECKS_MS.length)).toEqual([...SETTLE_CHECKS_MS]);
    expect(seen.at(-1)).toBe(SETTLE_FOR_MS);
    expect(seen.slice(SETTLE_CHECKS_MS.length).every((ms, i, rest) => ms - (i ? rest[i - 1]! : SETTLE_CHECKS_MS.at(-1)!) === SETTLE_EVERY_MS)).toBe(true);
    expect(seen).toHaveLength(SETTLE_CHECKS_MS.length + (SETTLE_FOR_MS - SETTLE_CHECKS_MS.at(-1)!) / SETTLE_EVERY_MS);
  });
});

describe("bill lines", () => {
  it("keep quantity, unit price, discount and total, and add up to the cost", () => {
    const a = billedLine({ unit: "second", quantity: 5, unitPriceUsd: 0.05, subtotalUsd: 0.25, discountUsd: 0.025, totalUsd: 0.225 })!;
    const b = billedLine({ unit: "image", quantity: null, unitPriceUsd: null, totalUsd: 0.01 })!;
    expect(a).toEqual({ unit: "second", quantity: 5, unitPriceUsd: 0.05, subtotalMicroUsd: 250_000, discountMicroUsd: 25_000, totalMicroUsd: 225_000 });
    expect(b).toEqual({ unit: "image", quantity: null, unitPriceUsd: null, subtotalMicroUsd: 10_000, discountMicroUsd: 0, totalMicroUsd: 10_000 });
    expect(billedCost("test", [a, b])).toEqual({ costMicroUsd: 235_000, evidence: { source: "test", lines: [a, b] } });
  });

  it("refuse a line without a usable total", () => {
    expect(billedLine({ totalUsd: "0.2" })).toBeNull();
    expect(billedLine({ totalUsd: -1 })).toBeNull();
    expect(billedLine({ totalUsd: Number.NaN })).toBeNull();
    expect(billedLine({ unit: "", quantity: -2, unitPriceUsd: "x", totalUsd: 0 })).toEqual({ unit: null, quantity: null, unitPriceUsd: null, subtotalMicroUsd: 0, discountMicroUsd: 0, totalMicroUsd: 0 });
  });
});
