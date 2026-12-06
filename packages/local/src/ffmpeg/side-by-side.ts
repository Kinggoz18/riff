import { spawn } from "node:child_process";
import { RiffError } from "@riff/core";
import { resolveFfmpeg } from "./bin.js";

const FAIL = () => new RiffError("internal", "The side-by-side clip could not be made.", "Try the export again.");

/** ffmpeg arguments for two clips shown next to each other at one height. Audio comes from the left clip only, when it has any. */
export function sideBySideArgs(opts: { left: string; right: string; out: string; height?: number; leftHasAudio?: boolean }): string[] {
  const h = Math.max(2, Math.floor((opts.height ?? 720) / 2) * 2);
  const filter = `[0:v]scale=-2:${h},setsar=1,fps=30[l];[1:v]scale=-2:${h},setsar=1,fps=30[r];[l][r]hstack=inputs=2:shortest=1[v]`;
  return [
    "-y", "-i", opts.left, "-i", opts.right, "-filter_complex", filter, "-map", "[v]",
    ...(opts.leftHasAudio ? ["-map", "0:a:0", "-c:a", "aac", "-shortest"] : ["-an"]),
    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart", opts.out,
  ];
}

/** Makes the side-by-side file locally. No provider and no cost. */
export function makeSideBySide(opts: { left: string; right: string; out: string; height?: number; leftHasAudio?: boolean }): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(resolveFfmpeg(), sideBySideArgs(opts), { stdio: ["ignore", "ignore", "pipe"] });
    const timer = setTimeout(() => { child.kill("SIGKILL"); reject(FAIL()); }, 120_000);
    child.on("error", () => { clearTimeout(timer); reject(FAIL()); });
    child.on("close", (code) => { clearTimeout(timer); if (code === 0) resolve(); else reject(FAIL()); });
  });
}
