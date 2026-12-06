import { GENERATE_PROMPT_MAX, VIDEO_PROMPT_MAX } from "@riff/core";

/**
 * The longest prompt a take may have on a reshoot: the limit of the model it was made with, which the video worker saves on the
 * take. A take saved before that falls back to the named limit for its kind (a Planner shot takes more than a Create clip).
 */
export function takePromptCap(payload: { shotId?: string | null }, checkpoint?: unknown): number {
  const saved = checkpoint && typeof checkpoint === "object" ? (checkpoint as { promptCap?: unknown }).promptCap : undefined;
  if (typeof saved === "number" && Number.isFinite(saved) && saved > 0) return Math.floor(saved);
  return payload.shotId ? VIDEO_PROMPT_MAX : GENERATE_PROMPT_MAX;
}
