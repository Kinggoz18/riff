import { spawn } from "node:child_process";

import { resolveFfmpeg } from "../ffmpeg/bin.js";
import { videoFailed } from "../ffmpeg/fail.js";

/** Black out light regions of the people mask so Describe never sees an unmasked person. */
export async function maskPeople(framePath: string, maskPath: string, outputPath: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(
      resolveFfmpeg(),
      [
        "-y",
        "-i",
        framePath,
        "-i",
        maskPath,
        "-filter_complex",
        "[1][0]scale2ref[m][f];[m]format=gray[g];[f][g]blend=all_expr='if(gt(B,16),0,A)'",
        "-frames:v",
        "1",
        outputPath,
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    child.on("error", () => reject(videoFailed()));
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(videoFailed());
    });
  });
}
