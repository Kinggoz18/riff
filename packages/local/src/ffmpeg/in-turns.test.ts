import { describe, expect, it } from "vitest";
import { inTurns, PROCESSES_AT_ONCE } from "./in-turns.js";

const later = () => new Promise<void>((resolve) => { setTimeout(resolve, 2); });

describe("inTurns", () => {
  it("keeps the order and never runs more than a few at once", async () => {
    let now = 0, most = 0;
    const out = await inTurns([...Array(20).keys()], async (n) => { now += 1; most = Math.max(most, now); await later(); now -= 1; return n * 2; });
    expect(out).toEqual([...Array(20).keys()].map((n) => n * 2));
    expect(most).toBe(PROCESSES_AT_ONCE);
    expect(await inTurns([], async () => 1)).toEqual([]);
  });

  it("stops starting work once one has failed", async () => {
    const started: number[] = [];
    await expect(inTurns([0, 1, 2, 3, 4, 5], async (n) => { started.push(n); await later(); if (n === 1) throw new Error("no"); return n; })).rejects.toThrow("no");
    expect(started.length).toBeLessThan(6);
  });
});
