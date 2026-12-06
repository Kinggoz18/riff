import { describe, expect, it } from "vitest";
import type { Job } from "@riff/core";
import { UNREAD_REPLY, qaForJob } from "./view.js";
import type { QaStore } from "./store.js";

function job(over: Partial<Job> = {}): Job {
  return {
    id: "job_video",
    ownerId: "local",
    kind: "video",
    status: "succeeded",
    payload: { prompt: "walk", references: [{ source: { type: "reference", id: "ref_1" }, role: "identity", strength: 0.8 }] },
    progress: null,
    result: { generationId: "gen_1" },
    error: null,
    attempts: 1,
    maxAttempts: 3,
    timeoutMs: 1000,
    idempotencyKey: null,
    groupId: "g",
    runAfter: "2026-01-01T00:00:00.000Z",
    checkpoint: null,
    cancelRequested: false,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    startedAt: null,
    finishedAt: null,
    ...over,
  } as Job;
}

const emptyStore = {
  latestForGeneration: () => null,
} as unknown as QaStore;

describe("qaForJob", () => {
  it("is absent when the clip has no references", async () => {
    expect(
      await qaForJob({
        job: job({ payload: { prompt: "walk", references: [] } }),
        qaJobs: [],
        store: emptyStore,
        maxReshoots: 2,
      }),
    ).toBeNull();
  });

  it("shows two-digit scores when a pass is stored", async () => {
    const store = {
      latestForGeneration: () => ({
        identity: 86,
        style: 70,
        motion: 80,
        status: "pass",
        take: 1,
      }),
    } as unknown as QaStore;
    const view = await qaForJob({ job: job({}), qaJobs: [], store, maxReshoots: 2 });
    expect(view).toMatchObject({ status: "pass", identity: 86, style: 70, motion: 80 });
  });

  it("shows what the next take will fix, and why framing was not checked", async () => {
    const store = { latestForGeneration: () => ({ identity: 86, style: 80, motion: 80, status: "fail", take: 1 }) } as unknown as QaStore;
    const qaJob = job({
      id: "job_qa",
      kind: "qa",
      payload: { generationId: "gen_1", sourceJobId: "job_video", take: 1 },
      result: {
        identity: 86, style: 80, motion: 80, status: "fail", take: 1,
        measures: { durationSec: 2, motion: 0.4, findings: [{ kind: "cuts", found: 0, planned: 1 }], plannedCuts: 1 },
        fixes: ["Cut at 1.0 s, as planned, and nowhere else."],
        framingNote: "Framing was not checked: the face model is not installed (npm run setup).",
      },
    });
    const view = await qaForJob({ job: job({}), qaJobs: [qaJob], store, maxReshoots: 2 });
    const lines = (view?.measures as { lines: string[] }).lines;
    expect(lines).toContain("Next take: Cut at 1.0 s, as planned, and nowhere else.");
    expect(lines.some((l) => l.startsWith("Framing was not checked"))).toBe(true);
  });

  it("keeps an approved take as approved", async () => {
    const store = {
      latestForGeneration: () => ({
        identity: 69,
        style: 69,
        motion: 50,
        status: "approved",
        take: 1,
      }),
    } as unknown as QaStore;
    const view = await qaForJob({ job: job({}), qaJobs: [], store, maxReshoots: 2 });
    expect(view).toMatchObject({ status: "approved", identity: 69, style: 69 });
  });

  it("Recast needs-you without draft has no QA spinner", async () => {
    const view = await qaForJob({
      job: job({
        id: "job_recast",
        kind: "recast",
        payload: {
          prompt: "recast",
          references: [{ source: { type: "reference", id: "ref_1" }, role: "identity", strength: 1 }],
        },
        result: { needsYou: true, generationId: null, draftSha256: null, fixes: ["keep"] },
      }),
      qaJobs: [],
      store: emptyStore,
      maxReshoots: 2,
    });
    expect(view).toBeNull();
  });

  it("final without QA is not scoring", async () => {
    const view = await qaForJob({
      job: job({
        payload: {
          prompt: "walk",
          quality: "final",
          references: [{ source: { type: "reference", id: "ref_1" }, role: "identity", strength: 0.8 }],
        },
        result: { generationId: "gen_final" },
      }),
      qaJobs: [],
      store: emptyStore,
      maxReshoots: 2,
    });
    expect(view).toBeNull();
  });

  it("failed QA exposes error and score-only retry", async () => {
    const view = await qaForJob({
      job: job({}),
      qaJobs: [
        job({
          id: "job_qa",
          kind: "qa",
          status: "failed",
          payload: { generationId: "gen_1", assetId: "ast_1", shotId: null, take: 1, sourceJobId: "job_video" },
          result: null,
          error: { code: "internal", message: "The score could not be read.", hint: "Score this take again." },
        }),
      ],
      store: emptyStore,
      maxReshoots: 2,
    });
    expect(view).toMatchObject({ status: "unreadable", progress: null });
  });

  it("does not treat a missing QA job as scoring", async () => {
    const view = await qaForJob({ job: job({}), qaJobs: [], store: emptyStore, maxReshoots: 2 });
    expect(view).toBeNull();
  });
});

it("keeps explicit approval with missing scores after a failed QA request", async () => {
  const store = { latestForGeneration: () => null, takeApproved: (id: string, sha: string) => id === "job_video" && sha === "frozen" } as unknown as QaStore;
  const video = job({ result: { generationId: "gen_1", artifactSha256: "frozen" } });
  const failed = job({ id: "qa_failed", kind: "qa", status: "failed", payload: { sourceJobId: video.id, generationId: "gen_1" } });
  expect(await qaForJob({ job: video, qaJobs: [failed], store, maxReshoots: 2 })).toMatchObject({ status: "approved", identity: null, style: null });
  expect((await qaForJob({ job: { ...video, result: { generationId: "gen_1", artifactSha256: "changed" } }, qaJobs: [failed], store, maxReshoots: 2 }))?.status).toBe("unreadable");
});

it("a take with no score says why in plain words: stopped, failed and why, or an answer that could not be read", async () => {
  const store = { latestForGeneration: () => null } as unknown as QaStore;
  const video = job({ result: { generationId: "gen_1", artifactSha256: "frozen" } });
  const check = (over: Partial<Job>) => job({ id: "qa_1", kind: "qa", payload: { sourceJobId: video.id, generationId: "gen_1" }, ...over });
  // Stop was pressed while the two finished drafts were being checked.
  const stopped = await qaForJob({ job: video, qaJobs: [check({ status: "cancelled" })], store, maxReshoots: 2 });
  expect(stopped).toMatchObject({ status: "unreadable", identity: null, style: null, motion: null });
  expect(stopped!.reason).toBe("The check was stopped before it finished, so this take has no score. The clip itself is fine. Score this take again.");
  const failed = await qaForJob({ job: video, qaJobs: [check({ status: "failed", error: { code: "provider_unavailable", message: "The provider is busy.", hint: "Try again in a minute." } as never })], store, maxReshoots: 2 });
  expect(failed!.reason).toBe("The check did not finish: the checking model did not answer in time. The clip itself is fine. Score this take again.");
  // The provider's own error text and a hint written for a paid make are never shown for a check.
  const e001 = await qaForJob({ job: video, qaJobs: [check({ status: "failed", error: { code: "provider_rejected", message: "Prediction failed: Async prediction failed: ModelError: An error occurred while processing your request (E001)", hint: "Edit the inputs and start a new job." } as never })], store, maxReshoots: 2 });
  expect(e001!.reason).toBe("The check did not finish: the checking model returned an error on this take. The clip itself is fine. Score this take again.");
  expect(e001!.reason).not.toMatch(/ModelError|E001|Edit the inputs|Prediction failed/);
  expect((await qaForJob({ job: video, qaJobs: [check({ status: "failed" })], store, maxReshoots: 2 }))!.reason).toMatch(/did not finish, so this take has no score/);
  // The checking model answered with something that is not scores, twice.
  const unread = await qaForJob({ job: video, qaJobs: [], store: { latestForGeneration: () => ({ identity: 0, style: 0, motion: 0, status: "unreadable", take: 1 }) } as unknown as QaStore, maxReshoots: 2 });
  expect(unread).toMatchObject({ status: "unreadable", reason: UNREAD_REPLY, identity: null, style: null, motion: null });
  // A scored take says nothing of the kind.
  expect((await qaForJob({ job: video, qaJobs: [], store: { latestForGeneration: () => ({ identity: 86, style: 80, motion: 80, status: "pass", take: 1 }) } as unknown as QaStore, maxReshoots: 2 }))!.reason).toBeUndefined();
});
