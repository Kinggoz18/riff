"use client";

import { JOB_CONCURRENCY, type EditRegion } from "@riff/core";
import { useCallback, useEffect, useRef, useState } from "react";

/**
 * AI work started from the Editor on a clip: a generative edit, Make it HD, Improve, Remove background, or a still edit from
 * the media bin. Each runs as its own job, so several can run at once, up to what the worker runs side by side. Where its
 * result goes:
 * - `add`: a new clip or sound on the timeline (generative edits)
 * - `take`: the clip itself shows the new take (HD, Improve, a clip's Remove background); Undo brings the old one back
 * - `bin`: a new picture in the media bin (a still edit)
 * - `still`: a new picture that takes a photo's place on the timeline; Undo brings the old one back
 */
export type ClipWork = {
  id: string;
  clipId: string | null;
  land: "add" | "take" | "bin" | "still";
  name: string;
  /** The area a Fix changes, drawn over the player while it runs. */
  region?: EditRegion | null;
  /** One line said once the result is on the timeline, such as where to go next. */
  done?: string;
  startedAt: number;
};

export type WorkResult = { assetId?: string; assetIds?: string[]; generationId?: string; kind?: "video" | "audio" | "image"; durationMs?: number | null; /** A part of the clip was edited: where it starts in the clip. */ spanStartMs?: number };
type JobRead = { status?: string; result?: WorkResult | null; error?: { message?: string; hint?: string } | null };

export const WORK_LIMIT = JOB_CONCURRENCY;
const POLL_MS = 1000;

/** Follows every job started here until it ends, then hands its result over once. It keeps working while the sheet is closed. */
export function useClipWork({ onDone, onFailed }: { onDone: (work: ClipWork, result: WorkResult) => Promise<void>; onFailed: (work: ClipWork, message: string) => void }) {
  const [work, setWork] = useState<ClipWork[]>([]);
  const live = useRef(work);
  live.current = work;
  const handlers = useRef({ onDone, onFailed });
  handlers.current = { onDone, onFailed };
  const settling = useRef(new Set<string>());

  const add = useCallback((next: Omit<ClipWork, "startedAt">) => {
    setWork(current => current.some(row => row.id === next.id) ? current : [...current, { ...next, startedAt: Date.now() }]);
  }, []);

  const running = work.length > 0;
  useEffect(() => {
    if (!running) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      if (stopped) return;
      if (!document.hidden) {
        await Promise.all(live.current.map(async row => {
          if (settling.current.has(row.id)) return;
          try {
            const res = await fetch(`/api/jobs/${encodeURIComponent(row.id)}`, { cache: "no-store" });
            const job = (await res.json()) as JobRead;
            if (stopped) return;
            if (job.status === "succeeded" && job.result) {
              settling.current.add(row.id);
              try { await handlers.current.onDone(row, job.result); }
              finally { settling.current.delete(row.id); setWork(current => current.filter(item => item.id !== row.id)); }
              return;
            }
            if (job.status === "failed" || job.status === "cancelled") {
              setWork(current => current.filter(item => item.id !== row.id));
              handlers.current.onFailed(row, [job.error?.message ?? "The edit did not finish. Nothing was changed.", job.error?.hint].filter(Boolean).join(" "));
              return;
            }
          } catch { /* asked again on the next beat */ }
        }));
      }
      if (!stopped) timer = setTimeout(() => { void poll(); }, POLL_MS);
    };
    timer = setTimeout(() => { void poll(); }, POLL_MS / 2);
    return () => { stopped = true; clearTimeout(timer); };
  }, [running]);

  return { work, add, full: work.length >= WORK_LIMIT };
}
