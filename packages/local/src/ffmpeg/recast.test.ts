import { mkdtempSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { resolveFfmpeg, resolveFfprobe, vocalPitchKind } from "./bin.js";
import { embedGuideVocals, extractOriginalAudio, holdLastFrame, muxChosenAudio, muxOriginalAudio, pitchFilterArgs, pitchVocals, prepareClip, restoreOriginalAudio } from "./recast.js";
import { probeMedia } from "./poster.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tmp(): string {
  const dir = mkdtempSync(join(tmpdir(), "riff-recast-ff-"));
  dirs.push(dir);
  return dir;
}

function makeClip(path: string, withAudio: boolean): void {
  const args = ["-y", "-f", "lavfi", "-i", "testsrc=duration=1:size=1280x720:rate=30"];
  if (withAudio) args.push("-f", "lavfi", "-i", "sine=frequency=440:duration=1");
  args.push("-pix_fmt", "yuv420p", "-shortest", path);
  const r = spawnSync(resolveFfmpeg(), args, { encoding: "utf8" });
  expect(r.status).toBe(0);
}

describe("recast ffmpeg", () => {
  it("pitches with rubberband or the asetrate fallback", () => {
    const kind = vocalPitchKind();
    expect(kind === "rubberband" || kind === "asetrate").toBe(true);
    if (kind === "rubberband") expect(pitchFilterArgs()).toContain("rubberband");
    else expect(pitchFilterArgs()).toContain("asetrate");
  });

  it("keeps duration when pitching and leaves the original mix bytes alone", async () => {
    const dir = tmp();
    const clip = join(dir, "in.mp4");
    const original = join(dir, "orig.aac");
    const pitched = join(dir, "pitched.wav");
    makeClip(clip, true);
    await extractOriginalAudio(clip, original);
    const before = spawnSync(resolveFfprobe(), ["-v", "error", "-show_entries", "format=duration,size", "-of", "json", original], {
      encoding: "utf8",
    });
    await pitchVocals(original, pitched);
    const after = spawnSync(resolveFfprobe(), ["-v", "error", "-show_entries", "format=duration,size", "-of", "json", original], {
      encoding: "utf8",
    });
    expect(after.stdout).toBe(before.stdout);
    const origProbe = await probeMedia(clip);
    const pitchedProbe = await probeMedia(pitched);
    expect(origProbe.durationSec).not.toBeNull();
    expect(pitchedProbe.durationSec).not.toBeNull();
    expect(Math.abs((pitchedProbe.durationSec ?? 0) - (origProbe.durationSec ?? 0))).toBeLessThan(0.12);
  }, 30_000);

  it("prepares at 24 fps with a 960px long side", async () => {
    const dir = tmp();
    const clip = join(dir, "in.mp4");
    const out = join(dir, "prep.mp4");
    makeClip(clip, true);
    await prepareClip(clip, out);
    const probe = await probeMedia(out);
    expect(probe.width).toBe(960);
    expect(probe.height).toBe(540);
    expect(probe.hasAudio).toBe(false);
  }, 30_000);

  it("keeps a 720 px short side when the long side is raised", async () => {
    const dir = tmp();
    const clip = join(dir, "in.mp4");
    const out = join(dir, "prep.mp4");
    makeClip(clip, true);
    await prepareClip(clip, out, { longSide: 1280 });
    const probe = await probeMedia(out);
    expect(Math.min(probe.width ?? 0, probe.height ?? 0)).toBe(720);
    expect(Math.max(probe.width ?? 0, probe.height ?? 0)).toBe(1280);
  }, 30_000);

  it("drops generated audio and muxes the kept mix", async () => {
    const dir = tmp();
    const video = join(dir, "vid.mp4");
    const mix = join(dir, "mix.wav");
    const out = join(dir, "out.mp4");
    makeClip(video, true);
    const wav = spawnSync(
      resolveFfmpeg(),
      ["-y", "-f", "lavfi", "-i", "sine=frequency=2000:duration=1", mix],
      { encoding: "utf8" },
    );
    expect(wav.status).toBe(0);
    await muxOriginalAudio(video, mix, out);
    const probe = await probeMedia(out);
    expect(probe.hasAudio).toBe(true);
    const low = meanVolume(out, "lowpass=f=400");
    const high = meanVolume(out, "highpass=f=1500");
    expect(high).toBeGreaterThan(low + 8);
  }, 30_000);

  it("embeds pitched vocals on the silent guide", async () => {
    const dir = tmp();
    const clip = join(dir, "in.mp4");
    const prep = join(dir, "prep.mp4");
    const vocals = join(dir, "vox.wav");
    const guide = join(dir, "guide.mp4");
    makeClip(clip, true);
    await prepareClip(clip, prep);
    expect(spawnSync(resolveFfmpeg(), ["-y", "-f", "lavfi", "-i", "sine=frequency=880:duration=1", vocals], { encoding: "utf8" }).status).toBe(0);
    await embedGuideVocals({ videoPath: prep, vocalsPath: vocals, outputPath: guide });
    const probe = await probeMedia(guide);
    expect(probe.hasAudio).toBe(true);
    expect(probe.width).toBe(960);
  }, 30_000);

  it("holds the last frame for a 0.4 s picture gap and refuses a larger one", async () => {
    const dir = tmp();
    const short = join(dir, "short.mp4");
    const held = join(dir, "held.mp4");
    expect(spawnSync(resolveFfmpeg(), ["-y", "-f", "lavfi", "-i", "testsrc=duration=0.6:size=64x36:rate=24", "-an", "-pix_fmt", "yuv420p", short], { encoding: "utf8" }).status).toBe(0);
    await holdLastFrame({ videoPath: short, outputPath: held, targetFrames: 24 });
    const mix = join(dir, "mix.m4a");
    expect(spawnSync(resolveFfmpeg(), ["-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=1", "-c:a", "aac", mix], { encoding: "utf8" }).status).toBe(0);
    const out = join(dir, "out.mp4");
    await restoreOriginalAudio({ videoPath: held, originalPath: mix, vocalsPath: mix, audioExport: "full", outputPath: out, sourceSec: 1 });
    expect((await probeMedia(out)).hasAudio).toBe(true);
    await expect(
      restoreOriginalAudio({ videoPath: short, originalPath: mix, vocalsPath: mix, audioExport: "full", outputPath: join(dir, "fail.mp4"), sourceSec: 2 }),
    ).rejects.toMatchObject({ message: expect.stringMatching(/does not match the source/i) });
  }, 30_000);

  it("held piece muxes source audio from the piece start, not time zero", async () => {
    const dir = tmp();
    const video = join(dir, "vid.mp4");
    const original = join(dir, "orig.wav");
    makeClip(video, false);
    expect(spawnSync(resolveFfmpeg(), ["-y", "-f", "lavfi", "-i", "sine=frequency=220:duration=1.5", "-f", "lavfi", "-i", "sine=frequency=2000:duration=1.5", "-filter_complex", "[0:a][1:a]concat=n=2:v=0:a=1", original], { encoding: "utf8" }).status).toBe(0);
    const early = join(dir, "early.mp4");
    const late = join(dir, "late.mp4");
    await muxChosenAudio({ videoPath: video, originalPath: original, vocalsPath: original, audioExport: "full", outputPath: early, sourceSec: 1, audioStartSec: 0 });
    await muxChosenAudio({ videoPath: video, originalPath: original, vocalsPath: original, audioExport: "full", outputPath: late, sourceSec: 1, audioStartSec: 1.6 });
    expect(meanVolume(early, "lowpass=f=400")).toBeGreaterThan(meanVolume(late, "lowpass=f=400") + 8);
    expect(meanVolume(late, "highpass=f=1500")).toBeGreaterThan(meanVolume(early, "highpass=f=1500") + 8);
    expect((await probeMedia(late)).durationSec).toBeCloseTo(1, 1);
  }, 30_000);

  it("voice uses vocals and full uses the original mix", async () => {
    const dir = tmp();
    const video = join(dir, "vid.mp4");
    const original = join(dir, "orig.wav");
    const vocals = join(dir, "vox.wav");
    makeClip(video, false);
    expect(spawnSync(resolveFfmpeg(), ["-y", "-f", "lavfi", "-i", "sine=frequency=220:duration=1", original], { encoding: "utf8" }).status).toBe(0);
    expect(spawnSync(resolveFfmpeg(), ["-y", "-f", "lavfi", "-i", "sine=frequency=2000:duration=1", vocals], { encoding: "utf8" }).status).toBe(0);
    const voiceOut = join(dir, "voice.mp4");
    const fullOut = join(dir, "full.mp4");
    await muxChosenAudio({ videoPath: video, originalPath: original, vocalsPath: vocals, audioExport: "voice", outputPath: voiceOut });
    await muxChosenAudio({ videoPath: video, originalPath: original, vocalsPath: vocals, audioExport: "full", outputPath: fullOut });
    expect(meanVolume(voiceOut, "highpass=f=1500")).toBeGreaterThan(meanVolume(voiceOut, "lowpass=f=400") + 8);
    expect(meanVolume(fullOut, "lowpass=f=400")).toBeGreaterThan(meanVolume(voiceOut, "lowpass=f=400") + 8);
    const lateVoice = join(dir, "late-voice.mp4");
    expect(spawnSync(resolveFfmpeg(), ["-y", "-f", "lavfi", "-i", "sine=frequency=220:duration=1.5", "-f", "lavfi", "-i", "sine=frequency=2000:duration=1.5", "-filter_complex", "[0:a][1:a]concat=n=2:v=0:a=1", join(dir, "orig2.wav")], { encoding: "utf8" }).status).toBe(0);
    expect(spawnSync(resolveFfmpeg(), ["-y", "-f", "lavfi", "-i", "sine=frequency=330:duration=1.5", "-f", "lavfi", "-i", "sine=frequency=3000:duration=1.5", "-filter_complex", "[0:a][1:a]concat=n=2:v=0:a=1", join(dir, "vox2.wav")], { encoding: "utf8" }).status).toBe(0);
    await muxChosenAudio({ videoPath: video, originalPath: join(dir, "orig2.wav"), vocalsPath: join(dir, "vox2.wav"), audioExport: "voice", outputPath: lateVoice, sourceSec: 1, audioStartSec: 1.6 });
    expect(meanVolume(lateVoice, "highpass=f=1500")).toBeGreaterThan(meanVolume(lateVoice, "lowpass=f=400") + 8);
  }, 30_000);
});

function meanVolume(path: string, filter: string): number {
  const r = spawnSync(resolveFfmpeg(), ["-y", "-i", path, "-af", `${filter},volumedetect`, "-f", "null", "-"], { encoding: "utf8" });
  const m = /mean_volume:\s*([-.\d]+)/.exec(`${r.stdout}\n${r.stderr}`);
  return m ? Number(m[1]) : -91;
}
