import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { resolveFfmpeg, resolveFfprobe } from "./bin.js";
import { makeSideBySide, sideBySideArgs } from "./side-by-side.js";

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

function clip(dir: string, name: string, size: string, source = "testsrc") {
  const out = path.join(dir, name);
  const r = spawnSync(resolveFfmpeg(), ["-y", "-f", "lavfi", "-i", `${source}=duration=1:size=${size}:rate=25`, "-pix_fmt", "yuv420p", out], { timeout: 20_000 });
  expect(r.status).toBe(0);
  return out;
}

describe("side by side", () => {
  it("builds one hstack at an even height, silent unless the left clip has sound", () => {
    expect(sideBySideArgs({ left: "a", right: "b", out: "o", height: 361 }).join(" ")).toContain("scale=-2:360");
    expect(sideBySideArgs({ left: "a", right: "b", out: "o" })).toContain("-an");
    expect(sideBySideArgs({ left: "a", right: "b", out: "o", leftHasAudio: true })).toContain("0:a:0");
  });
  it("writes a clip as wide as both sides together", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "riff-sbs-"));
    dirs.push(dir);
    const left = clip(dir, "l.mp4", "128x72");
    const right = clip(dir, "r.mp4", "72x128", "smptebars");
    const out = path.join(dir, "out.mp4");
    await makeSideBySide({ left, right, out, height: 72 });
    expect(statSync(out).size).toBeGreaterThan(500);
    const probe = spawnSync(resolveFfprobe(), ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", out], { encoding: "utf8" });
    const [w, h] = probe.stdout.trim().split(",").map(Number);
    expect(h).toBe(72);
    expect(w).toBe(128 + 40);
  }, 60_000);
});
