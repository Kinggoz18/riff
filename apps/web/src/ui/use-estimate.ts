"use client";

import { useEffect, useMemo, useState } from "react";
import type { ReferenceUse, Estimate } from "@riff/core";
import { getJson } from "@/settings/api";

export type EstimateQuery = {
  kind: string;
  projectId?: string;
  projectRevision?: number;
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
  pictureCheck?: boolean;
  /** HD only. */
  hdMode?: "rerender" | "upscale-draft";
  /** Generative edit: which one. */
  op?: string;
  /** A blocked shot: the layout clip's length and cuts. The quote follows the model the layout route picks. */
  layout?: { durationSec: number; cuts: number[] };
  /** Planner drafts: the lengths of the shots that get extra takes when Settings asks for more than one. */
  takeShotsSec?: number[];
};

export const ESTIMATE_TIMEOUT_MS = 15_000;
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
  if (query.pictureCheck) params.set("pictureCheck", "1");
  if (query.op) params.set("op", query.op);
  if (query.layout) params.set("layout", JSON.stringify(query.layout));
  if (query.takeShotsSec?.length) params.set("takeShotsSec", query.takeShotsSec.join(","));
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
    const request = getJson<Estimate>(`/api/usage/estimate?${params}`, { signal: controller.signal }).then((got) => {
      if (controller.signal.aborted) return cancelled() ? null : failedEstimate();
      if (!got.ok) return { oneTake: null, upTo: null, lines: [], reviewError: `${got.message} ${got.hint}` };
      cache.set(params, { at: Date.now(), value: got.data });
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

export function useEstimate(query: EstimateQuery | null): Estimate | null {
  const [estimate, setEstimate] = useState<{ params: string; value: Estimate } | null>(null);
  const mediaKey = JSON.stringify({ projectId: query?.projectId, projectRevision: query?.projectRevision, prompt: query?.prompt, castIds: query?.castIds, useProject: query?.useProject, photoreal: query?.photoreal, shotIds: query?.shotIds, shotRevision: query?.shotRevision, aspectRatio: query?.aspectRatio, resolution: query?.resolution, imageTask: query?.imageTask, jobId: query?.jobId, motionGuideAssetId: query?.motionGuideAssetId, rejectedFaceModels: query?.rejectedFaceModels, references: query?.references, startImageAssetId: query?.startImageAssetId, lastImageAssetId: query?.lastImageAssetId, sourceAssetId: query?.sourceAssetId, stylePresetId: query?.stylePresetId, modelOverride: query?.modelOverride, hdMode: query?.hdMode, pickBest: query?.pickBest, likeness: query?.likeness , reviseScene: query?.reviseScene, planReview: query?.planReview, pictureCheck: query?.pictureCheck, layout: query?.layout});
  const kind = query?.kind;
  const durationSec = query?.durationSec;
  const shots = query?.shots;
  const durationsKey = query?.durationsSec?.join(",");
  const count = query?.count;
  const packs = query?.packs;
  const motionGuide = query?.motionGuide;
  const upscale = query?.upscale;
  const missing = query?.missing;
  const hasReferences = query?.hasReferences;
  const hasGuide = query?.hasGuide;
  const hasAudio = query?.hasAudio;
  const describe = query?.describe;
  // Which generative edit: sound effects, a voice or a lip sync each have their own model and price.
  const op = query?.op;
  const params = useMemo(() => {
    if (!kind) return "";
    return estimateParams({ ...JSON.parse(mediaKey), kind, durationSec, durationsSec: durationsKey?.split(",").map(Number), shots, count, packs, motionGuide, upscale, missing, hasReferences, hasGuide, hasAudio, describe, op });
  }, [mediaKey, kind, durationSec, durationsKey, shots, count, packs, motionGuide, upscale, missing, hasReferences, hasGuide, hasAudio, describe, op]);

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
    let cancelled = false;
    void loadEstimate(params, controller.signal).then((got) => {
      if (!cancelled && got) setEstimate({ params, value: got });
    });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [params]);

  return estimate?.params === params ? estimate.value : null;
}
