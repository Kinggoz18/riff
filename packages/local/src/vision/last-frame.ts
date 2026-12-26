import { isBlockedShot, LAST_FRAME_PROMPT, neededAtStart, parseLastFrame, QA_PAID_TIMEOUT_MS, type Job, type Project, type Shot } from "@riff/core";
import { framesOnlyShots } from "../jobs/end-pictures.js";
import type { SecretBox } from "../secrets/secrets.js";
import type { SettingsStore } from "../settings/settings-store.js";
import { describeVision, type DescribeVisionOpts } from "./describe.js";

/**
 * How many people a clip's last frame is looked at for before the shot after it is made: those that shot starts from it with, on a
 * model that is sent no pictures of them, where the picture check is on (Settings, Quality). None, and no look, for any other shot.
 * The price of a run asks the same thing.
 */
export async function lastFrameNeeds(env: { settings: SettingsStore; secrets: SecretBox }, next: Shot | undefined, before: Shot, project: Pick<Project, "world">): Promise<number> {
  if (!next || isBlockedShot(next) || isBlockedShot(before) || env.settings.getQa().pictureCheck === false) return 0;
  const cast = project.world.memory?.cast ?? [];
  const needed = neededAtStart(next, (castId) => cast.find((item) => item.id === castId)?.kind !== "product").length;
  return needed && (await framesOnlyShots(env, [next], project.world, [next]))(next) ? needed : 0;
}

/** Whether fewer can be made out in it than the next shot needs. Null where the look failed or could not be read: a check that did not run never stops a film. */
export async function lastFrameUnclear(opts: { job: Job; needed: number; framePath: string; projectId: string | null; startedAt: number; signal: AbortSignal } & Pick<DescribeVisionOpts, "queue" | "settings" | "secrets" | "storage" | "usage" | "ledger" | "log" | "clock" | "heartbeat" | "sleep" | "clientFor">): Promise<boolean | null> {
  const { job, needed, framePath, signal, ...rest } = opts;
  try {
    const { text } = await describeVision({ ...rest, jobId: job.id, ownerId: job.ownerId, role: "qaVision", prompt: LAST_FRAME_PROMPT, framePaths: [framePath], frameLabels: ["The last frame"], timeoutMs: Math.min(job.timeoutMs, QA_PAID_TIMEOUT_MS), checkpointKey: "last-frame", progressLabel: "Checking the last frame" }, signal);
    const clear = parseLastFrame(text);
    return clear === null ? null : clear < needed;
  } catch (error) {
    if (signal.aborted) throw error;
    opts.log.append({ jobId: job.id, projectId: opts.projectId, actor: "runner", action: "last_frame_unread", detail: { reason: "refused" } });
    return null;
  }
}
