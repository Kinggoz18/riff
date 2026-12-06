import { mkdtempSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { measureFindings } from "@riff/core";
import { resolveFfmpeg } from "./bin.js";
import { measureClip } from "./measures.js";
import { extractFramesAt } from "./stills.js";

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

/** A small moving test picture, then the last frame held for `holdSec`. */
function clip(holdSec: number): { dir: string; file: string } {
  const dir = mkdtempSync(join(tmpdir(), "riff-measure-"));
  dirs.push(dir);
  const file = join(dir, "take.mp4");
  const pad = holdSec > 0 ? `,tpad=stop_mode=clone:stop_duration=${holdSec}` : "";
  const r = spawnSync(resolveFfmpeg(), ["-y", "-f", "lavfi", "-i", "testsrc2=s=160x120:d=2:r=24", "-vf", `format=yuv420p${pad}`, "-c:v", "libx264", "-preset", "ultrafast", file], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stderr);
  return { dir, file };
}

describe("measuring a take on this computer", () => {
  it("flags a take whose last stretch stands still", async () => {
    const { dir, file } = clip(1.5);
    const m = await measureClip({ inputPath: file, workDir: join(dir, "m") });
    expect(m.durationSec).toBeGreaterThan(3.3);
    const tail = measureFindings(m).find((f) => f.kind === "still-tail");
    expect(tail).toBeDefined();
    expect(tail!.kind === "still-tail" && tail!.seconds).toBeGreaterThan(1.2);
    expect(m.motion).toBeGreaterThan(0);
  }, 30_000);

  it("finds no dead tail in a take that moves to the end", async () => {
    const { dir, file } = clip(0);
    const m = await measureClip({ inputPath: file, workDir: join(dir, "m") });
    expect(measureFindings(m).some((f) => f.kind === "still-tail" || f.kind === "still-head")).toBe(false);
  }, 30_000);

  it("takes stills at the asked times", async () => {
    const { dir, file } = clip(0);
    const frames = await extractFramesAt({ inputPath: file, outputDir: join(dir, "f"), times: [0.25, 1, 1.75] });
    expect(frames).toHaveLength(3);
  }, 30_000);
});
