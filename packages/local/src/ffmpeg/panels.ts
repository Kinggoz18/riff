import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { RiffError } from "@riff/core";
import { resolveFfmpeg, resolveFfprobe } from "./bin.js";

const FAIL = () => new RiffError("internal", "The edit failed.", "Reshoot the failed shot, then export again.");

let chain: Promise<void> = Promise.resolve();

function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const wait = chain.then(fn, fn);
  chain = gate;
  return wait.finally(release);
}

function run(bin: string, args: string[]): Promise<{ code: number }> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"] });
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(FAIL());
    }, 30_000);
    child.on("error", () => {
      clearTimeout(timer);
      reject(FAIL());
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? 1 });
    });
  });
}

export function panelGrid(count: number): { cols: number; rows: number } {
  const n = Math.max(1, Math.min(12, Math.floor(count)));
  if (n <= 3) return { cols: n, rows: 1 };
  if (n <= 6) return { cols: 3, rows: 2 };
  if (n <= 9) return { cols: 3, rows: 3 };
  return { cols: 4, rows: 3 };
}

async function sizeOf(path: string): Promise<{ width: number; height: number }> {
  const bin = resolveFfprobe();
  const result = await new Promise<{ code: number; stdout: string }>((resolve, reject) => {
    const child = spawn(bin, ["-v", "error", "-print_format", "json", "-show_streams", path], { stdio: ["ignore", "pipe", "pipe"] });
    const stdout: Buffer[] = [];
    child.stdout?.on("data", (c: Buffer) => stdout.push(c));
    child.on("error", () => reject(FAIL()));
    child.on("close", (code) => resolve({ code: code ?? 1, stdout: Buffer.concat(stdout).toString("utf8") }));
  });
  if (result.code !== 0) throw FAIL();
  const parsed = JSON.parse(result.stdout) as { streams?: Array<{ codec_type?: string; width?: number; height?: number }> };
  const video = parsed.streams?.find((s) => s.codec_type === "video");
  const width = typeof video?.width === "number" ? video.width : 0;
  const height = typeof video?.height === "number" ? video.height : 0;
  if (width < 1 || height < 1) throw FAIL();
  return { width, height };
}

/** Crop numbered storyboard panels into standalone frames. One sheet, then a frame per shot. */
export async function cutPanels(sheet: string, count: number, outputDir: string): Promise<string[]> {
  return exclusive(async () => {
    const n = Math.max(1, Math.min(12, Math.floor(count)));
    const { cols, rows } = panelGrid(n);
    mkdirSync(outputDir, { recursive: true });
    const { width, height } = await sizeOf(sheet);
    const bin = resolveFfmpeg();
    const paths: string[] = [];
    const large = width >= cols * 8 && height >= rows * 8;
    const cellW = large ? Math.floor(width / cols) : 64;
    const cellH = large ? Math.floor(height / rows) : 64;
    for (let i = 0; i < n; i++) {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const dest = join(outputDir, `panel-${String(i + 1).padStart(2, "0")}.png`);
      const vf = large
        ? `crop=${cellW}:${cellH}:${col * cellW}:${row * cellH}`
        : `scale=${cols * 64}:${rows * 64},crop=64:64:${col * 64}:${row * 64}`;
      const result = await run(bin, ["-y", "-i", sheet, "-frames:v", "1", "-vf", vf, dest]);
      if (result.code !== 0) throw FAIL();
      paths.push(dest);
    }
    return paths;
  });
}
