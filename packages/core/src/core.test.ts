import { describe, expect, it } from "vitest";
import { ManualClock } from "./clock.js";
import { RiffError, isRiffError, toRiffError } from "./errors.js";
import { isId, newId } from "./ids.js";
import { formatCost, formatUsd, usdToMicros } from "./money.js";
import { compareKeys, decodeCursor, encodeCursor, pageSorted } from "./page.js";
import { isStorageKey } from "./storage.js";

describe("ids", () => {
  it("are prefixed, valid and sort by creation time", () => {
    const clock = new ManualClock();
    const a = newId("job", clock);
    clock.advance(1);
    const b = newId("job", clock);
    expect(isId(a, "job")).toBe(true);
    expect(isId(a, "shot")).toBe(false);
    expect(a.slice(4, 14) < b.slice(4, 14)).toBe(true);
  });
});

describe("money", () => {
  it("converts provider amounts to whole micro-dollars", () => {
    expect(usdToMicros("0.0000035")).toBe(4);
    expect(usdToMicros(0.24)).toBe(240_000);
    expect(() => usdToMicros("abc")).toThrow();
  });
  it("never shows a non-zero cost as $0.00", () => {
    expect(formatUsd(0)).toBe("$0.00");
    expect(formatUsd(240_000)).toBe("$0.24");
    expect(formatUsd(3_000)).toBe("$0.003");
    expect(formatUsd(12_400_000)).toBe("$12.40");
  });
  it("shows Not reported when the provider sent no cost", () => {
    expect(formatCost(0, "not_reported")).toBe("Not reported");
    expect(formatCost(240_000, "reported")).toBe("$0.24");
    expect(formatCost(0, "not_reported", 10_000)).toBe("$0.01 est.");
    expect(formatCost(0, "not_reported", null)).toBe("Not reported");
    expect(formatCost(0, "settling", 10_000)).toBe("$0.01 est.");
  });
});

describe("pages", () => {
  it("round-trips cursors, including non-ASCII text", () => {
    expect(decodeCursor(encodeCursor(["2026-01-01T00:00:00.000Z", "Café ☕", 3]))).toEqual(["2026-01-01T00:00:00.000Z", "Café ☕", 3]);
    expect(() => decodeCursor("%%%")).toThrow(RiffError);
  });
  it("pages each item once", () => {
    const rows = Array.from({ length: 7 }, (_, i) => ({ k: i }));
    const first = pageSorted(rows, { limit: 3 }, (r) => [r.k], compareKeys);
    const second = pageSorted(rows, { limit: 3, cursor: first.nextCursor ?? "" }, (r) => [r.k], compareKeys);
    expect([...first.items, ...second.items].map((r) => r.k)).toEqual([0, 1, 2, 3, 4, 5]);
  });
});

describe("errors", () => {
  it("hides unknown errors behind plain copy", () => {
    const e = toRiffError(new Error("secret stack detail"));
    expect(e.code).toBe("internal");
    expect(e.message).not.toContain("secret");
    expect(isRiffError(new RiffError("timeout", "m", "h"), "timeout")).toBe(true);
    expect(new RiffError("timeout", "m", "h").retryable).toBe(true);
    expect(new RiffError("provider_auth", "m", "h").retryable).toBe(false);
  });
});

describe("storage keys", () => {
  it("allow safe relative keys only", () => {
    expect(isStorageKey("assets/u1/ast_01/original.mp4")).toBe(true);
    for (const k of ["", "/a", "a/../b", "a//b", "A.png", "a/", "a b"]) expect(isStorageKey(k)).toBe(false);
  });
});
