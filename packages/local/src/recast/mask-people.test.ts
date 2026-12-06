import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { resolveFfmpeg } from "../ffmpeg/bin.js";
import { maskPeople } from "./mask-people.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function png(path: string, vf: string): void {
  const r = spawnSync(
    resolveFfmpeg(),
    ["-y", "-f", "lavfi", "-i", "color=c=0xCC0000:s=64x32:d=0.04", "-vf", vf, "-frames:v", "1", path],
    { encoding: "utf8" },
  );
  expect(r.status).toBe(0);
}

function lum(path: string, x: number, dir: string): number {
  const raw = join(dir, `l-${x}.rgb`);
  const r = spawnSync(
    resolveFfmpeg(),
    ["-y", "-i", path, "-vf", `crop=1:1:${x}:16`, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "gray", raw],
    { encoding: "utf8" },
  );
  expect(r.status).toBe(0);
  return readFileSync(raw)[0] ?? 0;
}

describe("mask people", () => {
  it("blacks out the person so Describe never sees them", async () => {
    const dir = mkdtempSync(join(tmpdir(), "riff-maskp-"));
    dirs.push(dir);
    const frame = join(dir, "frame.png");
    const mask = join(dir, "mask.png");
    const out = join(dir, "out.png");
    png(frame, "null");
    png(mask, "geq=lum='if(lt(X,32),0,255)':cb=128:cr=128,format=gray");
    await maskPeople(frame, mask, out);
    expect(lum(out, 8, dir)).toBeGreaterThan(40);
    expect(lum(out, 56, dir)).toBeLessThan(16);
  }, 20_000);
});
