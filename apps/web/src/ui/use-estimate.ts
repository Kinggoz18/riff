"use client";

import { useEffect, useState } from "react";
import type { ReferenceUse, Estimate } from "@riff/core";
import { getJson, postForm } from "@/settings/api";

export type EstimateQuery = {
  kind: string;
  projectId?: string;
  projectRevision?: number;
  /**
   * The words, for a review made when Let it rip is pressed (`reviewEstimateNow`) or of words already saved. Never pass text
   * that is being typed to `useEstimate`: the price shown while typing follows the settings only.
   */
  prompt?: string;
  castIds?: string[];
  /** Create: the take is tied to the project, so the project's place pictures and pinned cast are sent and counted too. */
  useProject?: boolean;
  photoreal?: boolean;
  jobId?: string | null;
  shotIds?: string[];
  shotRevision?: string;
  motionGuideAssetId?: string | null;
  references?: ReferenceUse[];
  rejectedFaceModels?: string[];
  startImageAssetId?: string | null;
  lastImageAssetId?: string | null;
  sourceAssetId?: string | null;
  stylePresetId?: string | null;
  durationSec?: number;
  aspectRatio?: string;
  resolution?: string;
  imageTask?: string;
  shots?: number;
  durationsSec?: number[];
  count?: number;
  /** A voiceover's words in characters, for a voice billed by the character (all lines together). */
  characters?: number;
  packs?: number;
  motionGuide?: string;
  upscale?: boolean;
  missing?: boolean;
  hasReferences?: boolean;
  hasGuide?: boolean;
  hasAudio?: boolean;
  describe?: boolean;
  /** This job's own model pick, as `{ provider, id }`. */
  modelOverride?: { provider: string; id: string; version?: string } | null;
  /** Stills: make two and pick the better. */
  pickBest?: boolean;
  /** Avatar sheet likeness check. */
  likeness?: boolean;
  /** Blocked-shot draft with the look-and-revise pass. */
  reviseScene?: boolean;
  planReview?: boolean;
  /** A plan: how often it looks at the pictures it is given (`planLooks`). */
  looks?: number;
  pictureCheck?: boolean;
  /** HD only. */
  hdMode?: "rerender" | "upscale-draft";
  /** Generative edit: which one. */
  op?: string;
  /** Seconds of a take (`jobId`) made again: whether they stop before its end or run to it. Priced on the model that made it. */
  remake?: "inside" | "to-end";
  /** A blocked shot: the layout clip's length and cuts. The quote follows the model the layout route picks. */
  layout?: { durationSec: number; cuts: number[] };
  /** Planner drafts: the lengths of the shots that get extra takes when Settings asks for more than one. */
  takeShotsSec?: number[];
  /** Planner drafts: priced as they would be sent now. A shot with no picture yet is made from its words, not from one to come. */
  asItIs?: boolean;
};

export const ESTIMATE_TIMEOUT_MS = 15_000;
/**
 * An answer with no price is asked for again after these waits: the server may have been restarting, or a model's rates not read
 * yet, and the screen would say so until it was reloaded. A model that lists no price costs three small requests more.
 */
export const ASK_AGAIN_MS = [4_000, 15_000, 45_000] as const;
/** Past this, a quote is sent as a POST body, well inside what any proxy accepts in a web address. */
const GET_MAX_CHARS = 2_000;
const cache = new Map<string, { at: number; value: Estimate }>();
const inflight = new Map<string, Shared>();
const failedEstimate = (): Estimate => ({ oneTake: null, upTo: null, lines: [], reviewError: "Inputs and cost could not be checked. Reload the page." });

export function estimateParams(query: EstimateQuery): string {
  const params = new URLSearchParams();
  params.set("kind", query.kind);
  if (query.projectId) params.set("projectId", query.projectId);
  if (query.projectRevision !== undefined) params.set("projectRevision", String(query.projectRevision));
  if (query.prompt) params.set("prompt", query.prompt);
  if (query.castIds?.length) params.set("castIds", query.castIds.join(","));
  if (query.useProject) params.set("useProject", "1");
  if (query.photoreal) params.set("photoreal", "1");
  if (query.rejectedFaceModels?.length) params.set("rejectedFaceModels", JSON.stringify(query.rejectedFaceModels));
  if (query.shotIds?.length) params.set("shotIds", query.shotIds.join(","));
  if (query.shotRevision) params.set("shotRevision", query.shotRevision);
  if (query.references?.length) params.set("references", JSON.stringify(query.references));
  for (const key of ["jobId", "motionGuideAssetId", "startImageAssetId", "lastImageAssetId", "sourceAssetId", "stylePresetId"] as const) if (query[key]) params.set(key, query[key]);
  for (const key of ["aspectRatio", "resolution", "imageTask"] as const) if (query[key]) params.set(key, query[key]);
  if (query.durationSec !== undefined) params.set("durationSec", String(query.durationSec));
  if (query.durationsSec?.length) params.set("durationsSec", query.durationsSec.join(","));
  if (query.shots !== undefined) params.set("shots", String(query.shots));
  if (query.count !== undefined) params.set("count", String(query.count));
  if (query.characters !== undefined) params.set("characters", String(query.characters));
  if (query.packs !== undefined) params.set("packs", String(query.packs));
  if (query.motionGuide) params.set("motionGuide", query.motionGuide);
  if (query.upscale) params.set("upscale", "1");
  if (query.missing) params.set("missing", "1");
  if (query.hasGuide) params.set("hasGuide", "1");
  if (query.hasReferences) params.set("hasReferences", "1");
  if (query.hasAudio) params.set("hasAudio", "1");
  if (query.describe) params.set("describe", "1");
  if (query.modelOverride) params.set("modelOverride", JSON.stringify(query.modelOverride));
  if (query.hdMode) params.set("hdMode", query.hdMode);
  if (query.pickBest) params.set("pickBest", "1");
  if (query.likeness) params.set("likeness", "1");
  if (query.reviseScene) params.set("reviseScene", "1");
  if (query.planReview) params.set("planReview", "1");
  if (query.looks) params.set("looks", String(query.looks));
  if (query.pictureCheck) params.set("pictureCheck", "1");
  if (query.op) params.set("op", query.op);
  if (query.remake) params.set("remake", query.remake);
  if (query.layout) params.set("layout", JSON.stringify(query.layout));
  if (query.takeShotsSec?.length) params.set("takeShotsSec", query.takeShotsSec.join(","));
  if (query.asItIs) params.set("asItIs", "1");
  return params.toString();
}

type Shared = { promise: Promise<Estimate | null>; controller: AbortController; waiters: number };

/**
 * Callers asking for the same inputs share one request. Each caller holds a count; the request is cancelled and
 * forgotten only when the last caller goes away, so a remount never inherits a cancelled result.
 */
function loadEstimate(params: string, signal: AbortSignal): Promise<Estimate | null> {
  const hit = cache.get(params);
  if (hit && Date.now() - hit.at < 10_000) return Promise.resolve(hit.value);
  let entry = inflight.get(params);
  if (!entry) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort("timeout"), ESTIMATE_TIMEOUT_MS);
    const cancelled = () => controller.signal.aborted && controller.signal.reason !== "timeout";
    const timedOut = new Promise<Estimate | null>(resolve => {
      controller.signal.addEventListener("abort", () => resolve(cancelled() ? null : failedEstimate()), { once: true });
    });
    // The words, or any long quote (many shots, cast or references), go in the body: the proxy in front of the server refuses
    // a web address past 8 KB, and the lists that make a quote long follow the model, so they have no ceiling of their own.
    const ask = params.length > GET_MAX_CHARS || new URLSearchParams(params).has("prompt")
      ? postForm<Estimate>("/api/usage/estimate", params, { signal: controller.signal })
      : getJson<Estimate>(`/api/usage/estimate?${params}`, { signal: controller.signal });
    const request = ask.then((got) => {
      if (controller.signal.aborted) return cancelled() ? null : failedEstimate();
      if (!got.ok) return { oneTake: null, upTo: null, lines: [], reviewError: `${got.message} ${got.hint}` };
      // Only a price is kept: an answer without one is asked for again.
      if (got.data.oneTake !== null) cache.set(params, { at: Date.now(), value: got.data });
      if (cache.size > 256) cache.delete(cache.keys().next().value!);
      return got.data;
    }).catch(() => (cancelled() ? null : failedEstimate()));
    const created: Shared = { controller, waiters: 0, promise: Promise.race([request, timedOut]).finally(() => {
      clearTimeout(timer);
      if (inflight.get(params) === created) inflight.delete(params);
    }) };
    entry = created;
    inflight.set(params, created);
  }
  const shared = entry;
  shared.waiters += 1;
  const release = () => {
    shared.waiters -= 1;
    if (shared.waiters > 0) return;
    if (inflight.get(params) === shared) inflight.delete(params);
    shared.controller.abort();
  };
  if (signal.aborted) { release(); return Promise.resolve(null); }
  signal.addEventListener("abort", release, { once: true });
  return shared.promise.then(value => {
    signal.removeEventListener("abort", release);
    return signal.aborted ? null : value;
  });
}

/**
 * One review made when the person presses Let it rip: the settings and the words together, for what only the words decide
 * (cast named in them, the face route that follows). Never called while typing.
 */
export async function reviewEstimateNow(query: EstimateQuery): Promise<Estimate> {
  const controller = new AbortController();
  return (await loadEstimate(estimateParams(query), controller.signal)) ?? failedEstimate();
}

/** The review at Let it rip agrees with the price shown from the settings: same model, same price. */
export function sameQuote(shown: Estimate | null, reviewed: Estimate): boolean {
  if (!shown) return false;
  if (shown.reviewKey || reviewed.reviewKey) return shown.reviewKey === reviewed.reviewKey;
  return shown.oneTake === reviewed.oneTake && shown.upTo === reviewed.upTo && shown.review?.model === reviewed.review?.model;
}

export function useEstimate(query: EstimateQuery | null): Estimate | null {
  const [estimate, setEstimate] = useState<{ params: string; value: Estimate } | null>(null);
  // The request itself is the key, so every field the query names is sent (a voice's characters, a Planner draft's extra
  // takes) and a change to any of them asks again.
  const params = query?.kind ? estimateParams(query) : "";

  useEffect(() => {
    if (!params) {
      setEstimate(null);
      return;
    }
    const cached = cache.get(params);
    if (cached && Date.now() - cached.at < 10_000) {
      setEstimate({ params, value: cached.value });
      return;
    }
    const controller = new AbortController();
    let cancelled = false, tries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = () => void loadEstimate(params, controller.signal).then((got) => {
      if (cancelled || !got) return;
      setEstimate({ params, value: got });
      const wait = got.oneTake === null ? ASK_AGAIN_MS[tries] : undefined;
      if (wait === undefined) return;
      tries += 1;
      timer = setTimeout(ask, wait);
    });
    ask();
    return () => {
      cancelled = true;
      clearTimeout(timer);
      controller.abort();
    };
  }, [params]);

  return estimate?.params === params ? estimate.value : null;
}
