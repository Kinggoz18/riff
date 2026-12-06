import { liveProviderAllowed, RiffError } from "@riff/core";
import type { ProbeInfo } from "./poster.js";

const NO_PICTURE = () => new RiffError("invalid_input", "This clip has no picture.", "Reshoot.");
const NO_STILL = () => new RiffError("invalid_input", "This still could not be read.", "Reshoot.");
const SPEC = () => new RiffError("invalid_input", "The clip did not match what was requested.", "Reshoot.");

export function assertVideoOutput(
  probe: ProbeInfo,
  opts: {
    contentType?: string;
    durationSec?: number;
    aspectRatio?: string;
    generateAudio?: boolean;
    maxDurationSec?: number;
  } = {},
): void {
  const type = (opts.contentType ?? "").toLowerCase();
  if (type.startsWith("audio/")) throw NO_PICTURE();
  if (!probe.width || !probe.height || probe.width < 2 || probe.height < 2) throw NO_PICTURE();
  if (opts.maxDurationSec && (probe.videoDurationSec ?? probe.durationSec ?? 0) > opts.maxDurationSec + 0.001) throw SPEC();
  if (!liveProviderAllowed()) return;
  if (opts.generateAudio === true && !probe.hasAudio) throw SPEC();
  if (typeof opts.durationSec === "number" && opts.durationSec > 0 && probe.durationSec !== null) {
    const slack = Math.max(0.5, opts.durationSec * 0.2);
    if (Math.abs(probe.durationSec - opts.durationSec) > slack) throw SPEC();
  }
  if (opts.aspectRatio) {
    const m = opts.aspectRatio.match(/^(\d+):(\d+)$/);
    if (m) {
      const want = Number(m[1]) / Number(m[2]);
      const got = probe.width / probe.height;
      if (want > 0 && Math.abs(got - want) / want > 0.12) throw SPEC();
    }
  }
}

export function assertImageOutput(
  probe: { width: number | null; height: number | null },
  opts: { contentType?: string } = {},
): void {
  const type = (opts.contentType ?? "").toLowerCase();
  if (type.includes("svg")) return;
  if (!probe.width || !probe.height || probe.width < 2 || probe.height < 2) throw NO_STILL();
}
