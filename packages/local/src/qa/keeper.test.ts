import { describe, expect, it } from "vitest";
import type { QaResult } from "@riff/core";
import { pickKeeper } from "./keeper.js";

const scored = (identity: number | null, style: number | null, motion: number, status: QaResult["status"] = "pass"): QaResult => ({ identity, style, motion, status, take: 1, costMicroUsd: 0, costSource: "reported", providerJobId: "p" });

describe("the keeper of a set of takes", () => {
  it("is the top score over the axes that apply", () => {
    const best = pickKeeper([
      { index: 1, generationId: "g1", result: scored(80, 75, 60) },
      { index: 2, generationId: "g2", result: scored(78, 77, 82) },
      { index: 3, generationId: "g3", result: scored(90, 40, 90) },
    ]);
    expect(best?.generationId).toBe("g2");
  });

  it("works for takes without pictures, prefers the earlier take on a tie, and skips unreadable scores", () => {
    expect(pickKeeper([{ index: 1, generationId: "g1", result: scored(null, null, 70) }, { index: 2, generationId: "g2", result: scored(null, null, 70) }])?.generationId).toBe("g1");
    expect(pickKeeper([{ index: 1, generationId: "g1", result: scored(99, 99, 99, "unreadable") }, { index: 2, generationId: "g2", result: scored(50, 50, 50) }])?.generationId).toBe("g2");
    expect(pickKeeper([{ index: 1, generationId: "g1", result: null }])).toBeNull();
  });
});

describe("the shot's trim follows the kept take", async () => {
  const { trimForKeeper } = await import("./trim.js");
  it("takes the new take's trim when the shot had none or had the old take's own", () => {
    expect(trimForKeeper({ trimInMs: 0, trimOutMs: null }, undefined, { inMs: 0, outMs: 3200, applied: false }, true)).toEqual({ trimInMs: 0, trimOutMs: 3200 });
    expect(trimForKeeper({ trimInMs: 0, trimOutMs: 2100 }, { inMs: 0, outMs: 2100, applied: true }, undefined, true)).toEqual({ trimInMs: 0, trimOutMs: null });
  });
  it("leaves a trim the person set, and trims nothing when the setting is off", () => {
    expect(trimForKeeper({ trimInMs: 400, trimOutMs: 2000 }, { inMs: 0, outMs: 2100, applied: true }, { inMs: 0, outMs: 3200, applied: false }, true)).toBeNull();
    expect(trimForKeeper({ trimInMs: 0, trimOutMs: null }, undefined, { inMs: 0, outMs: 3200, applied: false }, false)).toEqual({ trimInMs: 0, trimOutMs: null });
  });
});
