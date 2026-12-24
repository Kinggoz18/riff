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

const tenth = (n: number) => Math.round(n * 10) / 10;
/** The longest clip there is: what comes back when far more is asked for. */
const longestOf = (fit: (seconds: number) => number): number => fit(Number.MAX_SAFE_INTEGER);
/** The shortest an angle is left when its cut moves to a beat: a hit still reads in it. */
const ANGLE_ON_THE_BEAT_SEC = 0.4;

/**
 * The same for shots that are cut inside: the cuts inside a clip go to a beat as the ones between clips do, wherever one is near. Each
 * shot comes back with how long each of its angles lasts, in the tenths of a second a clip is told them in, so none of them
 * drifts from the beat by more than half of one. The last runs on to the end of the clip, past where it is trimmed.
 */
export function beatRuns(shots: ReadonlyArray<{ durationSec: number; angles?: ReadonlyArray<{ sec: number }> }>, beats: readonly number[], fit: (seconds: number) => number): Array<{ durationSec: number; trimOutMs: number | null; angles?: number[] }> {
  const cutInside = shots.some((shot) => (shot.angles?.length ?? 0) > 1);
  if (!cutInside || beats.length < 2) return beatCuts(shots.map((shot) => shot.durationSec), beats, fit);
  const pieces = shots.map((shot) => { const total = shot.angles?.reduce((sum, angle) => sum + angle.sec, 0) ?? 0; return shot.angles?.length && total > 0 ? shot.angles.map((angle) => (angle.sec * shot.durationSec) / total) : [shot.durationSec]; });
  // Which shot each cut is in, how many angles of it come after, and the cut that shot starts on.
  const longest = longestOf(fit), places = pieces.flatMap((own, i) => own.map((_sec, k) => ({ after: own.length - 1 - k, startsAt: pieces.slice(0, i).reduce((sum, row) => sum + row.length, 0) - 1 })));
  const snapped = snapToBeats(pieces.flat(), beats, { minSec: ANGLE_ON_THE_BEAT_SEC, latest: (cut, before) => (before[places[cut]!.startsAt] ?? 0) + longest - ANGLE_ON_THE_BEAT_SEC * places[cut]!.after });
  let at = 0;
  return shots.map((shot, i) => {
    const own = snapped.slice(at, at += pieces[i]!.length), kept = own.reduce((sum, sec) => sum + sec, 0), made = fit(Math.ceil(kept - 0.001)), keep = Math.round(kept * 1000);
    let from = 0, told = 0;
    const angles = own.map((sec, k) => { const end = k === own.length - 1 ? made : tenth(from += sec), lasts = tenth(end - told); told = end; return lasts; });
    return { durationSec: made, trimOutMs: made * 1000 > keep ? keep : null, ...(shot.angles?.length ? { angles } : {}) };
  });
}

/**
 * Cuts on the beat the way an editor does: each shot is made at a length the model takes (whole seconds, never shorter than
 * its cut) and trimmed to end on a beat. Returns the length to make and the trim, in ms, for each shot.
 */
export function beatCuts(durations: readonly number[], beats: readonly number[], fit: (seconds: number) => number): Array<{ durationSec: number; trimOutMs: number | null }> {
  if (beats.length < 2 || durations.length < 2) return durations.map((durationSec) => ({ durationSec, trimOutMs: null }));
  const longest = longestOf(fit), snapped = snapToBeats(durations, beats, { latest: (cut, before) => (before[cut - 1] ?? 0) + longest });
  return snapped.map((seconds) => {
    const made = fit(Math.ceil(seconds - 0.001));
    const keep = Math.round(seconds * 1000);
    return { durationSec: made, trimOutMs: made * 1000 > keep ? keep : null };
  });
}
