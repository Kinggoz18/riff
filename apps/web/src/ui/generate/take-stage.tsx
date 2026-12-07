"use client";
import { EmptyState, StatusDot } from "@/ui/kit";
import { aspectValue, progressCopy } from "@riff/core";
import type { CSSProperties } from "react";
import type { JobView } from "./types";
import { JobElapsed, JobToy } from "@/ui/job-loader/job-loader";
import { QuestionBlock } from "@/ui/engagement/engagement-ui";

export function TakeStage({ jobs, selectedId }: { jobs: JobView[]; selectedId: string | null }) {
  const job = jobs.find(row => row.id === selectedId && row.status !== "cancelled" && !row.cancelRequested);
  if (!job) return <EmptyState>Describe a shot below. Your takes appear here.</EmptyState>;
  const assetId = job.status === "succeeded" ? job.result?.assetId ?? job.result?.assetIds?.[0] : null;
  const aspect = aspectValue(job.payload.aspectRatio ?? "16:9") ?? 16 / 9;
  return <div className="create-take-stage" aria-label="Selected take">
    {assetId ? job.kind === "image" ? <img src={`/api/media/${assetId}`} alt={job.displayName ?? "Selected take"} /> : <video key={assetId} style={{ "--take-aspect": aspect } as CSSProperties} src={`/api/media/${assetId}`} controls playsInline preload="auto" /> : <div className="kit-empty"><JobToy job={{ status: job.status, progress: job.progress, startedAt: Date.parse(job.createdAt) }} /><StatusDot status={job.status === "failed" ? "Failed" : job.status === "running" ? "Working" : "Queued"} />{job.status === "failed" ? <><p role="alert">{job.error?.message} {job.error?.hint}</p><QuestionBlock questionKey="failed-job" jobId={job.id} /></> : <p>{progressCopy({ kind: job.kind ?? "video", quality: job.payload.quality, etaSec: job.progress?.etaSec })}<JobElapsed status={job.status} startedAt={Date.parse(job.createdAt)} /></p>}</div>}
  </div>;
}
