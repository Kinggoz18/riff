import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { fakeClipBytes } from "@riff/core/testing";
import { probeMedia } from "../ffmpeg/poster.js";
import { LocalStorage } from "../storage/local-storage.js";
import { storedOutputMeasure } from "./measure.js";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

it("measures the seconds of a stored clip, leaves nothing behind, and reads an unreadable file as unmeasured", async () => {
  const root = mkdtempSync(join(tmpdir(), "riff-measure-"));
  dirs.push(root);
  const tmpDir = join(root, "tmp");
  mkdirSync(tmpDir, { recursive: true });
  const storage = new LocalStorage(join(root, "files"));
  const clip = fakeClipBytes();
  await storage.put("out/clip.mp4", clip, { contentType: "video/mp4", contentLength: clip.byteLength });
  const bad = new TextEncoder().encode("not a clip");
  await storage.put("out/bad.mp4", bad, { contentType: "video/mp4", contentLength: bad.byteLength });
  const measure = storedOutputMeasure({ getStorage: () => storage, tmpDir });
  const { seconds } = await measure([{ key: "out/clip.mp4", bytes: clip.byteLength, contentType: "video/mp4" }]);
  const path = join(root, "truth.mp4");
  writeFileSync(path, clip);
  const truth = (await probeMedia(path)).durationSec!;
  expect(truth).toBeGreaterThan(0);
  expect(seconds).toBe(Math.round(truth * 100) / 100);
  expect(await measure([{ key: "out/bad.mp4", bytes: bad.byteLength, contentType: "video/mp4" }])).toEqual({ seconds: null, height: null, fps: null });
  // The frame of the stored clip: its short side and its frames a second, as ffprobe reads them.
  const info = await probeMedia(path);
  const frame = await measure([{ key: "out/clip.mp4", bytes: clip.byteLength, contentType: "video/mp4" }]);
  expect(frame.height).toBe(Math.min(info.width!, info.height!));
  expect(frame.fps).toBeGreaterThan(0);
  expect(readdirSync(tmpDir)).toEqual([]);
});
