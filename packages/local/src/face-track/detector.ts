import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import nodeModule from "node:module";
import type { Browser, Page } from "playwright";
import { RiffError } from "@riff/core";
import { faceModelLoads, faceModelPath } from "./model.js";

export type Landmark = { x: number; y: number; z: number };
export type DetectedFace = { x: number; y: number; landmarks: Landmark[] };
export type LandmarkerOpts = {
  runningMode?: "IMAGE" | "VIDEO";
  numFaces?: number;
  minFaceDetectionConfidence?: number;
  minFacePresenceConfidence?: number;
  minTrackingConfidence?: number;
};

const SETUP = () => new RiffError("unsupported", "Face tracking could not start.", "Open Settings > Advanced, then run npm run setup to install the face model and browser.");

/** Recast mesh tracking. Person analysis on Generate keeps the IMAGE / 8-face default. */
export const RECAST_LANDMARKER: LandmarkerOpts = {
  runningMode: "VIDEO",
  numFaces: 8,
  minFaceDetectionConfidence: 0.15,
  minFacePresenceConfidence: 0.15,
  minTrackingConfidence: 0.15,
};

/** Recast source person analysis. Lower confidence than Generate so a second on-screen face is not dropped. */
export const RECAST_SOURCE_LANDMARKER: LandmarkerOpts = {
  runningMode: "IMAGE",
  numFaces: 8,
  minFaceDetectionConfidence: 0.15,
  minFacePresenceConfidence: 0.15,
  minTrackingConfidence: 0.15,
};

/** One isolated local inference session per tracking job. No remote requests are allowed. */
export async function loadLandmarker(
  dataDir: string,
  opts?: LandmarkerOpts,
): Promise<{ detect: (path: string, timestampMs?: number) => Promise<DetectedFace[]>; close: () => Promise<void> }> {
  if (!faceModelLoads(dataDir)) throw SETUP();
  let browser: Browser | undefined;
  const options: Required<LandmarkerOpts> = {
    runningMode: opts?.runningMode ?? "IMAGE",
    numFaces: opts?.numFaces ?? 8,
    minFaceDetectionConfidence: opts?.minFaceDetectionConfidence ?? 0.5,
    minFacePresenceConfidence: opts?.minFacePresenceConfidence ?? 0.5,
    minTrackingConfidence: opts?.minTrackingConfidence ?? 0.5,
  };
  try {
    // Loaded only when faces are tracked: the browser library costs the server tens of megabytes held for its whole life.
    const { chromium } = await import("playwright");
    browser = await chromium.launch({ headless: true });
    const page: Page = await browser.newPage();
    const require: NodeRequire = Reflect.apply(nodeModule.createRequire, undefined, [join(process.cwd(), "package.json")]);
    const root = dirname(require.resolve("@mediapipe/tasks-vision"));
    const model = await readFile(faceModelPath(dataDir));
    await page.route("**/*", async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/") return route.fulfill({ contentType: "text/html", body: "<html></html>" });
      if (path === "/model.task") return route.fulfill({ body: model });
      const files = new Map<string, string>([
        ["/vision.mjs", join(root, "vision_bundle.mjs")],
        ...["vision_wasm_internal", "vision_wasm_nosimd_internal", "vision_wasm_module_internal"].flatMap((name) =>
          [[`/wasm/${name}.js`, join(root, "wasm", `${name}.js`)] as const, [`/wasm/${name}.wasm`, join(root, "wasm", `${name}.wasm`)] as const]),
      ]);
      const file = files.get(path);
      if (!file) return route.abort();
      return route.fulfill({ path: file, contentType: path.endsWith(".wasm") ? "application/wasm" : "text/javascript" });
    });
    await page.goto("http://localhost/");
    await page.evaluate(`(async (options) => {
      const { FaceLandmarker, FilesetResolver } = await import('/vision.mjs');
      const fileset = await FilesetResolver.forVisionTasks('/wasm');
      const base = { baseOptions: { modelAssetPath: '/model.task', delegate: 'CPU' }, ...options };
      try {
        globalThis.landmarker = await FaceLandmarker.createFromOptions(fileset, base);
        globalThis.landmarkerMode = options.runningMode;
      } catch (err) {
        if (options.runningMode !== 'VIDEO') throw err;
        globalThis.landmarker = await FaceLandmarker.createFromOptions(fileset, { ...base, runningMode: 'IMAGE' });
        globalThis.landmarkerMode = 'IMAGE';
      }
    })(${JSON.stringify(options)})`);
    return {
      detect: async (path, timestampMs) => {
        const bytes = await readFile(path);
        return await page.evaluate(`(async (url, ts) => {
          const image = new Image(); image.src = url; await image.decode();
          let result;
          if (globalThis.landmarkerMode === 'VIDEO') {
            try { result = globalThis.landmarker.detectForVideo(image, ts); }
            catch { result = globalThis.landmarker.detect(image); }
          } else {
            result = globalThis.landmarker.detect(image);
          }
          return result.faceLandmarks.map(landmarks => ({
            x: landmarks.reduce((n, p) => n + p.x, 0) / landmarks.length,
            y: landmarks.reduce((n, p) => n + p.y, 0) / landmarks.length, landmarks
          }));
        })(${JSON.stringify(`data:image/png;base64,${bytes.toString("base64")}`)}, ${timestampMs ?? 0})`) as DetectedFace[];
      },
      close: () => browser!.close(),
    };
  } catch {
    await browser?.close();
    throw SETUP();
  }
}
