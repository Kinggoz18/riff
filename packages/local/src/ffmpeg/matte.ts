import { spawn } from "node:child_process";
import { RiffError } from "@riff/core";
import { resolveFfmpeg, resolveFfprobe } from "./bin.js";
import { probeMedia } from "./poster.js";

const FAIL = () => new RiffError("internal", "The transparent clip could not be made.", "Try again, or use a shorter clip.");
const CANCELLED = () => new RiffError("cancelled", "This job was cancelled.", "Start a new one if you still want it.");

function run(bin: string, args: string[], signal?: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(CANCELLED()); return; }
    const child = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout?.on("data", (chunk: Buffer) => { if (out.length < 65_536) out += chunk.toString("utf8"); });
    child.stderr?.on("data", () => { /* drained so the process never blocks */ });
    const onAbort = () => child.kill("SIGTERM");
    signal?.addEventListener("abort", onAbort, { once: true });
    child.on("error", () => { signal?.removeEventListener("abort", onAbort); reject(FAIL()); });
    child.on("close", code => {
      signal?.removeEventListener("abort", onAbort);
      if (signal?.aborted) reject(CANCELLED()); else if (code === 0) resolve(out); else reject(FAIL());
    });
  });
}

/** True when the first video stream carries an alpha channel (yuva, rgba, argb, gbra...). */
export async function hasAlpha(path: string, signal?: AbortSignal): Promise<boolean> {
  const text = await run(resolveFfprobe(), ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=pix_fmt:stream_tags=alpha_mode", "-of", "json", path], signal);
  const stream = (JSON.parse(text) as { streams?: Array<{ pix_fmt?: string; tags?: { alpha_mode?: string } }> }).streams?.[0];
  return /^(yuva|rgba|bgra|argb|abgr|gbrap|ya8|ya16)/.test(stream?.pix_fmt ?? "") || stream?.tags?.alpha_mode === "1";
}

/**
 * Builds a transparent VP9 WebM. A model that already returned transparency is re-encoded as it is; one that returned a
 * black-and-white matte has the matte merged into the original footage as its alpha. Sound comes from the original.
 * The result is decoded with libvpx-vp9, which is the VP9 decoder that keeps alpha.
 */
export async function renderAlphaWebm(opts: { source: string; result: string; output: string; signal?: AbortSignal }): Promise<{ viaMatte: boolean }> {
  const alpha = await hasAlpha(opts.result, opts.signal);
  const src = await probeMedia(opts.source);
  const inputDecode = (path: string) => (/\.webm$/i.test(path) ? ["-c:v", "libvpx-vp9"] : []);
  const encode = ["-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p", "-auto-alt-ref", "0", "-b:v", "0", "-crf", "32", "-row-mt", "1"];
  const audio = src.hasAudio ? ["-map", "0:a:0", "-c:a", "libopus", "-b:a", "96k"] : ["-an"];
  const args = alpha
    ? ["-y", ...inputDecode(opts.result), "-i", opts.result, "-i", opts.source, "-map", "0:v:0", ...(src.hasAudio ? ["-map", "1:a:0", "-c:a", "libopus", "-b:a", "96k"] : ["-an"]), ...encode, "-shortest", opts.output]
    : ["-y", "-i", opts.source, "-i", opts.result, "-filter_complex",
        `[1:v]scale=${src.width ?? 0}:${src.height ?? 0},format=gray[m];[0:v]format=yuv420p[v];[v][m]alphamerge[o]`,
        "-map", "[o]", ...audio, ...encode, "-shortest", opts.output];
  await run(resolveFfmpeg(), args, opts.signal);
  return { viaMatte: !alpha };
}
