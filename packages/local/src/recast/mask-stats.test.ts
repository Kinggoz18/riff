import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { fakeMaskBytes } from "@riff/core/testing";
import { resolveFfmpeg } from "../ffmpeg/bin.js";
import { assertPeopleMasked, cleanPeopleMask, countInstances, maskCoverage, peopleBoxes, readGray } from "./mask-stats.js";
import { maskPeople } from "./mask-people.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("mask stats", () => {
  it("reads off-center coverage from the fake people mask", async () => {
    const dir = mkdtempSync(join(tmpdir(), "riff-mask-stats-"));
    dirs.push(dir);
    const path = join(dir, "mask.png");
    writeFileSync(path, fakeMaskBytes());
    const gray = await readGray(path);
    expect(gray.width).toBe(32);
    expect(gray.height).toBe(32);
    const coverage = maskCoverage(gray.pixels);
    expect(coverage).toBeGreaterThan(0.2);
    expect(coverage).toBeLessThan(0.3);
    expect(countInstances(gray.pixels, gray.width, gray.height)).toBe(1);
  }, 20_000);

  it("counts two separate people blobs", async () => {
    const dir = mkdtempSync(join(tmpdir(), "riff-mask-group-"));
    dirs.push(dir);
    const path = join(dir, "group.png");
    const r = spawnSync(
      resolveFfmpeg(),
      [
        "-y",
        "-f",
        "lavfi",
        "-i",
        "color=c=black:s=64x32:d=0.04",
        "-vf",
        "geq=lum='if(lt(X,12)*lt(Y,16),255,if(gt(X,48)*gt(Y,16),255,0))':cb=128:cr=128,format=gray",
        "-frames:v",
        "1",
        path,
      ],
      { encoding: "utf8" },
    );
    expect(r.status).toBe(0);
    const gray = await readGray(path);
    expect(countInstances(gray.pixels, gray.width, gray.height)).toBe(2);
    expect(peopleBoxes(gray.pixels, gray.width, gray.height)).toHaveLength(2);
  }, 20_000);

  it("drops tiny and thin blobs and keeps a large person on the frame edge", () => {
    const width = 32;
    const height = 32;
    const pixels = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) for (let x = 0; x < 4; x++) pixels[y * width + x] = 255;
    for (let y = 4; y < 28; y++) for (let x = 6; x < 19; x++) pixels[y * width + x] = 255;
    for (let y = 2; y < 4; y++) for (let x = 22; x < 24; x++) pixels[y * width + x] = 255;
    const cleaned = cleanPeopleMask(pixels, width, height);
    expect(cleaned.dropped).toBeGreaterThan(0);
    expect(cleaned.area).toBeGreaterThan(0);
    for (let y = 0; y < height; y++) expect(cleaned.pixels[y * width]).toBe(0);
    const edge = new Uint8Array(width * height);
    for (let y = 4; y < 28; y++) for (let x = 0; x < 16; x++) edge[y * width + x] = 255;
    const kept = cleanPeopleMask(edge, width, height);
    expect(kept.dropped).toBe(0);
    expect(kept.pixels[4 * width]).toBe(255);
    expect(kept.area).toBeGreaterThan(width * height * 0.1);
  });

  it("rejects a frame that still shows a person in the mask", async () => {
    const dir = mkdtempSync(join(tmpdir(), "riff-unmasked-"));
    dirs.push(dir);
    const frame = join(dir, "frame.png");
    const mask = join(dir, "mask.png");
    writeFileSync(mask, fakeMaskBytes());
    const made = spawnSync(
      resolveFfmpeg(),
      ["-y", "-f", "lavfi", "-i", "color=c=0xCC0000:s=32x32:d=0.04", "-frames:v", "1", frame],
      { encoding: "utf8" },
    );
    expect(made.status).toBe(0);
    await expect(assertPeopleMasked(frame, mask, dir)).rejects.toThrow(/unmasked person/i);
    const out = join(dir, "masked.png");
    await maskPeople(frame, mask, out);
    await assertPeopleMasked(out, mask, dir);
  }, 20_000);
});
