import { accessSync, constants, existsSync } from "node:fs";
import ffmpegStatic from "ffmpeg-static";
import ffprobeStatic from "ffprobe-static";
import { spawnSync } from "node:child_process";
import { RiffError } from "@riff/core";

const MISSING = () =>
  new RiffError("unsupported", "The media tools are not available.", "Run npm run doctor.");

function parseVersion(text: string): number[] | null {
  const m = text.match(/version\s+n?(\d+(?:\.\d+)*)/i);
  if (!m?.[1]) return null;
  return m[1].split(".").map((p) => Number(p));
}

function isNewer(a: number[], b: number[]): boolean {
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (x !== y) return x > y;
  }
  return false;
}

function versionOf(bin: string): { text: string; parts: number[] } | null {
  const r = spawnSync(bin, ["-version"], { encoding: "utf8", timeout: 4000 });
  if (r.error || r.status !== 0) return null;
  const text = (r.stdout || r.stderr || "").split("\n")[0] ?? "";
  const parts = parseVersion(text);
  if (!parts) return null;
  return { text, parts };
}

function which(cmd: string): string | null {
  const finder = process.platform === "win32" ? "where" : "which";
  const r = spawnSync(finder, [cmd], { encoding: "utf8", timeout: 4000 });
  if (r.status !== 0) return null;
  const line = (r.stdout || "").trim().split("\n")[0]?.trim();
  return line && existsSync(line) ? line : null;
}

function usable(path: string | null | undefined): string | null {
  if (!path) return null;
  try {
    accessSync(path, constants.X_OK);
    return path;
  } catch {
    try {
      accessSync(path, constants.F_OK);
      return path;
    } catch {
      return null;
    }
  }
}

function resolveBin(systemName: string, staticPath: string | null | undefined): string {
  const packed = usable(staticPath);
  const packedVer = packed ? versionOf(packed) : null;
  const system = which(systemName);
  const systemVer = system ? versionOf(system) : null;
  if (system && systemVer && packedVer && isNewer(systemVer.parts, packedVer.parts)) return system;
  if (system && systemVer && !packed) return system;
  if (packed && packedVer) return packed;
  if (packed) return packed;
  if (system) return system;
  throw MISSING();
}

function staticFfmpeg(): string | null {
  const packed = ffmpegStatic;
  return typeof packed === "string" ? packed : null;
}

function staticFfprobe(): string | null {
  const packed = ffprobeStatic as { path?: string } | string | null;
  if (typeof packed === "string") return packed;
  if (packed && typeof packed.path === "string") return packed.path;
  return null;
}

/** Absolute path to ffmpeg. Prefers a system binary only when it is strictly newer than the bundled one. */
export function resolveFfmpeg(): string {
  return resolveBin("ffmpeg", staticFfmpeg());
}

/** Absolute path to ffprobe. Same rule as `resolveFfmpeg`. */
export function resolveFfprobe(): string {
  return resolveBin("ffprobe", staticFfprobe());
}

/**
 * The frame rate of the file a step makes, said outright. Some versions of ffmpeg forget the rate of a picture whose clock is
 * reset (`setpts`) and make the file at 25: frames were left out and others shown twice, and the film was no longer smooth.
 */
export const atRate = (fps: number): string[] => ["-r", String(fps)];

export function ffmpegVersionLine(): string {
  const ver = versionOf(resolveFfmpeg());
  if (!ver) throw MISSING();
  const m = ver.text.match(/version\s+(\S+)/i);
  return m?.[1] ?? ver.text;
}

/** Rubberband CLI if present, else the ffmpeg filter, else asetrate plus atempo. */
export function resolveRubberband(): string | null {
  return which("rubberband");
}

/** Rubberband keeps pitch shift duration exact. asetrate plus atempo is the fallback. */
export function vocalPitchKind(): "rubberband" | "asetrate" {
  if (resolveRubberband()) return "rubberband";
  const bin = resolveFfmpeg();
  const r = spawnSync(bin, ["-hide_banner", "-filters"], { encoding: "utf8", timeout: 8000 });
  const text = `${r.stdout ?? ""}\n${r.stderr ?? ""}`;
  return /\brubberband\b/.test(text) ? "rubberband" : "asetrate";
}

let filterNames: ReadonlySet<string> | null = null;

/** Names of the filters this ffmpeg build has, read once from `ffmpeg -filters`. */
export function ffmpegFilters(): ReadonlySet<string> {
  if (filterNames) return filterNames;
  const r = spawnSync(resolveFfmpeg(), ["-hide_banner", "-filters"], { encoding: "utf8", timeout: 8000 });
  const names = new Set<string>();
  for (const line of `${r.stdout ?? ""}`.split("\n")) {
    // Older builds print " T.. acrossfade  AA->A  ...", newer ones " TS  acrossfade  AA->A  ...". The I/O column ends the name.
    const m = /^\s*[TSC.\s]{1,4}?\s*([A-Za-z0-9_]+)\s+[AVN|]+->[AVN|]+\s/.exec(line);
    if (m?.[1]) names.add(m[1]);
  }
  filterNames = names;
  return names;
}

/** True when the bundled or system ffmpeg can run this filter. Features that need one hide themselves when it is missing. */
export function hasFilter(name: string): boolean {
  return ffmpegFilters().has(name);
}

const encoderHelp = new Map<string, string>();

/** True when this build's encoder has the option, read once from `ffmpeg -h`. Versions drop an encoder's own options, and refuse a run that names one they do not have. */
export function encoderTakes(encoder: string, option: string): boolean {
  if (!encoderHelp.has(encoder)) encoderHelp.set(encoder, spawnSync(resolveFfmpeg(), ["-hide_banner", "-h", `encoder=${encoder}`], { encoding: "utf8", timeout: 8000 }).stdout ?? "");
  return encoderHelp.get(encoder)!.split("\n").some((line) => line.trim().split(/\s+/)[0] === `-${option}`);
}

/** Forget the cached filter list (tests only). */
export function resetFilterCache(): void {
  filterNames = null;
}
