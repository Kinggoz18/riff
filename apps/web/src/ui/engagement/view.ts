import type { EngagementState } from "@riff/core";

/**
 * What the screens read in one request: the engagement state, and the few figures its tips depend on. `credit` is what
 * the person can spend now and what one typical picture or clip costs; `storage`, how full their room is. Both are null
 * where there is no balance.
 */
export type EngagementView = EngagementState & {
  credit: { availableMicroUsd: number; freeImagesLeft: number; imageMicroUsd: number | null; videoMicroUsd: number | null } | null;
  storage: { usedBytes: number; quotaBytes: number } | null;
  /** Whether a job of the person's is queued or running: no question is asked then. */
  busy: boolean;
};
