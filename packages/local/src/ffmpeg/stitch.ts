import { spawn } from "node:child_process";
import { rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { parseDeliveryCanvas, RiffError, SEQUENCE_FPS, type ClipEffects, type DeliveryCanvas, type MusicClip, type OverlayClip, type StitchPlan, type VideoPiece } from "@riff/core";
import { renderTextImage } from "./text-image.js";
import { atRate, resolveFfmpeg } from "./bin.js";
import { probeMedia, type ProbeInfo } from "./poster.js";
import { videoFailed } from "./fail.js";

const CANCELLED = () => new RiffError("cancelled", "This job was cancelled.", "Start a new one if you still want it.");

let slot: Promise<unknown> = Promise.resolve();

function withSlot<T>(fn: () => Promise<T>): Promise<T> {
  const run = slot.then(fn, fn);
  slot = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

function parseProgress(chunk: string, durationMs: number): number | null {
  const match = /out_time_ms=(\d+)/.exec(chunk);
  if (!match) return /progress=end/.test(chunk) ? 1 : null;
  const ms = Number(match[1]);
  if (!Number.isFinite(ms) || durationMs <= 0) return null;
  return Math.min(1, Math.max(0, ms / (durationMs * 1000)));
}

/** Runs ffmpeg and returns the end of what it reported, where a filter that measures puts its summary. */
export function runFfmpeg(
  args: string[],
  opts: { signal?: AbortSignal; onProgress?: (fraction: number) => void; durationMs?: number },
): Promise<string> {
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) {
      reject(CANCELLED());
      return;
    }
    const child = spawn(resolveFfmpeg(), args, { stdio: ["ignore", "pipe", "pipe"] });
    let stderr = "";
    let stdout = "";
    const onAbort = () => {
      child.kill("SIGTERM");
      setTimeout(() => {
        try {
          child.kill("SIGKILL");
        } catch {
          /* already gone */
        }
      }, 2_000).unref?.();
    };
    opts.signal?.addEventListener("abort", onAbort, { once: true });
    child.stdout?.on("data", (c: Buffer) => {
      stdout += c.toString("utf8");
      const frac = parseProgress(stdout, opts.durationMs ?? 0);
      if (frac !== null) opts.onProgress?.(frac);
      if (stdout.length > 8_192) stdout = stdout.slice(-4_096);
    });
    child.stderr?.on("data", (c: Buffer) => {
      stderr += c.toString("utf8");
      if (stderr.length > 8_192) stderr = stderr.slice(-4_096);
    });
    child.on("error", () => {
      opts.signal?.removeEventListener("abort", onAbort);
      reject(videoFailed());
    });
    child.on("close", (code, stopped) => {
      opts.signal?.removeEventListener("abort", onAbort);
      if (opts.signal?.aborted) {
        reject(CANCELLED());
        return;
      }
      if (code === 0) {
        opts.onProgress?.(1);
        resolve(stderr);
        return;
      }
      reject(videoFailed({ code, signal: stopped, said: stderr }));
    });
  });
}

/** atempo only accepts 0.5 to 2 per stage, so larger changes chain. */
export function tempoChain(speed: number): string {
  const stages: number[] = [];
  let left = speed;
  while (left > 2) { stages.push(2); left /= 2; }
  while (left < 0.5) { stages.push(0.5); left /= 0.5; }
  stages.push(left);
  return stages.map(value => `atempo=${value.toFixed(4)}`).join(",");
}

export function cropFilter(crop: NonNullable<ClipEffects["crop"]>): string {
  const z = crop.zoom;
  return `crop=w=trunc(iw/${z}/2)*2:h=trunc(ih/${z}/2)*2:x=(iw-trunc(iw/${z}/2)*2)*${crop.x}:y=(ih-trunc(ih/${z}/2)*2)*${crop.y}`;
}

/** Each side of a continue join fades its sound this long, about 80 ms in all, so the cut does not click. Picture timing is unchanged. */
export const JOIN_FADE_SEC = 0.04;

/** The sound fades a clip gets at continue joins: in when it continues from the clip before, out when the next one continues from it. */
export function joinFades(joins: ReadonlyArray<"continue" | undefined> | undefined, i: number, durationSec: number): string {
  const fadeIn = joins?.[i] === "continue", fadeOut = joins?.[i + 1] === "continue";
  return `${fadeIn ? `,afade=t=in:d=${JOIN_FADE_SEC}` : ""}${fadeOut && durationSec > JOIN_FADE_SEC ? `,afade=t=out:st=${(durationSec - JOIN_FADE_SEC).toFixed(3)}:d=${JOIN_FADE_SEC}` : ""}`;
}

/** In a Planner cut a clip's own sound fades this long at each hard cut, so two rooms never click together. */
export const CUT_FADE_SEC = 0.02;

/** The sound fades a clip gets in a Planner cut: at every cut it has a neighbour on, longer where the join continues. */
export function cutFades(joins: ReadonlyArray<"continue" | undefined> | undefined, i: number, count: number, durationSec: number): string {
  const fadeIn = i > 0 ? (joins?.[i] === "continue" ? JOIN_FADE_SEC : CUT_FADE_SEC) : 0;
  const fadeOut = i < count - 1 ? (joins?.[i + 1] === "continue" ? JOIN_FADE_SEC : CUT_FADE_SEC) : 0;
  return `${fadeIn ? `,afade=t=in:d=${fadeIn}` : ""}${fadeOut && durationSec > fadeOut ? `,afade=t=out:st=${(durationSec - fadeOut).toFixed(3)}:d=${fadeOut}` : ""}`;
}

/** Two shapes this near each other are one shape: a model rounds a 9:16 clip to a size of its own, a few pixels wider or narrower than the next one's. */
const ONE_SHAPE = 0.03;
/** Whether a clip fills a frame once a sliver of it is cut off. Padded to it instead, it played between two thin black lines beside clips that fill it. */
export function nearlyFills(clip: { width?: number | null; height?: number | null; turned?: boolean } | undefined, frame: { width: number; height: number }): boolean {
  if (!clip?.width || !clip.height) return false;
  const shape = clip.turned ? clip.height / clip.width : clip.width / clip.height;
  return Math.abs(shape / (frame.width / frame.height) - 1) <= ONE_SHAPE;
}

async function normalizeClip(input: string, output: string, opts: {
  width: number; height: number; duration: number; hasAudio: boolean; keepAudio: boolean; signal: AbortSignal; holdSec?: number; fit?: "crop" | "pad"; effects?: ClipEffects; workDir?: string; tag?: string;
  /** Sound fades at continue joins, from `joinFades`. */
  fades?: string;
  /** Filters at the clip's native size (deflicker), before it is scaled to the canvas. */
  pre?: string[];
  /** Filters on the canvas-sized picture (colour match), before timing. */
  post?: string[];
  /** The cut's frame rate, where it is not the app's own. */
  fps?: number;
}): Promise<void> {
  const effects = opts.effects ?? {};
  const speed = effects.speed ?? 1;
  const args = ["-y", ...LIGHT_DECODE, "-i", input];
  if (opts.keepAudio && !opts.hasAudio) args.push("-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=48000");
  const textFirst = opts.keepAudio && !opts.hasAudio ? 2 : 1;
  const texts = effects.texts ?? [];
  if (texts.length && !opts.workDir) throw videoFailed();
  for (const [i, text] of texts.entries()) {
    const png = join(opts.workDir!, `${opts.tag ?? "clip"}-text-${i}.png`);
    await renderTextImage(png, text, opts.width, opts.height);
    args.push("-loop", "1", "-framerate", "30", "-i", png);
  }
  const cropped = `${(opts.pre ?? []).map((f) => `${f},`).join("")}${effects.crop ? `${cropFilter(effects.crop)},` : ""}`;
  const fit = effects.fit ?? opts.fit;
  const picture = fit === "crop"
    ? `scale=${opts.width}:${opts.height}:force_original_aspect_ratio=increase:force_divisible_by=2,crop=${opts.width}:${opts.height}`
    : `scale=${opts.width}:${opts.height}:force_original_aspect_ratio=decrease${fit || effects.crop ? ":force_divisible_by=2" : ""},pad=${opts.width}:${opts.height}:(ow-iw)/2:(oh-ih)/2`;
  const matched = (opts.post ?? []).map((f) => `,${f}`).join("");
  const timing = `setsar=1,fps=${opts.fps ?? SEQUENCE_FPS},settb=1/90000,setpts=PTS-STARTPTS${speed !== 1 ? `,setpts=PTS/${speed}` : ""}${opts.holdSec ? `,tpad=stop_mode=clone:stop_duration=${opts.holdSec}` : ""}`;
  const duration = opts.duration / speed;
  if (texts.length) {
    const chain = [`[0:v:0]${cropped}${picture}${matched},${timing}[v0]`];
    texts.forEach((text, i) => chain.push(`[v${i}][${textFirst + i}:v]overlay=0:0:format=auto:enable='between(t,${(text.startMs / 1000).toFixed(3)},${(text.endMs / 1000).toFixed(3)})':shortest=0[v${i + 1}]`));
    args.push("-filter_complex", chain.join(";"), "-map", `[v${texts.length}]`);
  } else args.push("-map", "0:v:0", "-vf", `${cropped}${picture}${matched},${timing}`);
  args.push(...WORK_PICTURE, ...atRate(opts.fps ?? SEQUENCE_FPS), "-pix_fmt", "yuv420p");
  if (opts.keepAudio) args.push("-map", opts.hasAudio ? "0:a:0" : "1:a:0", "-af",
    `aresample=48000:async=1:first_pts=0,aformat=sample_rates=48000:channel_layouts=stereo${speed !== 1 ? `,${tempoChain(speed)}` : ""}${effects.volume !== undefined ? `,volume=${effects.volume}` : ""}${opts.fades ?? ""},apad,asetpts=PTS-STARTPTS`,
    "-c:a", "aac", "-ar", "48000", "-ac", "2");
  else args.push("-an");
  args.push("-t", String(duration), output);
  await runFfmpeg(args, { signal: opts.signal });
}

export type StitchOpts = {
  canvas?: DeliveryCanvas | null;
  faststart: boolean;
  padAspect: string | null;
  mixAudio?: boolean;
  pieces?: VideoPiece[];
  originalPath?: string;
  plan?: StitchPlan;
  signal?: AbortSignal;
  /** One entry per input: speed, volume, crop, text and the transition into that clip. */
  effects?: Array<ClipEffects | undefined>;
  /** Trimmed overlay and sound files, each with where it starts on the edit. */
  overlays?: Array<{ path: string; spec: OverlayClip }>;
  music?: Array<{ path: string; spec: MusicClip }>;
  /** Per-clip filters chosen before the join (colour match, deflicker), one entry per input. */
  clipFilters?: Array<{ pre?: string[]; post?: string[] } | undefined> | undefined;
  /** One entry per input: "continue" when that clip continues straight from the one before it. */
  joins?: Array<"continue" | undefined>;
  /** A Planner cut: each clip that carries its own sound fades it for a moment at every cut. */
  cutFades?: boolean;
  /** A room-tone bed made here under the whole edit, at this level (linear). A Planner cut: no stretch of it is dead silent. */
  roomTone?: number;
  /** The frame rate the clips are joined at, where it is not the app's own (`SEQUENCE_FPS`). */
  fps?: number;
  /** The whole edit is finished in a pass of its own after this, so what is made here is a working file and is encoded like one. */
  finishAfter?: boolean;
};

/** Normalize picture clocks and audio before joining; silent cuts retain their place in the mix. */
export async function stitch(
  inputs: string[],
  output: string,
  onProgress: (fraction: number) => void,
  signal: AbortSignal,
  opts: StitchOpts,
): Promise<void> {
  if (inputs.length === 0) throw videoFailed();
  return withSlot(async () => {
    const probes = await Promise.all(inputs.map((p) => probeMedia(p)));
    if (opts.pieces) return stitchPieces(inputs, probes, output, onProgress, signal, opts);
    const clips = inputs.map((path, i) => ({
      id: String(i),
      assetId: path,
      width: probes[i]?.width ?? 0,
      height: probes[i]?.height ?? 0,
      codec: probes[i]?.codec ?? "",
      hasAudio: probes[i]?.hasAudio === true,
    }));
    const dir = dirname(output);
    const keepAudio = clips.some((clip) => clip.hasAudio);
    const canvas = opts.canvas === undefined ? null : parseDeliveryCanvas(opts.canvas);
    const aspect = opts.padAspect?.split(":").map(Number);
    const width = canvas?.width ?? Math.max(2, Math.round((aspect?.[0] || probes[0]?.width || 640) / 2) * 2);
    const height = canvas?.height ?? Math.max(2, Math.round((aspect?.[1] || probes[0]?.height || 360) / 2) * 2);
    const work: string[] = [];
    const effects = opts.effects ?? [];
    const roomTone = opts.roomTone && opts.roomTone > 0 ? opts.roomTone : 0;
    const hasTracks = Boolean(opts.overlays?.length || opts.music?.length || roomTone);
    const keepAny = keepAudio || Boolean(opts.music?.length) || Boolean(roomTone) || Boolean(opts.overlays?.some(row => row.spec.volume > 0));
    for (let i = 0; i < inputs.length; i++) {
      const normalized = join(dir, `normalized-${i}.mp4`);
      await normalizeClip(inputs[i]!, normalized, {
        width, height, fit: nearlyFills(probes[i], { width, height }) ? "crop" : canvas?.fit, duration: probes[i]?.durationSec ?? 0, hasAudio: clips[i]!.hasAudio, keepAudio: keepAudio || keepAny, signal,
        effects: effects[i], workDir: dir, tag: `n${i}`, pre: opts.clipFilters?.[i]?.pre, post: opts.clipFilters?.[i]?.post,
        fps: opts.fps, fades: opts.cutFades && clips[i]!.hasAudio ? cutFades(opts.joins, i, inputs.length, (probes[i]?.durationSec ?? 0) / (effects[i]?.speed ?? 1)) : joinFades(opts.joins, i, (probes[i]?.durationSec ?? 0) / (effects[i]?.speed ?? 1)),
      });
      work.push(normalized);
    }
    const joinedPath = hasTracks ? join(dir, "base.mp4") : output;
    const lengths: number[] = [];
    for (const file of work) lengths.push((await probeMedia(file)).durationSec ?? 0);
    const transitions = lengths.map((_, i) => (i > 0 ? effects[i]?.transitionIn ?? null : null));
    const total = lengths.reduce((sum, sec, i) => sum + sec - (transitions[i] ? transitions[i]!.durationMs / 1000 : 0), 0);
    await joinClips(work, lengths, transitions, keepAudio || keepAny, joinedPath, { signal, onProgress: hasTracks ? f => onProgress(f * 0.6) : onProgress, faststart: opts.faststart && !hasTracks, fps: opts.fps, working: opts.finishAfter || hasTracks });
    if (hasTracks) await composeTracks(joinedPath, output, { fps: opts.fps, working: opts.finishAfter, width, height, total, overlays: opts.overlays ?? [], music: opts.music ?? [], baseAudio: keepAudio || keepAny, roomTone, faststart: opts.faststart, signal, onProgress: f => onProgress(0.6 + f * 0.4) });
  });
}

const XFADE: Record<string, string> = { fade: "fade", dissolve: "dissolve", wipeleft: "wipeleft", slideup: "slideup" };

/**
 * The most clips one ffmpeg opens at once. Every open clip holds its own decoded pictures, so a film joined in one go needed
 * more memory the longer it was: ten clips at 1080 by 1920 took 1.5 GB, and a small server killed the export. A few at a time,
 * a film of sixty clips needs no more than one of four.
 */
export const JOIN_AT_ONCE = 4;

/** One decoding thread per input: each further one keeps more decoded pictures, and the encoder is what the time goes to. */
const LIGHT_DECODE = ["-threads", "1"] as const;

/**
 * How a working file's picture is kept: a clip made ready to join, or a joined part of the film. So close to what it was made from
 * that encoding it again costs nothing anyone sees, and quick to make: looking far ahead for a small file is for the last one alone.
 * Each encoding thread keeps pictures of its own, so the threads are few whatever the server has.
 */
const WORK_PICTURE = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "12", "-threads", "3", "-video_track_timescale", "90000"] as const;

/** How the finished film's picture is encoded. */
const FILM_PICTURE = ["-c:v", "libx264", "-threads", "3", "-video_track_timescale", "90000"] as const;

/** How a film of so many clips is joined: for each round, how many files each of its joins takes in. The last round leaves one file. */
export function joinRounds(clips: number): number[][] {
  const rounds: number[][] = [];
  let left = clips;
  do {
    const round: number[] = [];
    // Shared out evenly, so no round ends on a join of one file.
    const joins = Math.ceil(left / JOIN_AT_ONCE);
    for (let i = 0; i < joins; i += 1) round.push(Math.floor(((i + 1) * left) / joins) - Math.floor((i * left) / joins));
    rounds.push(round);
    left = joins;
  } while (left > 1);
  return rounds;
}

type JoinPart = { file: string; sec: number; /** Into this part from the one before it. */ transition: { kind: string; durationMs: number } | null };

/** Join normalized clips, a few at a time; a transition overlaps the clip with the one before it, plain cuts concatenate. */
async function joinClips(files: string[], lengths: number[], transitions: Array<{ kind: string; durationMs: number } | null>, withAudio: boolean, output: string, opts: { signal: AbortSignal; onProgress: (fraction: number) => void; faststart: boolean; fps?: number; /** The joined film is encoded again after this. */ working?: boolean }): Promise<void> {
  let parts: JoinPart[] = files.map((file, i) => ({ file, sec: lengths[i] ?? 0, transition: transitions[i] ?? null }));
  const rounds = joinRounds(parts.length);
  for (const [round, joins] of rounds.entries()) {
    const last = round === rounds.length - 1, next: JoinPart[] = [];
    let at = 0;
    for (const [index, size] of joins.entries()) {
      const group = parts.slice(at, at + size), file = last ? output : join(dirname(output), `joined-${round}-${index}.mov`), before = (round + at / parts.length) / rounds.length, share = size / parts.length / rounds.length;
      at += size;
      const sec = await joinGroup(group, withAudio, file, { ...opts, part: !last, onProgress: (fraction) => opts.onProgress(last && fraction >= 1 ? 1 : before + share * Math.min(1, fraction)) });
      next.push({ file, sec, transition: group[0]!.transition });
      for (const used of group) await rm(used.file, { force: true });
    }
    parts = next;
  }
}

/** One join of a few files. Gives how long the result runs. */
async function joinGroup(parts: readonly JoinPart[], withAudio: boolean, output: string, opts: { signal: AbortSignal; onProgress: (fraction: number) => void; faststart: boolean; fps?: number; working?: boolean; part: boolean }): Promise<number> {
  const args = ["-y", "-filter_complex_threads", "1"];
  for (const { file } of parts) args.push(...LIGHT_DECODE, "-i", file);
  // Decoded together, so what each file's sound is padded with at its start never adds up at the cuts.
  const graph = parts.map((_, i) => `[${i}:v]settb=AVTB,setpts=PTS-STARTPTS[v${i}]` + (withAudio ? `;[${i}:a]asetpts=PTS-STARTPTS[a${i}]` : ""));
  let video = "v0", audio = "a0", total = parts[0]!.sec;
  for (let i = 1; i < parts.length; i++) {
    const { sec, transition: cross } = parts[i]!;
    const nameV = `jv${i}`, nameA = `ja${i}`;
    if (cross) {
      const seconds = cross.durationMs / 1000;
      graph.push(`[${video}][v${i}]xfade=transition=${XFADE[cross.kind] ?? "fade"}:duration=${seconds}:offset=${(total - seconds).toFixed(3)}[${nameV}]`);
      if (withAudio) graph.push(`[${audio}][a${i}]acrossfade=d=${seconds}[${nameA}]`);
      total += sec - seconds;
    } else {
      graph.push(`[${video}][v${i}]concat=n=2:v=1:a=0[${nameV}]`);
      if (withAudio) graph.push(`[${audio}][a${i}]concat=n=2:v=0:a=1[${nameA}]`);
      total += sec;
    }
    video = nameV; audio = nameA;
  }
  graph.push(`[${video}]format=yuv420p[vout]`);
  args.push("-filter_complex", graph.join(";"), "-map", "[vout]", ...(opts.part || opts.working ? WORK_PICTURE : FILM_PICTURE), "-r", String(opts.fps ?? SEQUENCE_FPS));
  if (withAudio) args.push("-map", `[${audio}]`, ...(opts.part ? ["-c:a", "pcm_s16le"] : ["-c:a", "aac"]), "-ar", "48000", "-ac", "2");
  else args.push("-an");
  args.push("-t", total.toFixed(3));
  if (opts.faststart && !opts.part) args.push("-movflags", "+faststart");
  args.push("-progress", "pipe:1", output);
  await runFfmpeg(args, { signal: opts.signal, onProgress: opts.onProgress, durationMs: total * 1000 });
  return total;
}

/**
 * Voices on top and the music lowered while anyone speaks: the voices drive a sidechain compressor on the music bed.
 * Returns filter lines that end in `[amvoice]` and `[ambed]` (each only when it has inputs).
 */
export function duckUnderVoices(voices: readonly string[], beds: readonly string[]): string[] {
  const out: string[] = [];
  const join = (labels: readonly string[], to: string) => out.push(labels.length === 1 ? `[${labels[0]}]anull[${to}]` : `${labels.map(label => `[${label}]`).join("")}amix=inputs=${labels.length}:normalize=0:duration=longest[${to}]`);
  if (voices.length) join(voices, beds.length ? "vxall" : "amvoice");
  if (beds.length) join(beds, voices.length ? "bdall" : "ambed");
  if (voices.length && beds.length) {
    out.push("[vxall]asplit=2[amvoice][vxkey]");
    out.push("[bdall][vxkey]sidechaincompress=threshold=0.03:ratio=8:attack=20:release=400[ambed]");
  }
  return out;
}

/** Lay the second video track and the sound track over the joined edit. Anything past the end of the edit is cut off. */
/**
 * A voice from a speech model, made to sit in a room: the rumble and the hiss outside a voice's band go, its loud and
 * quiet words are brought closer, and a very short reflection stands in for the place. A clip's own sound never passes
 * through this.
 */
export const VOICE_CHAIN = "highpass=f=90,lowpass=f=11000,acompressor=threshold=-20dB:ratio=3:attack=8:release=140:makeup=2,aecho=0.9:0.7:18:0.12";

/** A quiet room, made here: brown noise with its top and bottom rolled off, as long as the edit. */
export function roomToneSource(level: number, total: number): string {
  return `anoisesrc=d=${total.toFixed(3)}:c=brown:r=48000:a=${level.toFixed(4)}:seed=7,highpass=f=70,lowpass=f=1400,aformat=sample_rates=48000:channel_layouts=stereo[amroom]`;
}

async function composeTracks(base: string, output: string, opts: { fps?: number; working?: boolean; width: number; height: number; total: number; overlays: Array<{ path: string; spec: OverlayClip }>; music: Array<{ path: string; spec: MusicClip }>; baseAudio: boolean; roomTone?: number; faststart: boolean; signal: AbortSignal; onProgress: (fraction: number) => void }): Promise<void> {
  const args = ["-y", "-filter_complex_threads", "1", "-i", base];
  const sources = [...opts.overlays.map(row => row.path), ...opts.music.map(row => row.path)];
  sources.forEach((path, i) => args.push(...(i < opts.overlays.length && /\.webm$/i.test(path) ? ["-c:v", "libvpx-vp9"] : []), "-i", path));
  const probes = await Promise.all(sources.map(path => probeMedia(path)));
  const graph: string[] = [];
  const mixed: string[] = [];
  if (opts.baseAudio) mixed.push("[0:a]aresample=48000,aformat=sample_rates=48000:channel_layouts=stereo[am0]");
  let video = "[0:v]";
  opts.overlays.forEach(({ spec }, i) => {
    const input = i + 1;
    const start = spec.startMs / 1000;
    const width = Math.max(16, Math.round(opts.width * spec.scale / 2) * 2);
    const end = start + ((spec.trimOutMs ?? spec.sourceDurationMs) - spec.trimInMs) / 1000;
    const from = spec.trimInMs / 1000, to = (spec.trimOutMs ?? spec.sourceDurationMs) / 1000;
    const cut = spec.trimInMs > 0 || spec.trimOutMs !== null ? `trim=start=${from.toFixed(3)}:end=${to.toFixed(3)},setpts=PTS-STARTPTS,` : "";
    graph.push(`[${input}:v]${cut}scale=${width}:-2,format=yuva420p${spec.opacity < 1 ? `,colorchannelmixer=aa=${spec.opacity}` : ""},setpts=PTS-STARTPTS+${start.toFixed(3)}/TB[ov${i}]`);
    const next = `[vo${i}]`;
    graph.push(`${video}[ov${i}]overlay=x=${(spec.x * opts.width).toFixed(1)}-w/2:y=${(spec.y * opts.height).toFixed(1)}-h/2:enable='between(t,${start.toFixed(3)},${end.toFixed(3)})':eof_action=pass${next}`);
    video = next;
    if (probes[i]?.hasAudio && spec.volume > 0) { mixed.push(`[${input}:a]${spec.trimInMs > 0 || spec.trimOutMs !== null ? `atrim=start=${from.toFixed(3)}:end=${to.toFixed(3)},asetpts=PTS-STARTPTS,` : ""}aresample=48000,aformat=sample_rates=48000:channel_layouts=stereo,volume=${spec.volume},adelay=${spec.startMs}|${spec.startMs}[am${input}]`); }
  });
  const voices: string[] = [];
  const beds: string[] = [];
  opts.music.forEach(({ spec }, i) => {
    const input = opts.overlays.length + i + 1;
    if (!probes[input - 1]?.hasAudio || spec.volume <= 0) return;
    const trim = spec.trimInMs > 0 || spec.trimOutMs !== null ? `atrim=start=${(spec.trimInMs / 1000).toFixed(3)}:end=${((spec.trimOutMs ?? spec.sourceDurationMs) / 1000).toFixed(3)},asetpts=PTS-STARTPTS,` : "";
    const chain = `[${input}:a]${trim}aresample=48000,aformat=sample_rates=48000:channel_layouts=stereo,volume=${spec.volume},adelay=${spec.startMs}|${spec.startMs}`;
    if (spec.role === "voice") voices.push(`${spec.chain ? chain.replace(/,volume=/, `,${VOICE_CHAIN},volume=`) : chain}[vx${input}]`);
    else if (spec.duck) beds.push(`${chain}[bd${input}]`);
    else mixed.push(`${chain}[am${input}]`);
  });
  if (opts.roomTone) mixed.push(roomToneSource(opts.roomTone, opts.total));
  graph.push(...mixed, ...voices, ...beds);
  graph.push(...duckUnderVoices(voices.map(row => /\[(vx\d+)\]$/.exec(row)![1]!), beds.map(row => /\[(bd\d+)\]$/.exec(row)![1]!)));
  const labels = [...mixed.map(row => /\[(am(?:\d+|room))\]$/.exec(row)![1]!), ...(voices.length ? ["amvoice"] : []), ...(beds.length ? ["ambed"] : [])];
  let audio: string | null = null;
  if (labels.length === 1) audio = `[${labels[0]}]`;
  else if (labels.length > 1) { graph.push(`${labels.map(label => `[${label}]`).join("")}amix=inputs=${labels.length}:normalize=0:duration=longest,alimiter=limit=0.95[aout]`); audio = "[aout]"; }
  graph.push(`${video}format=yuv420p[vout]`);
  args.push("-filter_complex", graph.join(";"), "-map", "[vout]", ...(opts.working ? WORK_PICTURE : FILM_PICTURE), "-r", String(opts.fps ?? SEQUENCE_FPS));
  if (audio) args.push("-map", audio, "-c:a", "aac", "-ar", "48000", "-ac", "2"); else args.push("-an");
  args.push("-t", opts.total.toFixed(3));
  if (opts.faststart) args.push("-movflags", "+faststart");
  args.push("-progress", "pipe:1", output);
  await runFfmpeg(args, { signal: opts.signal, onProgress: opts.onProgress, durationMs: opts.total * 1000 });
}

export function pieceHoldSeconds(actual: number | null, wanted: number): number {
  if (actual === null || !(actual > 0)) throw new RiffError("invalid_input", "A generated piece has no picture duration.", "Reshoot this piece.");
  const gap = Math.max(0, wanted - actual);
  if (gap > 0.5 + 0.000001) throw new RiffError("invalid_input", `A generated piece is ${gap.toFixed(2)} s short; the limit is 0.5 s.`, "Reshoot this piece.");
  return gap;
}
/** Hold only a short missing tail. All generated sound is discarded. */
export async function prepareGeneratedPiece(input: string, output: string, durationSec: number, signal: AbortSignal): Promise<void> {
  const probe = await probeMedia(input);
  const holdSec = pieceHoldSeconds(probe.videoDurationSec ?? probe.durationSec, durationSec);
  if (!probe.width || !probe.height) throw videoFailed();
  await normalizeClip(input, output, { width: probe.width, height: probe.height, duration: durationSec, hasAudio: false, keepAudio: false, signal, holdSec });
}
async function stitchPieces(inputs: string[], probes: ProbeInfo[], output: string, onProgress: (fraction: number) => void, signal: AbortSignal, opts: StitchOpts): Promise<void> {
  const pieces = opts.pieces!;
  if (pieces.length !== inputs.length) throw videoFailed();
  const width = probes[0]?.width, height = probes[0]?.height;
  if (!width || !height) throw videoFailed();
  const work: string[] = [];
  for (let i = 0; i < inputs.length; i++) {
    const normalized = join(dirname(output), `piece-normalized-${i}.mp4`);
    const holdSec = pieceHoldSeconds(probes[i]!.videoDurationSec ?? probes[i]!.durationSec, pieces[i]!.durationSec);
    await normalizeClip(inputs[i]!, normalized, { width, height, ...(nearlyFills(probes[i], { width, height }) ? { fit: "crop" as const } : {}), duration: pieces[i]!.durationSec, hasAudio: false, keepAudio: false, signal, holdSec }); work.push(normalized);
  }
  const args = ["-y", "-filter_complex_threads", "1"];
  for (const path of work) args.push("-i", path);
  const original = opts.originalPath ? await probeMedia(opts.originalPath) : null;
  if (opts.originalPath && original?.hasAudio) args.push("-i", opts.originalPath);
  const graph = work.map((_, index) => `[${index}:v]settb=AVTB,setpts=PTS-STARTPTS[v${index}]`);
  let previous = "v0", duration = pieces[0]!.durationSec;
  for (let index = 1; index < work.length; index++) {
    const overlap = pieces[index]!.overlapSec;
    if (overlap && (pieces[index]!.shotCut || overlap < 0.5 || overlap > 1)) throw videoFailed();
    const name = `joined${index}`;
    graph.push(overlap ? `[${previous}][v${index}]xfade=transition=fade:duration=${overlap}:offset=${duration - overlap}[${name}]` : `[${previous}][v${index}]concat=n=2:v=1:a=0[${name}]`);
    previous = name; duration += pieces[index]!.durationSec - overlap;
  }
  graph.push(`[${previous}]format=yuv420p[vout]`);
  args.push("-filter_complex", graph.join(";"), "-map", "[vout]", "-c:v", "libx264", "-r", String(SEQUENCE_FPS), "-video_track_timescale", "90000");
  if (original?.hasAudio) args.push("-map", `${work.length}:a:0`, "-af", `aresample=48000:first_pts=0,atrim=duration=${duration},asetpts=PTS-STARTPTS`, "-c:a", "aac");
  else args.push("-an");
  args.push("-t", String(duration));
  if (opts.faststart) args.push("-movflags", "+faststart");
  args.push("-progress", "pipe:1", output);
  await runFfmpeg(args, { signal, onProgress, durationMs: duration * 1000 });
}
