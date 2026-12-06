import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { planVideoPieces, RiffError, type CutHints, type IdentityMap, type ModelCapabilities, type Repository, type Storage, type VideoPieces } from "@riff/core";
import { resolveFfmpeg } from "../ffmpeg/bin.js";
import { probeMedia } from "../ffmpeg/poster.js";
import { readFileChunks, writeObjectFile } from "../ffmpeg/files.js";
export async function mediaProcess(args: string[], signal?: AbortSignal, line?: (value: string) => void): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    signal?.throwIfAborted();
    const child = spawn(resolveFfmpeg(), args, { stdio: ["ignore", "ignore", "pipe"] });
    let pending = "";
    child.stderr.on("data", (bytes: Buffer) => { pending += bytes.toString(); const lines = pending.split(/\r?\n/); pending = lines.pop()!.slice(-8192); for (const value of lines) line?.(value); });
    const cancel = () => child.kill("SIGTERM"); signal?.addEventListener("abort", cancel, { once: true });
    child.on("error", error => { signal?.removeEventListener("abort", cancel); reject(error); });
    child.on("close", code => { signal?.removeEventListener("abort", cancel); if (signal?.aborted) reject(signal.reason); else if (code) reject(new RiffError("invalid_input", "The local clip analysis failed.", "Use another clip.")); else resolve(); });
  });
}
export async function detectCutHints(path: string): Promise<CutHints> {
  const hints: CutHints = { shots: [], pauses: [] };
  const probe = await probeMedia(path);
  let pauseStart = 0;
  await mediaProcess(["-i", path, "-vf", "select=gt(scene\\,0.3),showinfo", ...(probe.hasAudio ? ["-af", "silencedetect=noise=-35dB:d=0.25"] : []), "-f", "null", "-"], undefined, line => {
    const scene = /pts_time:([\d.]+)/.exec(line); if (scene) hints.shots.push(Number(scene[1]));
    const start = /silence_start: ([\d.]+)/.exec(line); if (start) pauseStart = Number(start[1]);
    const end = /silence_end: ([\d.]+)/.exec(line); if (end) hints.pauses.push((pauseStart + Number(end[1])) / 2);
  });
  return hints;
}
export async function freezePiecePlan(opts: { recast?: boolean; map?: IdentityMap; caps: ModelCapabilities; durationSec: number; references: unknown[]; repository: Repository; storage: Storage; dataDir: string }): Promise<VideoPieces | undefined> {
  if (!opts.map) return undefined;
  const source = opts.map.sourceAssetId ? await opts.repository.getAsset(opts.map.sourceAssetId) : null;
  let hints: CutHints = { shots: [], pauses: [] };
  if (source) {
    const directory = join(opts.dataDir, opts.map.analysisKey);
    const path = join(directory, "source.mp4");
    await writeObjectFile(opts.storage, source.storageKey, path);
    const hash = createHash("sha256"); for await (const bytes of readFileChunks(path)) hash.update(bytes);
    if (hash.digest("hex") !== opts.map.sourceHash) throw new RiffError("invalid_input", "The frozen source changed.", "Start a new take.");
    try { hints = JSON.parse(await readFile(join(directory, "cuts-2.json"), "utf8")) as CutHints; }
    catch { hints = await detectCutHints(path); await writeFile(join(directory, "cuts-2.json"), JSON.stringify(hints)); }
  }
  const plan = planVideoPieces({ durationSec: Math.max(opts.durationSec, source?.durationSec ?? 0), caps: opts.caps, hasSource: Boolean(source), sourceBytes: source?.bytes, hasReferences: opts.references.length > 0, map: opts.map, hints });
  return opts.recast || plan.pieces.length > 1 ? plan : undefined;
}
export async function cutVideoPiece(input: string, output: string, startSec: number, durationSec: number, signal: AbortSignal) {
  await mediaProcess(["-y", "-ss", String(startSec), "-i", input, "-t", String(durationSec), "-map", "0:v:0", "-map", "0:a?", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", output], signal);
}
