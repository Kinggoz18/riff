import type { Json } from "../json.js";
import { resolutionPixels, type ModelCapabilities } from "../provider/schema.js";

export type DraftPicks = {
  draftResolution: string;
  finalResolution: string;
  needsUpscale: boolean;
};

const rankOf = resolutionPixels;

export function pickResolutions(caps: ModelCapabilities): DraftPicks {
  const listed = caps.output.resolutions === "none" ? [] : [...caps.output.resolutions];
  if (!listed.length) return { draftResolution: "model default", finalResolution: "model default", needsUpscale: true };
  listed.sort((a, b) => rankOf(a) - rankOf(b));
  const draftResolution = listed.find((r) => r.toLowerCase() === "480p") ?? listed[0]!;
  const finalResolution = listed.find((r) => r.toLowerCase() === "1080p") ?? listed[listed.length - 1]!;
  const needsUpscale = rankOf(finalResolution) < rankOf("1080p") && !listed.some((r) => r.toLowerCase() === "1080p" || r.toLowerCase() === "4k");
  return { draftResolution, finalResolution, needsUpscale };
}

export function hdNote(needsUpscale: boolean): string | null {
  return needsUpscale ? "Then upscale." : null;
}

export function hdGateValid(approvedSha: string | null, draftSha: string): boolean {
  return approvedSha !== null && approvedSha === draftSha;
}

export type NewDraft = { quality: "draft"; inputs: Json };

export function openTweak(inputs: Json): NewDraft {
  return { quality: "draft", inputs: JSON.parse(JSON.stringify(inputs)) as Json };
}
