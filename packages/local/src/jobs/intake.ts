import { mkdtemp, open, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { invalidInput } from "@riff/core";
import { probeMedia } from "../ffmpeg/poster.js";
import { readFileChunks } from "../ffmpeg/files.js";

type Upload = { type: string; size: number; stream: () => AsyncIterable<Uint8Array> };
export const AUDIO_MAX_BYTES = 30 * 1024 * 1024;
export const AUDIO_MAX_SEC = 10 * 60;
/** What each audio type is allowed to be, by the container ffprobe finds. */
const AUDIO_CONTAINERS: Record<string, RegExp> = {
  "audio/mpeg": /mp3|mpeg/,
  "audio/wav": /wav/,
  "audio/x-wav": /wav/,
  "audio/mp4": /mov|mp4|m4a/,
  "audio/x-m4a": /mov|mp4|m4a/,
  "audio/aac": /aac/,
};
export function isAudioUploadType(type: string): boolean {
  return type in AUDIO_CONTAINERS;
}

export async function probeUpload(file: Upload, maxBytes: number, kind: "image" | "video" | "audio") {
  if (!Number.isSafeInteger(file.size) || file.size <= 0 || file.size > maxBytes) throw invalidInput("This file is too large or empty.", "Try another file.");
  const dir = await mkdtemp(join(tmpdir(), "riff-probe-"));
  const path = join(dir, "media");
  const cleanup = () => rm(dir, { recursive: true, force: true });
  try {
    const handle = await open(path, "wx");
    let bytes = 0;
    try {
      for await (const chunk of file.stream()) {
        bytes += chunk.byteLength;
        if (bytes > maxBytes || bytes > file.size) throw new Error("limit");
        await handle.write(chunk);
      }
    } finally { await handle.close(); }
    if (bytes !== file.size) throw new Error("size");
    const probe = await probeMedia(path);
    if (kind === "audio") {
      const container = AUDIO_CONTAINERS[file.type];
      if (!container || !container.test(probe.formatName ?? "") || !probe.hasAudio || (probe.codec && !["mjpeg", "png", "bmp", "webp"].includes(probe.codec)) || !probe.durationSec || probe.durationSec > AUDIO_MAX_SEC) throw new Error("audio");
      return { probe, stream: () => readFileChunks(path), cleanup };
    }
    const expectedImage = file.type === "image/png" ? "png" : file.type === "image/jpeg" ? "mjpeg" : "webp";
    const container = file.type === "video/webm" ? /webm|matroska/ : /mov|mp4/;
    if (kind === "image" ? probe.codec !== expectedImage : !container.test(probe.formatName ?? "")) throw new Error("container");
    const images = ["png", "mjpeg", "webp"];
    if (!probe.width || !probe.height || !probe.codec || (kind === "image" ? !images.includes(probe.codec) : images.includes(probe.codec) || !probe.durationSec)) throw new Error("media");
    return { probe, stream: () => readFileChunks(path), cleanup };
  } catch {
    await cleanup();
    if (kind === "audio") throw invalidInput("This file is not readable audio, or it is longer than 10 minutes.", "Use an MP3, WAV or M4A file under 30 MB and 10 minutes.");
    throw invalidInput("This file does not contain a readable image or video.", "Export a PNG, JPEG, WebP, MP4, WebM, or QuickTime file and try again.");
  }
}
