"use client";
import { Menu } from "@/ui/kit/menu";
import { VideoThumbnail } from "@/ui/video-thumbnail";
import { Card, StatusDot, type StatusWord } from "@/ui/kit";
import type { KeyboardEvent } from "react";
import type { JobView } from "./types";
import { takeChanges } from "./take-diff";

function status(job: JobView): StatusWord {
  if (["held", "fail", "unreadable"].includes(job.qa?.status ?? "")) return "Needs you";
  return job.status === "succeeded" ? "Ready" : job.status === "running" ? "Working" : job.status === "failed" ? "Failed" : "Queued";
}
export function TakeStrip({ jobs, selectedId, loading, error, onSelect, onStartFrom }: {
  jobs: JobView[]; selectedId: string | null; loading: boolean; error: boolean; onSelect: (id: string) => void; onStartFrom: (job: JobView) => void;
}) {
  const visible = jobs.filter(job => job.status !== "cancelled" && !job.cancelRequested);
  function onKey(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const step = ["ArrowDown", "ArrowRight"].includes(event.key) ? 1 : ["ArrowUp", "ArrowLeft"].includes(event.key) ? -1 : 0;
    if (!step) return; event.preventDefault(); const next = visible[(index + step + visible.length) % visible.length]; if (!next) return;
    onSelect(next.id); event.currentTarget.closest("ul")?.querySelector<HTMLButtonElement>(`[data-take="${next.id}"] .kit-card-select`)?.focus();
  }
  return <section className="create-takes" aria-label="Takes">
    {loading ? <p className="text-muted" role="status">Loading takes…</p> : error ? <p role="alert">Takes could not be loaded. Reload the page.</p> : !visible.length ? <p className="text-muted">No takes yet.</p> : <ul className="create-take-list">{visible.map((job, index) => {
      const state = status(job); const assetId = job.result?.assetId ?? job.result?.assetIds?.[0];
      return <li key={job.id} data-take={job.id} data-take-status={state} title={`${state} · ${takeChanges(visible[index + 1], job)}`}>
        <Card name={job.displayName ?? `Take ${visible.length - index}`} label={`${job.displayName ?? job.payload.userText ?? job.payload.prompt ?? "Untitled"}, ${state}`} selected={selectedId === job.id} onClick={() => onSelect(job.id)} onKeyDown={event => onKey(event, index)} picture={assetId && job.status === "succeeded" ? job.kind === "video" ? <VideoThumbnail key={assetId} assetId={assetId} hasPoster className="h-full w-full" /> : <img src={`/api/media/${assetId}?poster=1`} alt="" /> : null} meta={<StatusDot status={state} />} menu={<Menu label={`Actions for ${job.displayName ?? `Take ${visible.length - index}`}`} groups={[{ items: [{ label: "Start from this take", onSelect: () => onStartFrom(job) }] }]} trigger={props => <button {...props} type="button" className="kit-icon" aria-label="Take actions" title="Take actions">⋯</button>} />} />
      </li>;
    })}</ul>}
  </section>;
}
