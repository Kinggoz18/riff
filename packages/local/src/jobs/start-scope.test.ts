import { afterEach, describe, expect, it } from "vitest";
import { jobSource, jobStartOf } from "@riff/core";
import { MemoryJobQueue } from "@riff/core/testing";
import { clearHandlers, register } from "../worker/registry.js";
import { resetWorkerForTests, startWorker } from "../worker/loop.js";
import { runStartedFrom, stampStart } from "./start-scope.js";

afterEach(async () => {
  const handle = (globalThis as { [k: symbol]: { stop?: () => Promise<void> } })[Symbol.for("riff.worker")];
  if (handle?.stop) await handle.stop();
  clearHandlers();
  resetWorkerForTests();
});

const improve = { op: "fix", take: { sourceJobId: "job_1", shotId: "sht_1", projectId: "prj_1" } };

describe("where a job says it was started", () => {
  it("is the page that asked for it, so one kind of job is named by the screen it came from", async () => {
    const queue = new MemoryJobQueue();
    const names: string[] = [];
    for (const page of ["planner", "create", "editor"] as const) names.push(jobSource(await stampStart(queue, () => page).enqueue({ ownerId: "local", kind: "edit", payload: improve })));
    expect(names).toEqual(["Planner, Improve clip", "Create, Improve clip", "Editor, Improve clip"]);
  });

  it("a job Riff's own upkeep queues says nothing", async () => {
    const job = await stampStart(new MemoryJobQueue(), () => null).enqueue({ ownerId: "local", kind: "tag", payload: { assetId: "ast_1" } });
    expect(job.payload).toEqual({ assetId: "ast_1" });
  });

  it("an AI app's job says so, even through a queue that also reads the request's page", async () => {
    const page = stampStart(new MemoryJobQueue(), () => null);
    expect(jobStartOf((await stampStart(page, () => "ai-app").enqueue({ ownerId: "local", kind: "video", payload: {} })).payload)).toBe("ai-app");
  });

  it("a job another one leads to says it was started where that one was", async () => {
    const queue = stampStart(new MemoryJobQueue());
    const ends: Array<string | null> = [];
    register("image", async () => { ends.push(jobStartOf((await queue.enqueue({ ownerId: "local", kind: "tag", payload: { from: "the job" } })).payload)); return {}; });
    await runStartedFrom("planner", () => queue.enqueue({ ownerId: "local", kind: "image", payload: {} }));
    const worker = startWorker({ queue, handleSignals: false, kinds: ["image"] } as Parameters<typeof startWorker>[0]);
    try { await expect.poll(() => ends, { timeout: 5_000 }).toEqual(["planner"]); } finally { await worker.stop(); }
  });
});
