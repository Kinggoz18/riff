import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { resolveFfmpeg } from "./bin.js";
import { extractChainFrame, pickChainFrame, sharpness } from "./chain-frame.js";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

describe("the frame a continue shot starts from", () => {
  it("is the last frame unless an earlier one is clearly sharper", () => {
    expect(pickChainFrame([10, 10, 10])).toBe(2);
    expect(pickChainFrame([10, 11, 10.5])).toBe(2);
    expect(pickChainFrame([10, 13, 9])).toBe(1);
    expect(pickChainFrame([14, 13, 9])).toBe(1);
    expect(pickChainFrame([20, 13, 9])).toBe(0);
    expect(pickChainFrame([])).toBe(-1);
  });
  it("scores detail higher than a flat or smeared picture", () => {
    const flat = { width: 4, height: 4, pixels: new Uint8Array(16).fill(100) };
    const edges = { width: 4, height: 4, pixels: Uint8Array.from({ length: 16 }, (_, i) => (i % 2 ? 200 : 0)) };
    expect(sharpness(flat)).toBe(0);
    expect(sharpness(edges)).toBeGreaterThan(50);
  });
  it("skips a blurred ending on a real clip and says how far before the end the frame sits", async () => {
    const dir = mkdtempSync(join(tmpdir(), "riff-chain-")); dirs.push(dir);
    const make = (name: string, filter: string) => {
      const path = join(dir, name);
      expect(spawnSync(resolveFfmpeg(), ["-y", "-f", "lavfi", "-i", "testsrc=size=320x180:rate=24:duration=1", "-vf", filter, "-pix_fmt", "yuv420p", path]).status).toBe(0);
      return path;
    };
    const blurred = await extractChainFrame(make("blur.mp4", "boxblur=luma_radius=12:enable='gte(t,0.92)'"), join(dir, "a.png"), join(dir, "a"), 24);
    expect(blurred.ok).toBe(true);
    expect(blurred.offsetMs).toBeGreaterThan(0);
    expect(blurred.offsetMs).toBeLessThan(300);
    const sharp = await extractChainFrame(make("sharp.mp4", "null"), join(dir, "b.png"), join(dir, "b"), 24);
    expect(sharp).toEqual({ ok: true, offsetMs: 0 });
    expect(existsSync(join(dir, "b.png"))).toBe(true);
  });
});
