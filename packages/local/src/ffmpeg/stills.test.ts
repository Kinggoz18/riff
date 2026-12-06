import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { resolveFfmpeg } from "./bin.js";
import { extractPercentFrames, extractStills } from "./stills.js";

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("extractStills", () => {
  it("writes one still per second up to 12", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "riff-stills-"));
    dirs.push(dir);
    const video = path.join(dir, "clip.mp4");
    const made = spawnSync(
      resolveFfmpeg(),
      ["-y", "-f", "lavfi", "-i", "testsrc=duration=3:size=64x64:rate=25", "-pix_fmt", "yuv420p", video],
      { encoding: "utf8", timeout: 20_000 },
    );
    expect(made.status, made.stderr).toBe(0);
    const out = path.join(dir, "frames");
    const files = await extractStills({ inputPath: video, outputDir: out });
    expect(files.length).toBe(3);
    expect(files.every((f) => f.endsWith(".png"))).toBe(true);
  }, 30_000);

  it("three frame paths are written", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "riff-qa-frames-"));
    dirs.push(dir);
    const video = path.join(dir, "clip.mp4");
    const made = spawnSync(
      resolveFfmpeg(),
      ["-y", "-f", "lavfi", "-i", "testsrc=duration=2:size=64x64:rate=25", "-pix_fmt", "yuv420p", video],
      { encoding: "utf8", timeout: 20_000 },
    );
    expect(made.status, made.stderr).toBe(0);
    const out = path.join(dir, "qa");
    const files = await extractPercentFrames({ inputPath: video, outputDir: out });
    expect(files).toHaveLength(3);
    expect(files.every((f) => f.endsWith(".png"))).toBe(true);
  }, 30_000);
});
