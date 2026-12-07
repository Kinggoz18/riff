"use client";

import { useEffect, useSyncExternalStore } from "react";
import type { EngagementState, QuestionAnswer, QuestionKey, TipKey } from "@riff/core";
import { deployment } from "@/brand";
import { getJson, sendJson } from "@/settings/api";
import type { EngagementView } from "./view";
import { useGuest } from "@/ui/guest";

/**
 * The engagement state, read once per page after the page is idle and shared by every part that shows a piece of it
 * (the header chip, Home's list, a tip, a question). Nothing is read in a build without engagement.
 */
const ON = deployment.engagement === "on";

let view: EngagementView | null = null;
let loading = false;
const listeners = new Set<() => void>();

function emit(next: EngagementView | null): void {
  view = next;
  for (const listener of listeners) listener();
}

function load(): void {
  if (!ON || loading) return;
  loading = true;
  const run = () => void getJson<EngagementView>("/api/engagement/state").then((got) => {
    loading = false;
    if (got.ok) emit(got.data);
  }).catch(() => { loading = false; });
  if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(run, { timeout: 3_000 });
  else window.setTimeout(run, 200);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The state, or null until it has loaded (and always in a build without engagement). */
export function useEngagement(): EngagementView | null {
  const current = useSyncExternalStore(subscribe, () => view, () => null);
  // A guest has no list, tips or questions: nothing is read until they sign in.
  const { visitor } = useGuest();
  useEffect(() => { if (view === null && !visitor) load(); }, [visitor]);
  return current;
}

/** Reads the state again, for a screen whose work just changed what applies (a job ended, an export finished). */
export function refreshEngagement(): void {
  loading = false;
  load();
}

async function act(action: string, body: unknown): Promise<boolean> {
  const got = await sendJson<EngagementState>(`/api/engagement/${action}`, "POST", body);
  if (got.ok && view) emit({ ...view, ...got.data });
  return got.ok;
}

/** Folds the getting-started list to a chip, or opens it again. */
export function collapseStart(collapse: boolean): Promise<boolean> {
  if (view?.start) emit({ ...view, start: { ...view.start, collapsed: collapse } });
  return act("dismiss", { key: "start", collapse });
}

/** Puts the getting-started list, a tip or a question away for good. */
export function dismiss(key: "start" | TipKey | QuestionKey, jobId?: string | null): Promise<boolean> {
  if (view) {
    emit({
      ...view,
      start: key === "start" ? null : view.start,
      tips: view.tips.filter((tip) => tip.key !== key),
      questions: view.questions.filter((q) => !(q.key === key && (jobId === undefined || q.jobId === jobId))),
    });
  }
  return act("dismiss", { key, ...(jobId ? { jobId } : {}) });
}

/** A question was shown, so the weekly limit counts it even if it is never answered. */
export function markAsked(key: QuestionKey, jobId: string | null): void {
  // The answer is not merged: the question stays on screen until it is answered or put away.
  void sendJson("/api/engagement/dismiss", "POST", { key, jobId, seen: true }).catch(() => undefined);
}

export function answer(input: QuestionAnswer): Promise<boolean> {
  return act("answer", input);
}
