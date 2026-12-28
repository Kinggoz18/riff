import { spawn } from "node:child_process";
import { atRate, resolveFfmpeg } from "./bin.js";

function run(args: string[]): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn(resolveFfmpeg(), args, { stdio: ["ignore", "ignore", "ignore"] });
    child.on("error", () => resolve(false));
    child.on("close", (code) => resolve(code === 0));
  });
}

const secs = (n: number) => (Math.round(n * 1000) / 1000).toFixed(3);

/** One span of a clip as its own picture-only clip, re-encoded so it starts exactly on its first frame. Local ffmpeg only. */
export function cutSpan(input: string, out: string, startSec: number, endSec: number): Promise<boolean> {
  return run(["-y", "-ss", secs(startSec), "-i", input, "-t", secs(endSec - startSec), "-map", "0:v:0", "-an", "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", out]);
}

/**
 * Puts an edited span back into its clip: the part before, the edit, the part after. The edit is fitted to the clip's size and
 * frame rate and held or cut to the span's exact length, so nothing after it moves, and the clip's own sound plays under all
 * of it. A model that returns a slightly shorter or longer clip still lands on the same frames.
 */
export function spliceSpan(source: string, edited: string, out: string, span: { startSec: number; endSec: number }, info: { width: number; height: number; fps: number; durationSec: number; hasAudio: boolean; /** The edit is the clip's shape but for a sliver, so it fills the frame (`nearlyFills`). */ fills?: boolean; /** The edited part's own sound goes under it (lip sync); the clip's sound, or silence, around it. */ editedAudio?: boolean }): Promise<boolean> {
  const { width: w, height: h } = info;
  const fps = info.fps > 0 ? info.fps : 24;
  const dur = span.endSec - span.startSec;
  const norm = `fps=${fps},scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2,setsar=1,format=yuv420p`;
  const fitted = info.fills ? `fps=${fps},scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},setsar=1,format=yuv420p` : norm;
  const parts: string[] = [];
  const labels: string[] = [];
  if (span.startSec > 0.01) { parts.push(`[0:v]trim=0:${secs(span.startSec)},setpts=PTS-STARTPTS,${norm}[a]`); labels.push("[a]"); }
  parts.push(`[1:v]${fitted},tpad=stop_mode=clone:stop_duration=${secs(dur)},trim=duration=${secs(dur)},setpts=PTS-STARTPTS[b]`); labels.push("[b]");
  if (info.durationSec - span.endSec > 0.01) { parts.push(`[0:v]trim=start=${secs(span.endSec)},setpts=PTS-STARTPTS,${norm}[c]`); labels.push("[c]"); }
  const graph = `${parts.join(";")};${labels.join("")}concat=n=${labels.length}:v=1:a=0[v]`;
  if (info.editedAudio) {
    const fmt = "aformat=sample_rates=48000:channel_layouts=stereo";
    const around = (label: string, from: number, to: number | null) => {
      const d = (to ?? info.durationSec) - from;
      return info.hasAudio ? `[0:a]atrim=start=${secs(from)}${to === null ? "" : `:end=${secs(to)}`},asetpts=PTS-STARTPTS,${fmt},apad,atrim=duration=${secs(d)}[${label}]` : `aevalsrc=0:c=stereo:s=48000:d=${secs(d)}[${label}]`;
    };
    const sound: string[] = [];
    const soundLabels: string[] = [];
    if (span.startSec > 0.01) { sound.push(around("sa", 0, span.startSec)); soundLabels.push("[sa]"); }
    sound.push(`[1:a]${fmt},asetpts=PTS-STARTPTS,apad,atrim=duration=${secs(dur)}[sb]`); soundLabels.push("[sb]");
    if (info.durationSec - span.endSec > 0.01) { sound.push(around("sc", span.endSec, null)); soundLabels.push("[sc]"); }
    const both = `${graph};${sound.join(";")};${soundLabels.join("")}concat=n=${soundLabels.length}:v=0:a=1[s]`;
    return run(["-y", "-i", source, "-i", edited, "-filter_complex", both, "-map", "[v]", "-map", "[s]", "-c:a", "aac", ...atRate(fps), "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-t", secs(info.durationSec), out]);
  }
  return run(["-y", "-i", source, "-i", edited, "-filter_complex", graph, "-map", "[v]", ...(info.hasAudio ? ["-map", "0:a:0", "-c:a", "aac"] : []), ...atRate(fps), "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-t", secs(info.durationSec), out]);
}

/** A clip at another size, for a model that does not take its own: every frame, its length and its sound stay as they are. */
export function resizeClip(input: string, out: string, size: { width: number; height: number }): Promise<boolean> {
  return run(["-y", "-i", input, "-map", "0:v:0", "-map", "0:a:0?", "-vf", `scale=${size.width}:${size.height}:flags=lanczos,setsar=1`, "-c:v", "libx264", "-preset", "veryfast", "-crf", "16", "-pix_fmt", "yuv420p", "-c:a", "copy", out]);
}

/** One frame of a clip, at a moment, as a picture. */
export function frameAt(input: string, out: string, atSec: number): Promise<boolean> {
  return run(["-y", "-ss", secs(Math.max(0, atSec)), "-i", input, "-frames:v", "1", "-q:v", "2", out]);
}

/**
 * An edited clip laid over the original so that only the marked area is the edit: outside it every pixel is the original's.
 * The edit is fitted to the original's size and frame rate and held or cut to its length; the mask (white is the marked area)
 * gets a soft edge so the seam does not show. Picture only. This is what makes "change only this" true whatever the model did.
 */
export function restoreOutside(base: string, edited: string, mask: string, out: string, info: { width: number; height: number; fps: number; durationSec: number }): Promise<boolean> {
  const { width: w, height: h } = info;
  const fps = info.fps > 0 ? info.fps : 24;
  const dur = secs(info.durationSec);
  const fit = `fps=${fps},scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},setsar=1`;
  const graph = [
    `[0:v]${fit},format=yuv420p,trim=duration=${dur},setpts=PTS-STARTPTS[b]`,
    `[1:v]${fit},tpad=stop_mode=clone:stop_duration=${dur},trim=duration=${dur},setpts=PTS-STARTPTS,format=yuva420p[e]`,
    `[2:v]scale=${w}:${h},format=gray,gblur=sigma=${Math.max(2, Math.round(Math.min(w, h) / 120))}[m]`,
    `[e][m]alphamerge[ea]`,
    `[b][ea]overlay=shortest=1,format=yuv420p[v]`,
  ].join(";");
  return run(["-y", "-i", base, "-i", edited, "-loop", "1", "-t", dur, "-i", mask, "-filter_complex", graph, "-map", "[v]", "-an", ...atRate(fps), "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-t", dur, out]);
}

/** A clip played faster or slower so it lasts exactly `toSec`: a re-made span then lands its pinned last frame on the frame it was pinned to. */
export function retimeTo(input: string, out: string, fromSec: number, toSec: number, fps: number): Promise<boolean> {
  const factor = fromSec > 0 ? toSec / fromSec : 1;
  return run(["-y", "-i", input, "-vf", `setpts=${factor.toFixed(6)}*PTS`, "-an", ...atRate(fps), "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-t", secs(toSec), out]);
}

/** The clip up to a moment, with its sound: a bad ending cut off. Local, free. */
export function cutEnd(input: string, out: string, atSec: number, hasAudio: boolean): Promise<boolean> {
  return run(["-y", "-i", input, "-t", secs(atSec), "-map", "0:v:0", ...(hasAudio ? ["-map", "0:a:0", "-c:a", "aac"] : []), "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", out]);
}

/** The clip with its picture frozen from a moment to the end: the same length, the same sound, a bad ending held still. Local, free. */
export function holdFrom(input: string, out: string, atSec: number, info: { durationSec: number; hasAudio: boolean; fps: number }): Promise<boolean> {
  const rest = Math.max(0, info.durationSec - atSec);
  return run(["-y", "-i", input, "-filter_complex", `[0:v]trim=0:${secs(atSec)},setpts=PTS-STARTPTS,tpad=stop_mode=clone:stop_duration=${secs(rest)}[v]`, "-map", "[v]", ...(info.hasAudio ? ["-map", "0:a:0", "-c:a", "aac"] : []), ...atRate(info.fps), "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-t", secs(info.durationSec), out]);
}
