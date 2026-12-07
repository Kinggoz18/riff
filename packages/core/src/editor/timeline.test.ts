import { describe, expect, it } from "vitest";
import { clampTrim, formatTrimTc, positionInSequence, nextPlayableShotId, SEQUENCE_FPS, shotSpanMs, snapToFrame, timelineDuration } from "./timeline.js";

describe("timelineDuration", () => {
  it("sums trimmed spans and treats a null out as the clip end", () => {
    expect(
      timelineDuration([
        { trimInMs: 0, trimOutMs: null, durationMs: 4000 },
        { trimInMs: 500, trimOutMs: 2500, durationMs: 4000 },
      ]),
    ).toBe(6000);
    expect(shotSpanMs({ trimInMs: 800, trimOutMs: 400, durationMs: 4000 })).toBe(0);
    expect(formatTrimTc(0)).toBe("0:00.0");
    expect(formatTrimTc(1500)).toBe("0:01.5");
    expect(clampTrim({ trimInMs: 0, trimOutMs: null, durationMs: 1000 }, { inMs: 200 })).toEqual({
      trimInMs: 200,
      trimOutMs: null,
    });
    expect(clampTrim({ trimInMs: 0, trimOutMs: null, durationMs: 1000 }, { outMs: 400 })).toEqual({
      trimInMs: 0,
      trimOutMs: 400,
    });
  });
});

describe("nextPlayableShotId", () => {
  it("two-shot playback crosses the cut", () => {
    expect(
      nextPlayableShotId(
        [
          { id: "sht_a", assetId: "ast_a" },
          { id: "sht_b", assetId: "ast_b" },
        ],
        "sht_a",
      ),
    ).toBe("sht_b");
    expect(
      nextPlayableShotId(
        [
          { id: "sht_a", assetId: "ast_a" },
          { id: "sht_b", assetId: "ast_b" },
        ],
        "sht_b",
      ),
    ).toBeNull();
    expect(
      nextPlayableShotId(
        [
          { id: "sht_a", assetId: "ast_a" },
          { id: "sht_gap", missing: true, assetId: null },
          { id: "sht_c", assetId: "ast_c" },
        ],
        "sht_a",
      ),
    ).toBe("sht_c");
  });
});

it("keeps a positive source span when the In handle reaches an open end", () => {
  const trimmed = clampTrim({ trimInMs: 0, trimOutMs: null, durationMs: 1000 }, { inMs: 1000 });
  expect(trimmed).toEqual({ trimInMs: 999, trimOutMs: null });
  expect(shotSpanMs({ ...trimmed, durationMs: 1000 })).toBe(1);
});

it("keeps the same source frame after reordering, trimming earlier clips and restoring order", () => {
  const a = { id: "a", trimInMs: 0, trimOutMs: null, durationMs: 3200 };
  const b = { ...a, id: "b" }; const c = { ...a, id: "c" };
  expect(positionInSequence([a, b, c], "c", 400)).toEqual({ sourceMs: 400, timelineMs: 6800 });
  expect(positionInSequence([a, c, b], "c", 400)).toEqual({ sourceMs: 400, timelineMs: 3600 });
  expect(positionInSequence([{ ...a, trimOutMs: 1000 }, c, b], "c", 400)).toEqual({ sourceMs: 400, timelineMs: 1400 });
  expect(positionInSequence([a, b, c], "c", 400)).toEqual({ sourceMs: 400, timelineMs: 6800 });
});
it("clamps source position to the retained range and rejects an absent clip", () => {
  const source = [{ id: "a", durationMs: 3200, trimInMs: 1800, trimOutMs: 2400 }];
  expect(positionInSequence(source, "a", 100)).toEqual({ sourceMs: 1800, timelineMs: 0 });
  expect(positionInSequence(source, "a", 3000)).toEqual({ sourceMs: 2399, timelineMs: 599 });
  expect(positionInSequence(source, "missing", 0)).toBeNull();
});

describe("the playhead's frames", () => {
  it("snaps a time to the nearest frame of the cut, never before the start", () => {
    expect(SEQUENCE_FPS).toBe(30);
    expect(snapToFrame(0)).toBe(0);
    expect(snapToFrame(10)).toBe(0);
    expect(snapToFrame(20)).toBe(33);
    expect(snapToFrame(1000)).toBe(1000);
    expect(snapToFrame(3201)).toBe(3200);
    expect(snapToFrame(-50)).toBe(0);
  });
});
