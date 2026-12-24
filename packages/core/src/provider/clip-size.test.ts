import { describe, expect, it } from "vitest";
import { clipSizeFor } from "./video-route.js";
import { REPLICATE_SCHEMA_SNAPSHOT } from "./replicate/snapshot.js";
import { videoLimitsFromSchema } from "./schema.js";

const sides = (least: number, most: number) => ({ pxRange: [least, most] as [number, number] });

describe("the size a clip is sent at", () => {
  it("a Kling 4.5 clip, 1284 by 716, goes to Kling O1 at 720 pixels high, in its own shape", () => {
    const { sourceClip } = videoLimitsFromSchema(REPLICATE_SCHEMA_SNAPSHOT["kwaivgi/kling-o1"], "kwaivgi/kling-o1");
    expect(sourceClip.pxRange).toEqual([720, 2160]);
    expect(clipSizeFor(sourceClip, { width: 1284, height: 716 })).toEqual({ width: 1292, height: 720 });
    expect(clipSizeFor(sourceClip, { width: 716, height: 1284 })).toEqual({ width: 720, height: 1292 });
  });

  it("a clip the model takes, or one whose size or limit nobody knows, is left alone", () => {
    expect(clipSizeFor(sides(720, 2160), { width: 1280, height: 720 })).toEqual({ width: 1280, height: 720 });
    expect(clipSizeFor({ pxRange: null }, { width: 64, height: 36 })).toEqual({ width: 64, height: 36 });
    expect(clipSizeFor(sides(720, 2160), { width: null, height: null })).toBeNull();
  });

  it("every fitted size is inside the limit, even, and the clip's own shape", () => {
    const limits = [sides(720, 2160), sides(340, 3850), sides(256, 1024), { pxRange: null, pxArea: [409600, 927408] as [number, number] }];
    for (const limit of limits) for (const [width, height] of [[1284, 716], [716, 1284], [854, 480], [3840, 2160], [1080, 1080], [499, 887], [320, 240]] as const) {
      const got = clipSizeFor(limit, { width, height });
      if (!got) throw new Error(`${width} by ${height} was not fitted to ${JSON.stringify(limit)}`);
      if (got.width !== width) expect([got.width % 2, got.height % 2]).toEqual([0, 0]);
      if (limit.pxRange) { expect(Math.min(got.width, got.height)).toBeGreaterThanOrEqual(limit.pxRange[0]); expect(Math.max(got.width, got.height)).toBeLessThanOrEqual(limit.pxRange[1]); }
      else { expect(got.width * got.height).toBeGreaterThanOrEqual(409600); expect(got.width * got.height).toBeLessThanOrEqual(927408); }
      expect(Math.abs(got.width / got.height - width / height)).toBeLessThan(0.02);
    }
  });

  it("a shape no size of which fits, and a clip Upscale would have to shrink, are not fitted", () => {
    expect(clipSizeFor(sides(720, 1024), { width: 1920, height: 720 })).toBeNull();
    expect(clipSizeFor(sides(256, 1024), { width: 1920, height: 1080 }, { shrink: false })).toBeNull();
    expect(clipSizeFor(sides(720, 2160), { width: 854, height: 480 }, { shrink: false })).toEqual({ width: 1282, height: 720 });
  });
});
