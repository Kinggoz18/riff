import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { resolveFfmpeg } from "../ffmpeg/bin.js";
import { openLocal } from "../runtime.js";
import { saveAudioAsset } from "./audio-api.js";

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
function setup() {
  const dataDir = mkdtempSync(join(tmpdir(), "riff-audio-")); dirs.push(dataDir);
  mkdirSync(join(dataDir, "files")); mkdirSync(join(dataDir, "tmp")); writeFileSync(join(dataDir, "secret.key"), randomBytes(32));
  return { s: openLocal({ dataDir, start: false }), dataDir };
}
function make(dir: string, name: string, args: string[]): Buffer {
  const out = join(dir, name);
  const r = spawnSync(resolveFfmpeg(), ["-y", ...args, out], { encoding: "utf8" });
  expect(r.status, r.stderr).toBe(0);
  return readFileSync(out);
}
const upload = (bytes: Buffer, type: string, name = "tone.wav") => ({ name, type, size: bytes.length, stream: async function* () { yield new Uint8Array(bytes); } });

describe("saveAudioAsset", () => {
  it("accepts an MP3 whose cover art is a picture stream", async () => {
    const { s, dataDir } = setup();
    const mp3 = make(dataDir, "cover.mp3", ["-f", "lavfi", "-i", "sine=frequency=440:duration=2", "-f", "lavfi", "-i", "color=c=red:s=64x64:d=1", "-map", "0:a", "-map", "1:v", "-frames:v", "1", "-c:a", "libmp3lame", "-c:v", "mjpeg", "-disposition:v", "attached_pic"]);
    const { assetId } = await saveAudioAsset({ ownerId: "local", file: upload(mp3, "audio/mpeg", "Song.mp3"), repository: s.repository, storage: s.getStorage() });
    expect(await s.repository.getAsset(assetId)).toMatchObject({ kind: "audio", width: null, height: null });
    s.db.close();
  });

  it("stores a WAV and an M4A as audio assets with their length", async () => {
    const { s, dataDir } = setup();
    const wav = make(dataDir, "a.wav", ["-f", "lavfi", "-i", "sine=frequency=440:duration=2"]);
    const m4a = make(dataDir, "a.m4a", ["-f", "lavfi", "-i", "sine=frequency=330:duration=3", "-c:a", "aac"]);
    for (const [bytes, type, name, secs] of [[wav, "audio/wav", "Rain tone.wav", 2], [m4a, "audio/mp4", "Pad.m4a", 3]] as const) {
      const { assetId } = await saveAudioAsset({ ownerId: "local", file: upload(bytes, type, name), repository: s.repository, storage: s.getStorage() });
      const asset = await s.repository.getAsset(assetId);
      expect(asset).toMatchObject({ kind: "audio", source: "upload", contentType: type, width: null, height: null });
      expect(asset!.durationSec).toBeCloseTo(secs, 0);
      expect(asset!.name).toBe(name.replace(/\.[^.]+$/, ""));
    }
    s.db.close();
  }, 60_000);

  it("refuses a mislabelled file, a video, an empty file and an unlisted type", async () => {
    const { s, dataDir } = setup();
    const wav = make(dataDir, "a.wav", ["-f", "lavfi", "-i", "sine=duration=1"]);
    const video = make(dataDir, "v.mp4", ["-f", "lavfi", "-i", "testsrc=duration=1:size=64x64:rate=10", "-f", "lavfi", "-i", "sine=duration=1", "-shortest", "-pix_fmt", "yuv420p"]);
    const deps = { ownerId: "local", repository: s.repository, storage: s.getStorage() };
    await expect(saveAudioAsset({ ...deps, file: upload(wav, "audio/mpeg") })).rejects.toThrow(/not readable audio/);
    await expect(saveAudioAsset({ ...deps, file: upload(video, "audio/mp4") })).rejects.toThrow(/not readable audio/);
    await expect(saveAudioAsset({ ...deps, file: upload(Buffer.alloc(0), "audio/wav") })).rejects.toThrow();
    await expect(saveAudioAsset({ ...deps, file: upload(wav, "audio/ogg") })).rejects.toThrow(/MP3, WAV or M4A/);
    expect((await s.repository.listGenerations("local")).items).toEqual([]);
    s.db.close();
  }, 60_000);
});
