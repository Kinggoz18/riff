import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { mediaProcess } from "../person-track/cuts.js";
import { stitchGeneratedPieces } from "../jobs/stitch-api.js";
import { probeMedia } from "./poster.js";
import { pieceHoldSeconds, prepareGeneratedPiece } from "./stitch.js";
import { resolveFfmpeg } from "./bin.js";
async function sampleAudio(path: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn(resolveFfmpeg(), ["-v", "error", "-i", path, "-t", "1", "-f", "s16le", "-ac", "1", "-ar", "8000", "pipe:1"], { stdio: ["ignore", "pipe", "ignore"] });
    const chunks: Buffer[] = []; child.stdout.on("data", bytes => chunks.push(bytes)); child.on("error", reject); child.on("close", code => code ? reject(new Error("audio decode")) : resolve(Buffer.concat(chunks)));
  });
}
const energy = (samples: Buffer, hz: number) => { let real = 0, imaginary = 0; for (let i = 0; i < samples.length / 2; i++) { const value = samples.readInt16LE(i * 2); real += value * Math.cos(2 * Math.PI * hz * i / 8000); imaginary += value * Math.sin(2 * Math.PI * hz * i / 8000); } return Math.hypot(real, imaginary); };
it("crossfades only the overlap and replaces generated sound with the original", async () => {
  const directory = await mkdtemp(join(tmpdir(), "riff-piece-audio-"));
  try {
    const first = join(directory, "a.mp4"), second = join(directory, "b.mp4"), original = join(directory, "original.mp4"), output = join(directory, "joined.mp4");
    for (const [path, color, seconds, hz] of [[first, "red", 2, 1000], [second, "blue", 2, 1000], [original, "green", 3.5, 440]] as const) await mediaProcess(["-y", "-f", "lavfi", "-i", `color=${color}:s=64x36:r=30:d=${seconds}`, "-f", "lavfi", "-i", `sine=frequency=${hz}:duration=${seconds}`, "-c:v", "libx264", "-c:a", "aac", "-shortest", path]);
    const pieces = [0, 1].map(index => ({ index, startSec: index ? 1.5 : 0, endSec: index ? 3.5 : 2, durationSec: 2, callSec: 2, overlapSec: index ? 0.5 : 0, shotCut: false }));
    await stitchGeneratedPieces({ inputs: [first, second], pieces, output, originalPath: original, signal: new AbortController().signal });
    const probe = await probeMedia(output); expect(probe.durationSec).toBeCloseTo(3.5, 1); expect(probe.hasAudio).toBe(true);
    const audio = await sampleAudio(output); expect(energy(audio, 440)).toBeGreaterThan(energy(audio, 1000) * 20);
    const silent = join(directory, "silent.mp4");
    await stitchGeneratedPieces({ inputs: [first, second], pieces: pieces.map(piece => ({ ...piece, overlapSec: 0, shotCut: true })), output: silent, signal: new AbortController().signal });
    const silentProbe = await probeMedia(silent); expect(silentProbe.hasAudio).toBe(false); expect(silentProbe.durationSec).toBeCloseTo(4, 1);
  } finally { await rm(directory, { recursive: true, force: true }); }
}, 30_000);
it("holds the last frame for at most half a second and rejects larger gaps", async () => {
  const directory = await mkdtemp(join(tmpdir(), "riff-piece-gap-"));
  try {
    const source = join(directory, "source.mp4"), held = join(directory, "held.mp4");
    await mediaProcess(["-y", "-f", "lavfi", "-i", "color=red:s=64x36:r=30:d=0.6", "-c:v", "libx264", source]);
    expect(pieceHoldSeconds(0.5, 1)).toBe(0.5);
    await prepareGeneratedPiece(source, held, 1, new AbortController().signal);
    expect((await probeMedia(held)).videoDurationSec).toBeCloseTo(1, 2);
    await expect(prepareGeneratedPiece(source, held, 1.2, new AbortController().signal)).rejects.toMatchObject({ code: "invalid_input", message: expect.stringContaining("0.5 s") });
  } finally { await rm(directory, { recursive: true, force: true }); }
});
it("does not let a longer generated audio stream hide a picture gap", async () => {
  const directory = await mkdtemp(join(tmpdir(), "riff-piece-picture-gap-"));
  try {
    const path = join(directory, "audio-longer.mp4");
    await mediaProcess(["-y", "-f", "lavfi", "-i", "color=red:s=64x36:r=30:d=0.6", "-f", "lavfi", "-i", "sine=frequency=1000:duration=1.2", "-c:v", "libx264", "-c:a", "aac", path]);
    const probe = await probeMedia(path);
    expect(probe.durationSec).toBeGreaterThanOrEqual(1.2); expect(probe.videoDurationSec).toBeCloseTo(0.6);
    await expect(prepareGeneratedPiece(path, join(directory, "out.mp4"), 1.2, new AbortController().signal)).rejects.toMatchObject({ code: "invalid_input" });
  } finally { await rm(directory, { recursive: true, force: true }); }
});
