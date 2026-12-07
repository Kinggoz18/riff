import type { ReferenceUse } from "@riff/core";

/**
 * The pictures a take sent: the list its job saved as the request went out, a style's built-in cover included, or, for a take
 * saved before that list was kept, the pictures that were attached.
 */
export function picturesSent(job: { payload?: { references?: ReferenceUse[] }; result?: unknown } | null | undefined): ReferenceUse[] | undefined {
  const saved = (job?.result as { referenceSnapshot?: { references?: unknown } } | null | undefined)?.referenceSnapshot?.references;
  return Array.isArray(saved) ? (saved as ReferenceUse[]) : job?.payload?.references;
}
