import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it, vi } from "vitest";
import { bankMatch } from "@riff/core";
import { loadLandmarker } from "../face-track/detector.js";
import { openPersonVision } from "./vision.js";

it("checks local person-model weights without network inference", async () => {
  const directory = await mkdtemp(join(tmpdir(), "riff-person-native-"));
  const fixture = process.env.RIFF_PERSON_MODEL_FIXTURE;
  const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => { throw new Error("Inference must be offline"); });
  try {
    if (!fixture) {
      await expect(openPersonVision(directory)).rejects.toMatchObject({ code: "unsupported" });
    } else {
      const detector = await loadLandmarker(fileURLToPath(new URL("../face-track/fixtures/", import.meta.url)));
      const vision = await openPersonVision(fixture);
      try {
        const path = fileURLToPath(new URL("../face-track/fixtures/synthetic-face.png", import.meta.url));
        const faces = await detector.detect(path);
        expect(faces).toHaveLength(1);
        const bank = await vision.embed(path, faces[0]!);
        expect(bank).toHaveLength(3);
        expect(bank.every(row => row.length === 128)).toBe(true);
        expect(bankMatch(bank, bank[0]!)).toBeCloseTo(1);
      } finally { await vision.close(); await detector.close(); }
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  } finally { fetchSpy.mockRestore(); await rm(directory, { recursive: true, force: true }); }
}, process.env.RIFF_PERSON_MODEL_FIXTURE ? 600_000 : 10_000);
