import type { JobView } from "./types";

const LABELS: Array<[keyof JobView["payload"], string]> = [
  ["cameraPresetId", "Camera"], ["stylePresetId", "Style"], ["aspectRatio", "Shape"], ["durationSec", "Length"], ["resolution", "Size"],
];

/** What changed from the earlier take to this one, in a few plain words: "Camera: push-in → static; seed". Empty when nothing did. */
export function takeChanges(earlier: JobView | undefined, take: JobView): string {
  if (!earlier) return "First take";
  const out: string[] = [];
  const a = earlier.payload as Record<string, unknown>;
  const b = take.payload as Record<string, unknown>;
  const words = (x: unknown) => (x === null || x === undefined || x === "" ? "none" : String(x));
  const was = (a.userText ?? a.prompt) as string | undefined;
  const now = (b.userText ?? b.prompt) as string | undefined;
  if (was !== now) out.push("Prompt");
  for (const [key, label] of LABELS) if (a[key] !== b[key]) out.push(`${label}: ${words(a[key])} → ${words(b[key])}`);
  if ((a.model as string | undefined) !== (b.model as string | undefined) && (a.model || b.model)) out.push(`Model: ${words(a.model)} → ${words(b.model)}`);
  if (a.seed !== b.seed && (a.seed !== undefined || b.seed !== undefined)) out.push("seed");
  return out.length ? out.join("; ") : "Same inputs";
}
