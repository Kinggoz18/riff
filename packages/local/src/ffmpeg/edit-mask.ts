import { spawn } from "node:child_process";
import { RiffError, type EditRegion } from "@riff/core";
import { resolveFfmpeg } from "./bin.js";

/** A black picture the size of the clip with the marked region white, for edit models that take a mask. Local; no cost. */
export function makeRegionMask(opts: { width: number; height: number; region: EditRegion; out: string }): Promise<void> {
  const w = Math.max(2, Math.round(opts.width)), h = Math.max(2, Math.round(opts.height));
  const px = (v: number, total: number) => Math.max(0, Math.min(total, Math.round(v * total)));
  const filter = `color=c=black:s=${w}x${h}:d=1,drawbox=x=${px(opts.region.x, w)}:y=${px(opts.region.y, h)}:w=${Math.max(1, px(opts.region.w, w))}:h=${Math.max(1, px(opts.region.h, h))}:color=white:t=fill`;
  return new Promise((resolve, reject) => {
    const child = spawn(resolveFfmpeg(), ["-y", "-f", "lavfi", "-i", filter, "-frames:v", "1", opts.out], { stdio: ["ignore", "ignore", "ignore"] });
    const fail = () => reject(new RiffError("internal", "The marked area could not be prepared.", "Try again."));
    child.on("error", fail);
    child.on("close", (code) => (code === 0 ? resolve() : fail()));
  });
}
