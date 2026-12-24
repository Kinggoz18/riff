import { describe, expect, it } from "vitest";
import { applyReshootHint, LIVING, reshootSeed, weakestAxis } from "./reshoot-hint.js";

describe("reshoot hint", () => {
  it("picks the weakest axis, identity first on a tie", () => {
    expect(weakestAxis({ identity: 40, style: 60, motion: 80 })).toBe("identity");
    expect(weakestAxis({ identity: 70, style: 50, motion: 80 })).toBe("style");
    expect(weakestAxis({ identity: 70, style: 70, motion: 30 })).toBe("motion");
    expect(weakestAxis({ identity: 50, style: 50, motion: 50 })).toBe("identity");
  });

  it("appends one clause and replaces a clause from an earlier take", () => {
    const first = applyReshootHint("A man walks.", "identity", { stylePhrase: null, cap: 1000 });
    expect(first).toContain("Keep the character's face, hair and outfit");
    const second = applyReshootHint(first, "motion", { stylePhrase: null, cap: 1000 });
    expect(second).toBe("A man walks. Slow, steady, natural movement.");
  });

  it("asks a fight for more of it, never for less, and replaces its own clause too", () => {
    const livelier = "Faster and harder.";
    const next = applyReshootHint("A man lunges.", "motion", { stylePhrase: null, cap: 1000, motion: livelier });
    expect(next).toBe("A man lunges. Faster and harder.");
    expect(applyReshootHint(next, "identity", { stylePhrase: null, cap: 1000, motion: livelier })).toBe("A man lunges. Keep the character's face, hair and outfit as in the reference images.");
  });

  it("asks a take that stood still for life and not for calm, and one after the other never for both", () => {
    const still = applyReshootHint("A man waits.", "motion", { stylePhrase: null, cap: 1000, motion: LIVING });
    expect(still).toBe(`A man waits. ${LIVING}`);
    expect(LIVING).not.toMatch(/slow|steady/i);
    expect(applyReshootHint(still, "motion", { stylePhrase: null, cap: 1000 })).toBe("A man waits. Slow, steady, natural movement.");
  });

  it("restates the style phrase and skips it when there is none", () => {
    expect(applyReshootHint("A man walks.", "style", { stylePhrase: "Cel shaded", cap: 1000 })).toBe("A man walks. Cel shaded.");
    expect(applyReshootHint("A man walks.", "style", { stylePhrase: null, cap: 1000 })).toBe("A man walks.");
  });

  it("drops the clause when it would pass the cap", () => {
    const long = "x".repeat(990);
    expect(applyReshootHint(long, "identity", { stylePhrase: null, cap: 1000 })).toBe(long);
  });

  it("changes the seed unless it is fixed", () => {
    expect(reshootSeed(100, 2, false)).not.toBe(100);
    expect(reshootSeed(100, 2, true)).toBe(100);
    expect(reshootSeed(null, 2, false)).toBeNull();
  });
});
