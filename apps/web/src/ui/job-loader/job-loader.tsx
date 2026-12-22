"use client";

import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { deployment } from "@/brand";

/** Loaded only when a job is running in a deployment that shows the toy, so the free app never downloads it. */
const FrameToy = lazy(() => import("./frame-toy"));

export type LoaderJob = { status: string; progress?: { fraction: number; label: string } | null; startedAt: number };

/** How long it has run, as a clock: 0:42, 3:05. */
export function elapsedLine(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
}

/** Each time the job moves on (sent, working, further along, saving), one more frame drops in. */
export function useDrops(job: LoaderJob): number {
  const key = `${job.status}|${job.progress?.label ?? ""}|${Math.floor((job.progress?.fraction ?? 0) * 8)}`;
  const seen = useRef<string | null>(null);
  const [drops, setDrops] = useState(1);
  useEffect(() => {
    if (seen.current !== null && seen.current !== key) setDrops(value => value + 1);
    seen.current = key;
  }, [key]);
  return drops;
}

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const read = () => setReduced(query.matches);
    read(); query.addEventListener("change", read);
    return () => query.removeEventListener("change", read);
  }, []);
  return reduced;
}

function useElapsed(startedAt: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => { if (!document.hidden) setNow(Date.now()); }, 1000);
    return () => clearInterval(timer);
  }, []);
  return now - startedAt;
}

const playful = (status: string) => deployment.jobLoader === "playful" && (status === "queued" || status === "running");

function Toy({ job }: { job: LoaderJob }) {
  const drops = useDrops(job);
  const reduced = useReducedMotion();
  const fraction = Math.round(Math.min(1, Math.max(0, job.progress?.fraction ?? 0)) * 100);
  return <div className="job-toy" data-job-toy="">
    {reduced
      ? <div className="job-toy-calm" role="progressbar" aria-label="Progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={fraction}><i style={{ width: `${Math.max(4, fraction)}%` }} /></div>
      : <Suspense fallback={<div className="job-toy-canvas" />}><FrameToy drops={drops} /></Suspense>}
  </div>;
}

/**
 * A running job's toy, above the words that already say what it is doing. It shows only where the deployment asks for the
 * playful loader (`jobLoader` in the deployment record); elsewhere it is nothing, and the screen stays as it was.
 */
export function JobToy({ job }: { job: LoaderJob }) {
  return playful(job.status) ? <Toy job={job} /> : null;
}

function Elapsed({ startedAt }: { startedAt: number }) {
  return <span data-job-elapsed=""> · {elapsedLine(useElapsed(startedAt))}</span>;
}

/** How long the job has run, added to the end of its line of words (" · 0:42") where the toy shows; nothing elsewhere. */
export function JobElapsed({ status, startedAt }: { status: string; startedAt: number }) {
  return playful(status) ? <Elapsed startedAt={startedAt} /> : null;
}

/**
 * The toy with its line of words, for a screen that has nothing else to show while a job runs (a film's first plan). It
 * shows only where the deployment asks for the playful loader; elsewhere the screen stays as it was. `otherwise`: what that
 * place shows with no such job, where the toy stands in for it; it then takes the middle of the canvas.
 */
export function JobWait({ job, otherwise }: { job: (LoaderJob & { words: string }) | null; otherwise?: ReactNode }) {
  if (!job || !playful(job.status)) return <>{otherwise}</>;
  const wait = <div className="job-wait" data-job-wait=""><Toy job={job} /><p role="status">{job.words}<Elapsed startedAt={job.startedAt} /></p></div>;
  return otherwise === undefined ? wait : <div className="kit-empty">{wait}</div>;
}
