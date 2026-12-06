import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { resolveFfmpeg } from "./bin.js";
import { hasAlpha, renderAlphaWebm } from "./matte.js";
import { probeMedia } from "./poster.js";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
const scratch = () => { const dir = mkdtempSync(path.join(tmpdir(), "riff-matte-")); dirs.push(dir); return dir; };
function ff(args: string[]) { const r = spawnSync(resolveFfmpeg(), ["-y", ...args], { encoding: "utf8", timeout: 30_000 }); expect(r.status, r.stderr).toBe(0); }
/** Decode with the alpha-aware decoder and read one pixel's alpha. */
function alphaAt(file: string, x: number, y: number, at = 0.3): number {
  const r = spawnSync(resolveFfmpeg(), ["-c:v", "libvpx-vp9", "-ss", String(at), "-i", file, "-frames:v", "1", "-pix_fmt", "rgba", "-f", "rawvideo", "pipe:1"], { timeout: 30_000, maxBuffer: 1 << 24 });
  return r.stdout[(y * 128 + x) * 4 + 3]!;
}

describe("alpha WebM from a matte or from a transparent result", () => {
  it("merges a black-and-white matte into the original footage and keeps its sound", async () => {
    const dir = scratch();
    const source = path.join(dir, "source.mp4"), matte = path.join(dir, "matte.mp4"), out = path.join(dir, "out.webm");
    ff(["-f", "lavfi", "-i", "testsrc=duration=1:size=128x72:rate=25", "-f", "lavfi", "-i", "sine=frequency=440:duration=1", "-pix_fmt", "yuv420p", "-shortest", source]);
    // White left half (subject), black right half (background).
    ff(["-f", "lavfi", "-i", "color=c=black:s=128x72:d=1:r=25", "-vf", "drawbox=x=0:y=0:w=64:h=72:color=white:t=fill", "-pix_fmt", "yuv420p", matte]);
    expect(await hasAlpha(matte)).toBe(false);
    expect((await renderAlphaWebm({ source, result: matte, output: out })).viaMatte).toBe(true);
    expect(await hasAlpha(out)).toBe(true);
    expect(alphaAt(out, 10, 36)).toBeGreaterThan(240);
    expect(alphaAt(out, 120, 36)).toBeLessThan(15);
    const probe = await probeMedia(out);
    expect(probe.width).toBe(128);
    expect(probe.hasAudio).toBe(true);
  }, 90_000);

  it("re-encodes a result that already has transparency without merging", async () => {
    const dir = scratch();
    const source = path.join(dir, "source.mp4"), clear = path.join(dir, "clear.webm"), out = path.join(dir, "out.webm");
    ff(["-f", "lavfi", "-i", "testsrc=duration=1:size=128x72:rate=25", "-pix_fmt", "yuv420p", source]);
    ff(["-f", "lavfi", "-i", "color=c=red:s=128x72:d=1:r=25,format=yuva420p,geq=lum='lum(X,Y)':cb='cb(X,Y)':cr='cr(X,Y)':a='if(lt(X,64),255,0)'", "-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p", "-auto-alt-ref", "0", clear]);
    expect(await hasAlpha(clear)).toBe(true);
    expect((await renderAlphaWebm({ source, result: clear, output: out })).viaMatte).toBe(false);
    expect(alphaAt(out, 10, 36)).toBeGreaterThan(240);
    expect(alphaAt(out, 120, 36)).toBeLessThan(15);
  }, 90_000);
});
