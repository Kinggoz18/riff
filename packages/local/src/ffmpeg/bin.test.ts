import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { encoderTakes, ffmpegFilters, ffmpegVersionLine, hasFilter, resetFilterCache, resolveFfmpeg, resolveFfprobe } from "./bin.js";

describe("ffmpeg bins", () => {
  it("resolveFfmpeg returns a path that exists", () => {
    expect(existsSync(resolveFfmpeg())).toBe(true);
  }, 15_000);

  it("resolveFfprobe returns a path that exists", () => {
    expect(existsSync(resolveFfprobe())).toBe(true);
  }, 15_000);

  it("ffmpegVersionLine prints a version token", () => {
    expect(ffmpegVersionLine()).toMatch(/\d/);
  }, 15_000);

  it("lists the filters the build has and answers by name", () => {
    resetFilterCache();
    const names = ffmpegFilters();
    expect(names.size).toBeGreaterThan(50);
    for (const needed of ["scale", "loudnorm", "eq", "noise", "colorbalance", "deflicker", "signalstats"]) expect(hasFilter(needed), needed).toBe(true);
    expect(hasFilter("definitely-not-a-filter")).toBe(false);
  }, 15_000);

  it("knows which options of its own an encoder has", () => {
    expect([encoderTakes("aac", "aac_coder"), encoderTakes("aac", "aac_is")]).toEqual([true, true]);
    expect([encoderTakes("aac", "aac"), encoderTakes("aac", "aac_none"), encoderTakes("no-such-encoder", "aac_is")]).toEqual([false, false, false]);
  }, 15_000);
});
