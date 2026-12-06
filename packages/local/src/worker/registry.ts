import type { ClaimedJob, HeartbeatUpdate, JobKind, JobQueue } from "@riff/core";
import { EXCLUSIVE_KINDS, isExclusiveKind } from "./constants.js";

export interface WorkerCtx {
  queue: JobQueue;
  heartbeat: (update?: HeartbeatUpdate) => Promise<{ cancelRequested: boolean }>;
}

export type JobHandler = (job: ClaimedJob, ctx: WorkerCtx, signal: AbortSignal) => Promise<unknown>;

const handlers = new Map<JobKind, JobHandler>();

export function register(kind: JobKind, handler: JobHandler): void {
  handlers.set(kind, handler);
}

export function unregister(kind: JobKind): void {
  handlers.delete(kind);
}

export function handlerFor(kind: JobKind): JobHandler | undefined {
  return handlers.get(kind);
}

export function modelKinds(): JobKind[] {
  return (["video", "image", "plan", "recast", "cutout", "edit", "extension"] as JobKind[]).filter((k) => handlers.has(k) || !isExclusiveKind(k));
}

export function visionKinds(): JobKind[] {
  return ["qa", "tag"];
}

export function exclusiveKinds(): JobKind[] {
  return [...EXCLUSIVE_KINDS];
}

export function clearHandlers(): void {
  handlers.clear();
}
