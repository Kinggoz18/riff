import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import nodeModule from "node:module";
import { dirname, join } from "node:path";
import type { Browser } from "playwright";
import { aspectValue, parseSceneSpec, RiffError, sampleFramePose, sceneDrawConfig, type AspectRatio, type SceneSpec, type StandIn } from "@riff/core";
import { resolveFfmpeg } from "../ffmpeg/bin.js";
import { requireLayoutPacks } from "./packs.js";
import { PAGE_HTML, PAGE_SCRIPT } from "./page.js";

const FPS = 24;
export const DEFAULT_SHORT_SIDE = 540;

const SETUP = () => new RiffError("unsupported", "The layout preview could not start.", "Run npm run setup to install the browser, then try again.");
const CANCELLED = () => new RiffError("cancelled", "This job was cancelled.", "Start a new one if you still want it.");
const FAILED = () => new RiffError("internal", "The layout clip could not be made.", "Try again. If it keeps failing, change the scene and retry.");

export type LayoutSize = { width: number; height: number };

/** Even width and height for the aspect, with the shorter side near `shortSide`. */
export function layoutSize(aspect: AspectRatio, shortSide = DEFAULT_SHORT_SIDE): LayoutSize {
  const value = aspectValue(aspect) ?? 16 / 9;
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
  const short = even(shortSide);
  return value >= 1 ? { width: even(short * value), height: short } : { width: short, height: even(short / value) };
}

export function frameCountFor(spec: Pick<SceneSpec, "durationSec">): number {
  return Math.max(1, Math.round(spec.durationSec * FPS));
}

function threeDir(): string {
  // Resolved from the running app's folder, like the face model's files. A bundler writes `import.meta.url` as the build machine's absolute path, which must never reach the shipped bundle.
  try {
    const require: NodeRequire = Reflect.apply(nodeModule.createRequire, undefined, [join(process.cwd(), "package.json")]);
    return dirname(require.resolve("three"));
  } catch {
    throw SETUP();
  }
}

export type RenderOptions = {
  shortSide?: number;
  /** Only these frame numbers, drawn in order. All frames when left out. */
  frames?: readonly number[];
  signal?: AbortSignal;
  /** How people are drawn; figures when left out. */
  standIn?: StandIn;
};

/**
 * Draws a scene frame by frame in an isolated headless browser with no network. The software renderer is forced,
 * so the same spec draws the same pixels on any machine. `onFrame` gets each frame as a PNG, in order.
 */
export async function renderFrames(
  input: SceneSpec,
  opts: RenderOptions,
  onFrame: (index: number, png: Buffer) => Promise<void>,
): Promise<LayoutSize & { frameCount: number }> {
  const parsed = parseSceneSpec(input);
  if (!parsed.ok) throw new RiffError("invalid_input", "The scene is not valid.", parsed.errors.slice(0, 2).join(" "));
  const spec = parsed.spec;
  await requireLayoutPacks(spec.library);
  const size = layoutSize(spec.aspect, opts.shortSide);
  const frameCount = frameCountFor(spec);
  const wanted = opts.frames ? [...new Set(opts.frames)].filter((i) => Number.isInteger(i) && i >= 0 && i < frameCount).sort((a, b) => a - b) : Array.from({ length: frameCount }, (_, i) => i);
  if (opts.signal?.aborted) throw CANCELLED();

  const dir = threeDir();
  const [module, core] = await Promise.all([readFile(join(dir, "three.module.js")), readFile(join(dir, "three.core.js"))]).catch(() => { throw SETUP(); });

  let browser: Browser | undefined;
  try {
    // Loaded only when a layout is drawn: the browser library costs the server tens of megabytes held for its whole life.
    const { chromium } = await import("playwright");
    browser = await chromium.launch({ headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
    const page = await browser.newPage({ viewport: { width: size.width, height: size.height } });
    await page.route("**/*", async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/") return route.fulfill({ contentType: "text/html", body: PAGE_HTML });
      if (path === "/page.js") return route.fulfill({ contentType: "text/javascript", body: PAGE_SCRIPT });
      if (path === "/three.module.js") return route.fulfill({ contentType: "text/javascript", body: module });
      if (path === "/three.core.js") return route.fulfill({ contentType: "text/javascript", body: core });
      return route.abort();
    });
    await page.goto("http://localhost/");
    await page.evaluate("import('/page.js')");
    // Only part shapes, sizes and colours cross into the page. Names, notes, cast ids and asset ids stay here.
    await page.evaluate(`globalThis.__setup(${JSON.stringify(sceneDrawConfig(spec, size.width, size.height, undefined, opts.standIn ?? "figure"))})`);

    for (const index of wanted) {
      if (opts.signal?.aborted) throw CANCELLED();
      const state = sampleFramePose(spec, index / FPS, size.width / size.height, undefined, opts.standIn ?? "figure");
      const b64 = (await page.evaluate(`globalThis.__frame(${JSON.stringify(state)})`)) as string;
      await onFrame(index, Buffer.from(b64, "base64"));
      if (opts.signal?.aborted) throw CANCELLED();
    }
    return { ...size, frameCount };
  } catch (err) {
    if (err instanceof RiffError) throw err;
    throw SETUP();
  } finally {
    await browser?.close().catch(() => undefined);
  }
}

export type LayoutClip = { path: string; width: number; height: number; fps: 24; frames: number; durationSec: number };

/**
 * A silent, plain H.264 clip of the scene at 24 fps. Frames stream straight into ffmpeg, so nothing is left on disk
 * but the clip. One thread and bit-exact flags keep the same scene giving the same bytes.
 */
export async function renderLayoutClip(spec: SceneSpec, outPath: string, opts: Omit<RenderOptions, "frames"> = {}): Promise<LayoutClip> {
  const args = [
    "-y", "-f", "image2pipe", "-framerate", String(FPS), "-c:v", "png", "-i", "-",
    "-an", "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p", "-threads", "1", "-r", String(FPS),
    "-movflags", "+faststart", "-fflags", "+bitexact", "-flags:v", "+bitexact", "-map_metadata", "-1", outPath,
  ];
  const child = spawn(resolveFfmpeg(), args, { stdio: ["pipe", "ignore", "ignore"] });
  let spawnFailed = false;
  child.on("error", () => { spawnFailed = true; });
  child.stdin.on("error", () => undefined);
  const closed = new Promise<number>((resolve) => child.on("close", (code) => resolve(code ?? 1)));
  try {
    const size = await renderFrames(spec, opts, async (_i, png) => {
      if (spawnFailed || child.stdin.destroyed) throw FAILED();
      if (!child.stdin.write(png)) await once(child.stdin, "drain");
    });
    child.stdin.end();
    if ((await closed) !== 0 || spawnFailed) throw FAILED();
    return { path: outPath, width: size.width, height: size.height, fps: FPS, frames: size.frameCount, durationSec: Math.round((size.frameCount / FPS) * 1000) / 1000 };
  } catch (err) {
    child.kill("SIGTERM");
    throw err instanceof RiffError ? err : FAILED();
  }
}
