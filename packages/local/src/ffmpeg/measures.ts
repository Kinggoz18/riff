import { spawn } from "node:child_process";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { clipMeasures, RiffError, STILL_MIN_SEC, type ClipMeasures } from "@riff/core";
import { resolveFfmpeg } from "./bin.js";
import { probeMedia } from "./poster.js";

const FAIL = () => new RiffError("internal", "The take could not be measured.", "Score this take again.", { retryable: true });

/**
 * One local pass over a take: where it stands still, where it goes blank, where it cuts and how much it moves. Free, and run on
 * every take that is checked. Worker-only; never on a request path.
 */
export async function measureClip(opts: { inputPath: string; workDir: string }): Promise<ClipMeasures> {
  const probe = await probeMedia(opts.inputPath);
  if (probe.durationSec === null || !(probe.durationSec > 0)) throw FAIL();
  await mkdir(opts.workDir, { recursive: true });
  const scoresPath = path.join(opts.workDir, "scene-scores.txt");
  const filter = [
    `freezedetect=n=-60dB:d=${STILL_MIN_SEC}`,
    "blackdetect=d=0.1:pix_th=0.10",
    // How far each frame is from the one before it, written beside its scene score. It changes no frame, so nothing else reads differently.
    "signalstats",
    "select='gte(scene\\,0)'",
    `metadata=print:file=${scoresPath.replace(/\\/g, "/").replace(/:/g, "\\:")}`,
  ].join(",");
  const log = await new Promise<string>((resolve, reject) => {
    const child = spawn(resolveFfmpeg(), ["-hide_banner", "-nostats", "-i", opts.inputPath, "-an", "-vf", filter, "-f", "null", "-"], { stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    child.stderr.on("data", (chunk: Buffer) => { err += chunk.toString("utf8"); if (err.length > 2_000_000) err = err.slice(-1_000_000); });
    child.on("error", () => reject(FAIL()));
    child.on("close", (code) => (code === 0 ? resolve(err) : reject(FAIL())));
  });
  const scores = await readFile(scoresPath, "utf8").catch(() => "");
  return clipMeasures({ durationSec: probe.durationSec, log, scores });
}
