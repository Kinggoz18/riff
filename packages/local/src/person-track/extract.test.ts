import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { fakeClipBytes } from "@riff/core/testing";
import { extractStills } from "../ffmpeg/stills.js";
import { probeMedia } from "../ffmpeg/poster.js";
it("extracts bounded-size analysis frames with the actual media binary", async () => {
  const directory = await mkdtemp(join(tmpdir(), "riff-person-frames-"));
  try {
    const path = join(directory, "source.mp4"); await writeFile(path, fakeClipBytes());
    const frames = await extractStills({ inputPath: path, outputDir: join(directory, "frames"), fps: 1, maxFrames: 3, maxSide: 32 });
    expect(frames.length).toBeGreaterThan(0);
    const frame = await probeMedia(frames[0]!);
    expect(Math.max(frame.width!, frame.height!)).toBeLessThanOrEqual(32);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
