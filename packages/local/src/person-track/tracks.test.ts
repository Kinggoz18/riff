import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { trackPersons, setPersonVisionForTests, type TrackVision } from "./tracks.js";

vi.mock("../ffmpeg/poster.js", () => ({ probeMedia: async () => ({ durationSec: 20, fps: 30 }) }));
vi.mock("../ffmpeg/stills.js", () => ({ extractStills: vi.fn(async () => Array.from({ length: 160 }, (_, i) => `frame-${i}`)) }));
const directories: string[] = [];
afterEach(async () => { setPersonVisionForTests(null); for (const dir of directories.splice(0)) await rm(dir, { recursive: true, force: true }); });

it("samples face boxes and embeddings across the clip, re-identifies both people and reuses the complete checkpoint", async () => {
  const directory = await mkdtemp(join(tmpdir(), "riff-person-track-")); directories.push(directory);
  let opened = 0;
  setPersonVisionForTests(async () => {
    opened++;
    const vision: TrackVision = {
      detect: async path => {
        const frame = Number(path.split("-")[1]);
        return [0, 1].filter(person => person !== 0 || frame < 48 || frame >= 96).map(person => ({ x: frame < 80 ? 0.2 + person * 0.5 : 0.7 - person * 0.5, y: 0.3, landmarks: [{ x: 0.1, y: 0.1, z: person }, { x: 0.3, y: 0.3, z: person }] }));
      },
      embed: async (_path, face) => Array.from({ length: 3 }, () => face.landmarks[0]!.z === 0 ? [1, 0] : [0, 1]),
      close: async () => undefined,
    };
    return vision;
  });
  const analysis = await trackPersons({ path: "source", dataDir: directory, directory, sourceHash: "frozen" });
  expect(analysis.persons).toHaveLength(2);
  expect(analysis.persons.every(person => person.embeddings.length >= 3 && person.embeddings.length <= 5)).toBe(true);
  expect(analysis.persons[0]!.observations.some(row => row.tSec >= 12)).toBe(true);
  expect(analysis.persons[0]!.visibleSec).toBeLessThan(analysis.persons[1]!.visibleSec);
  expect(analysis.persons.every(person => person.observations.every(row => row.mask === "" && row.clothing.length === 0))).toBe(true);
  expect(await trackPersons({ path: "source", dataDir: directory, directory, sourceHash: "frozen" })).toEqual(expect.objectContaining(analysis));
  expect(opened).toBe(1);
  await rm(join(directory, "persons.json"));
  await trackPersons({ path: "source", dataDir: directory, directory, sourceHash: "frozen" });
  expect(opened).toBe(2);
});
