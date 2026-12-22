import { spawn } from "node:child_process";
import { resolveFfmpeg } from "./bin.js";

function run(args: string[], signal?: AbortSignal): Promise<{ ok: boolean; out: string }> {
  return new Promise((resolve) => {
    const child = spawn(resolveFfmpeg(), args, { stdio: ["ignore", "pipe", "ignore"], ...(signal ? { signal } : {}) });
    const chunks: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
    child.on("error", () => resolve({ ok: false, out: "" }));
    child.on("close", (code) => resolve({ ok: code === 0, out: Buffer.concat(chunks).toString("utf8") }));
  });
}

/** A frame that changes less than this share of the larger change beside it repeats the one before it. */
const HELD_UNDER = 0.35;
/** A clip with at least this share of repeated frames is already animated in held drawings: on twos it is half of them. */
const HELD_SHARE = 1 / 3;

/** Whether frame-to-frame changes are those of a clip that moves on every frame, as footage and 3D do, and not one drawn on held pictures. */
export function movesOnEveryFrame(changes: readonly number[]): boolean {
  // A clip where nothing changes has nothing to hold.
  if (changes.length < 4 || Math.max(...changes) <= 0) return false;
  // Each frame is measured against the ones beside it, not the whole clip: a shot that waits and then bursts into action has
  // many quiet frames, and none of them is held.
  const beside = (i: number) => Math.max(0, ...changes.slice(Math.max(0, i - 2), i), ...changes.slice(i + 1, i + 3));
  return changes.filter((change, i) => change < beside(i) * HELD_UNDER).length / changes.length < HELD_SHARE;
}

/** How much each frame differs from the one before it, on a small copy of the picture. Empty when the clip cannot be read. */
export async function frameChanges(input: string, signal?: AbortSignal): Promise<number[]> {
  const { ok, out } = await run(["-v", "error", "-i", input, "-an", "-vf", "scale=160:-2,signalstats,metadata=print:key=lavfi.signalstats.YDIF:file=-", "-f", "null", "-"], signal);
  // The first frame has none before it.
  return ok ? [...out.matchAll(/YDIF=([\d.]+)/g)].map((m) => Number(m[1])).slice(1) : [];
}

/**
 * A finished clip held at the pace its style is made at: `perSecond` new pictures a second, each kept on screen until the next.
 * Most video models draw a new picture for every frame whatever they are told, and a cel or clay film made that way moves like
 * 3D with a drawn surface. A few do hold their drawings when asked, and theirs are kept: holding them again would jerk. The
 * length, the frame rate and the sound stay. Returns false, and writes nothing to use, when the clip already holds its drawings
 * or cannot be read: the clip is then used as it came. Local ffmpeg only; not a paid call.
 */
export async function holdDrawings(input: string, output: string, perSecond: number, clip: { fps?: number | null; durationSec: number | null }, signal?: AbortSignal): Promise<boolean> {
  const { fps, durationSec } = clip;
  if (!fps || !durationSec || fps < perSecond * 1.5) return false;
  if (!movesOnEveryFrame(await frameChanges(input, signal))) return false;
  const held = `fps=${perSecond}:round=down:start_time=0,fps=${fps}:round=down,tpad=stop_mode=clone:stop_duration=1`;
  const { ok } = await run(["-v", "error", "-y", "-i", input, "-map", "0:v:0", "-map", "0:a:0?", "-vf", held, "-t", durationSec.toFixed(3), "-c:v", "libx264", "-crf", "16", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-c:a", "copy", "-movflags", "+faststart", output], signal);
  return ok;
}
