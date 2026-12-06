import { spawn } from "node:child_process";
import { detectBeats, snapToBeats } from "@riff/core";
import { resolveFfmpeg } from "../ffmpeg/bin.js";

const RATE = 11025;

export type TrackSection = { fromSec: number; toSec: number; energy: "quiet" | "building" | "loud" };
export type TrackRead = { beats: number[]; sections: TrackSection[]; durationSec: number };

/** Beat times, in seconds, of a sound file on this computer. No provider call. Empty when the file has no readable sound. */
export async function readBeats(path: string, signal?: AbortSignal): Promise<number[]> {
  return (await readTrack(path, signal)).beats;
}

/**
 * Beats and the song's shape from its loudness: two-second windows rated quiet, building or loud against the loudest part, joined into
 * sections of at least six seconds. A planner uses them to put calm shots in quiet parts and performance in loud parts.
 */
export function trackSections(samples: Float32Array, rate: number): TrackSection[] {
  const win = rate * 2;
  const levels: number[] = [];
  for (let i = 0; i + win <= samples.length; i += win) {
    let sum = 0;
    for (let j = i; j < i + win; j++) sum += samples[j]! * samples[j]!;
    levels.push(Math.sqrt(sum / win));
  }
  if (!levels.length) return [];
  // Loudness against the loudest part of the song: under 40% is quiet, over 75% is loud.
  const peak = Math.max(...levels) || 1;
  const label = (v: number): TrackSection["energy"] => (v / peak < 0.4 ? "quiet" : v / peak > 0.75 ? "loud" : "building");
  const out: TrackSection[] = [];
  levels.forEach((v, i) => {
    const energy = label(v), fromSec = i * 2, toSec = i * 2 + 2;
    const last = out[out.length - 1];
    if (last && (last.energy === energy || toSec - last.fromSec < 6 || last.toSec - last.fromSec < 6)) last.toSec = toSec;
    else out.push({ fromSec, toSec, energy });
  });
  return out;
}

export async function readTrack(path: string, signal?: AbortSignal): Promise<TrackRead> {
  const chunks: Buffer[] = [];
  const ok = await new Promise<boolean>((resolve) => {
    const child = spawn(resolveFfmpeg(), ["-v", "error", "-i", path, "-vn", "-ac", "1", "-ar", String(RATE), "-f", "f32le", "pipe:1"], { signal, stdio: ["ignore", "pipe", "ignore"] });
    child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
    child.on("error", () => resolve(false));
    child.on("close", (code) => resolve(code === 0));
  });
  if (!ok) return { beats: [], sections: [], durationSec: 0 };
  const bytes = Buffer.concat(chunks);
  const samples = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + Math.floor(bytes.byteLength / 4) * 4));
  return { beats: detectBeats(samples, RATE), sections: trackSections(samples, RATE), durationSec: samples.length / RATE };
}

/** The planner's line about the song's shape. */
export function sectionsLine(sections: readonly TrackSection[]): string {
  if (sections.length < 2) return "";
  return `Track sections: ${sections.map((row) => `${row.fromSec}-${row.toSec} s ${row.energy}`).join(", ")}. Match the shots to them: calm, wide or story shots in quiet parts, closer performance shots in building parts, the most energetic performance and the quickest cuts in loud parts.`;
}

/**
 * Cuts on the beat the way an editor does: each shot is made at a length the model takes (whole seconds, never shorter than
 * its cut) and trimmed to end on a beat. Returns the length to make and the trim, in ms, for each shot.
 */
export function beatCuts(durations: readonly number[], beats: readonly number[], fit: (seconds: number) => number): Array<{ durationSec: number; trimOutMs: number | null }> {
  if (beats.length < 2 || durations.length < 2) return durations.map((durationSec) => ({ durationSec, trimOutMs: null }));
  const snapped = snapToBeats(durations, beats);
  return snapped.map((seconds) => {
    const made = fit(Math.ceil(seconds - 0.001));
    const keep = Math.round(seconds * 1000);
    return { durationSec: made, trimOutMs: made * 1000 > keep ? keep : null };
  });
}
