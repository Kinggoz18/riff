import type { EditorShotView } from "./types";

/**
 * Recast with this clip as its source. Add to edit there puts the result right after this clip. A trimmed clip sends its
 * In and Out, and Recast cuts that part into a new clip (saved to Assets), so what is recast is what the Editor shows.
 */
export function recastHref(clip: Pick<EditorShotView, "assetId" | "title" | "durationMs" | "id" | "trimInMs" | "trimOutMs">): string {
  const query = new URLSearchParams({ clip: clip.assetId ?? "", name: clip.title || "Clip", dur: String(Math.round(clip.durationMs / 100) / 10), after: clip.id });
  const outMs = clip.trimOutMs ?? clip.durationMs;
  if (clip.trimInMs > 0 || outMs < clip.durationMs) { query.set("in", String(Math.max(0, Math.round(clip.trimInMs)))); query.set("out", String(Math.round(outMs))); }
  return `/recast?${query}`;
}
