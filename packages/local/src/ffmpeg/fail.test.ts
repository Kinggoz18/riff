import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ffmpegReason, videoFailed } from "./fail.js";
import { runFfmpeg } from "./stitch.js";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

describe("a video step that fails", () => {
  it("never tells anyone to pay for a shot again, and keeps the reason for the log", () => {
    const error = videoFailed({ code: null, signal: "SIGKILL", said: "frame= 12" });
    expect(`${error.message} ${error.hint}`).not.toMatch(/reshoot|shot/i);
    expect(ffmpegReason(error)).toBe("killed SIGKILL");
    expect(ffmpegReason(videoFailed({ code: 1, said: "a\n/srv/riff/tmp/job_1/normalized-3.mp4: Invalid data found\n" }))).toBe("exit 1: normalized-3.mp4: Invalid data found");
    expect(ffmpegReason(videoFailed())).toBeNull();
    expect(ffmpegReason(new Error("other"))).toBeNull();
  });

  it("carries what ffmpeg itself said", async () => {
    const dir = mkdtempSync(join(tmpdir(), "riff-fail-")); dirs.push(dir);
    const error = await runFfmpeg(["-y", "-i", join(dir, "missing.mp4"), join(dir, "out.mp4")], {}).then(() => null, (e: unknown) => e);
    expect(ffmpegReason(error)).toMatch(/^exit \d+: .*missing\.mp4|No such file/);
    expect(ffmpegReason(error)).not.toContain(dir);
  });
});
