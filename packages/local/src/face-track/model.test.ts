import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { FACE_MODEL_FILE, faceModelLoads, faceModelPath, faceModelPresent } from "./model.js";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
  dirs.length = 0;
});

describe("face landmark model", () => {
  it("is missing until setup downloads it", () => {
    const dir = mkdtempSync(join(tmpdir(), "riff-face-"));
    dirs.push(dir);
    expect(faceModelPresent(dir)).toBe(false);
    expect(faceModelLoads(dir)).toBe(false);
  });

  it("rejects a file that is not the pinned bundle", () => {
    const dir = mkdtempSync(join(tmpdir(), "riff-face-"));
    dirs.push(dir);
    mkdirSync(join(dir, "models"), { recursive: true });
    writeFileSync(faceModelPath(dir), Buffer.alloc(2048, 1));
    expect(faceModelPresent(dir)).toBe(true);
    expect(faceModelLoads(dir)).toBe(false);
    expect(FACE_MODEL_FILE).toBe("face_landmarker.task");
  });
});
