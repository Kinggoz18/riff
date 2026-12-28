import { existsSync } from "node:fs";
import { spawn } from "node:child_process";
import { RiffError, type VideoPiece } from "@riff/core";
import { resolveFfmpeg, resolveFfprobe } from "./bin.js";
import { videoFailed } from "./fail.js";

const UNREADABLE = () => new RiffError("invalid_input", "This clip could not be read.", "Reshoot.");

function run(bin: string, args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"] });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    child.stdout?.on("data", (c: Buffer) => stdout.push(c));
    child.stderr?.on("data", (c: Buffer) => stderr.push(c));
    child.on("error", () => reject(videoFailed()));
    child.on("close", (code) => {
      resolve({
        code: code ?? 1,
        stdout: Buffer.concat(stdout).toString("utf8"),
        stderr: Buffer.concat(stderr).toString("utf8"),
      });
    });
  });
}

export type ProbeInfo = {
  durationSec: number | null;
  formatName?: string;
  width: number | null;
  height: number | null;
  /** Shown on its side, as a phone saves a portrait film: the width it is seen at is `height`. */
  turned?: boolean;
  codec: string | null;
  /** How its brightness is written, as the file names it ("bt709"); null where it names nothing. */
  transfer?: string | null;
  hasAudio: boolean;
  fps?: number | null;
  videoDurationSec?: number | null;
  audioDurationSec?: number | null;
};

export async function probeMedia(inputPath: string): Promise<ProbeInfo> {
  const bin = resolveFfprobe();
  const result = await run(bin, ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", inputPath]);
  if (result.code !== 0) throw UNREADABLE();
  let parsed: {
    format?: { duration?: string; format_name?: string };
    streams?: Array<{ codec_type?: string; codec_name?: string; width?: number; height?: number; avg_frame_rate?: string; duration?: string; color_transfer?: string; side_data_list?: Array<{ rotation?: number }> }>;
  };
  try {
    parsed = JSON.parse(result.stdout) as typeof parsed;
  } catch {
    throw UNREADABLE();
  }
  const durationRaw = parsed.format?.duration;
  const durationSec = durationRaw ? Number(durationRaw) : NaN;
  const video = parsed.streams?.find((s) => s.codec_type === "video");
  return {
    formatName: parsed.format?.format_name,
    durationSec: Number.isFinite(durationSec) ? durationSec : null,
    width: typeof video?.width === "number" ? video.width : null,
    height: typeof video?.height === "number" ? video.height : null,
    turned: Boolean(video?.side_data_list?.some((row) => Math.abs(Math.round(row.rotation ?? 0)) % 180 === 90)),
    codec: typeof video?.codec_name === "string" ? video.codec_name : null,
    transfer: video?.color_transfer ?? null,
    fps: (() => { const [n, d] = (video?.avg_frame_rate ?? "").split("/").map(Number); return n && d ? n / d : null; })(),
    videoDurationSec: video?.duration && Number.isFinite(Number(video.duration)) ? Number(video.duration) : null,
    audioDurationSec: (() => { const value = parsed.streams?.find(stream => stream.codec_type === "audio")?.duration; return value && Number.isFinite(Number(value)) ? Number(value) : null; })(),
    hasAudio: Boolean(parsed.streams?.some((s) => s.codec_type === "audio")),
  };
}

/** How ordinary video names its brightness. A clip made for a brighter screen (HDR) names another. */
const ORDINARY_VIDEO: ReadonlySet<string> = new Set(["bt709", "smpte170m", "bt470bg", "smpte240m"]);

/**
 * The filters that make a picture taken from a clip look as the clip does. A browser shows an ordinary clip's values as they
 * are, and in a picture that carries the clip's own label it follows the label, so the picture came out darker than the clip.
 * It is labelled as a picture instead, its values untouched. An HDR clip's picture keeps the label it needs.
 */
export async function asSeen(inputPath: string, ...filters: string[]): Promise<string[]> {
  // A file whose label cannot be read is taken as it is.
  const transfer = await probeMedia(inputPath).then((probe) => probe.transfer, () => null);
  const all = [...filters, ...(transfer && ORDINARY_VIDEO.has(transfer) ? ["setparams=color_primaries=bt709:color_trc=iec61966-2-1"] : [])];
  return all.length ? ["-vf", all.join(",")] : [];
}

/** First frame at 640px wide. Returns false when ffmpeg exits non-zero. */
export async function extractPoster(inputPath: string, outputPath: string): Promise<boolean> {
  const bin = resolveFfmpeg();
  const result = await run(bin, ["-y", "-ss", "0", "-i", inputPath, "-frames:v", "1", ...(await asSeen(inputPath, "scale=640:-2")), outputPath]);
  return result.code === 0;
}

/**
 * The clip's true last frame at full size. It decodes the final second and keeps overwriting one image, so what is left
 * is the frame that actually ends the clip; a seek before the end lands a few frames early. Local ffmpeg only; not a paid call.
 */
export async function extractLastFrame(inputPath: string, outputPath: string): Promise<boolean> {
  const bin = resolveFfmpeg();
  const result = await run(bin, ["-y", "-sseof", "-1", "-i", inputPath, "-map", "0:v:0", ...(await asSeen(inputPath)), "-update", "1", "-an", outputPath]);
  return result.code === 0 && existsSync(outputPath);
}

/** A continuation starts at the next guide's source time, including any overlap. */
export async function extractContinuationFrame(inputPath: string, outputPath: string, previous: VideoPiece, next: VideoPiece): Promise<boolean> {
  if (next.shotCut) return false;
  const localTime = next.startSec - previous.startSec;
  if (localTime < 0 || localTime > previous.durationSec + 0.00001) return false;
  const probe = await probeMedia(inputPath);
  const duration = probe.videoDurationSec ?? probe.durationSec;
  if (!duration) return false;
  const at = Math.max(0, Math.min(localTime, duration - 1 / (probe.fps || 30)));
  return (await run(resolveFfmpeg(), ["-y", "-ss", String(at), "-i", inputPath, "-frames:v", "1", ...(await asSeen(inputPath)), outputPath])).code === 0;
}
