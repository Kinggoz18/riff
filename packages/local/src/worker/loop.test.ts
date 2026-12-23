import { afterEach, describe, expect, it } from "vitest";
import { invalidInput, JOB_CHOICES_KEY, ManualClock, modelNetworkError, RiffError } from "@riff/core";
import { MemoryJobQueue } from "@riff/core/testing";
import { LEASE_MS, retryInMs } from "./constants.js";
import { clearHandlers, register } from "./registry.js";
import { isOutage, resetWorkerForTests, startWorker } from "./loop.js";
import { storageFailed } from "../storage/errors.js";
import { scopedChoices } from "../settings/choice-scope.js";

afterEach(async () => {
  const g = globalThis as { [k: symbol]: { stop?: () => Promise<void> } };
  const handle = g[Symbol.for("riff.worker")];
  if (handle?.stop) await handle.stop();
  clearHandlers();
  resetWorkerForTests();
});

describe("retryInMs", () => {
  it("backs off from two seconds and caps at a minute", () => {
    expect(retryInMs(0, null)).toBe(2_000);
    expect(retryInMs(1, null)).toBe(4_000);
    expect(retryInMs(0, 10)).toBe(10_000);
    expect(retryInMs(10, null)).toBe(60_000);
  });
});

describe("worker loop", () => {
  it("runs periodic work on its own clock, never twice at once, and keeps going after a failure", async () => {
    const queue = new MemoryJobQueue();
    let runs = 0;
    let open = 0;
    let most = 0;
    const events: Array<Record<string, unknown>> = [];
    const w = startWorker({
      queue,
      handleSignals: false,
      log: (fields) => { events.push(fields); },
      periodic: [{
        name: "settle-costs",
        everyMs: 1,
        run: async () => {
          runs += 1;
          open += 1;
          most = Math.max(most, open);
          await new Promise((r) => setTimeout(r, 30));
          open -= 1;
          if (runs === 1) throw new Error("bill not readable");
        },
      }],
    });
    try {
      await expect.poll(() => runs, { timeout: 5_000 }).toBeGreaterThanOrEqual(3);
      expect(most).toBe(1);
      expect(events.some((e) => e.event === "periodic_failed" && e.code === "settle-costs:internal")).toBe(true);
    } finally {
      await w.stop();
    }
  });

  it("tells which provider answered a job and which did not, once for each job however long it waits", async () => {
    const queue = new MemoryJobQueue();
    const heard: string[] = [];
    let asked = 0;
    register("video", async (job) => {
      const kind = (job.payload as { n: string }).n;
      if (kind === "waits" && ++asked < 4) throw modelNetworkError({ cause: { code: "ENOTFOUND" } });
      if (kind === "refused") throw invalidInput("That picture is too large.", "");
      return { ok: true };
    });
    const stamped = (n: string, provider?: "fal" | "replicate") => queue.enqueue({ ownerId: "u1", kind: "video", payload: { n, ...(provider ? { [JOB_CHOICES_KEY]: { tier: "medium", qa: "fast", provider } } : {}) } });
    const jobs = [await stamped("waits", "fal"), await stamped("fine", "replicate"), await stamped("refused", "replicate"), await stamped("fine")];
    const w = startWorker({ queue, handleSignals: false, log: () => undefined, outageWaitMs: 5, onProvider: (provider, answered) => { heard.push(`${provider} ${answered ? "answered" : "silent"}`); } });
    try {
      await expect.poll(async () => (await Promise.all(jobs.map((job) => queue.get(job.id)))).map((job) => job?.status), { timeout: 5_000 }).toEqual(["succeeded", "succeeded", "failed", "succeeded"]);
      // A refusal is an answer of a kind, but says nothing of whether the next job will get one. A job with no provider says nothing.
      expect(heard.sort()).toEqual(["fal answered", "fal silent", "replicate answered"]);
    } finally {
      await w.stop();
    }
  });

  it("heartbeats twice and completes", async () => {
    const queue = new MemoryJobQueue();
    let beats = 0;
    register("video", async (_job, ctx) => {
      await ctx.heartbeat({ progress: { fraction: 0.2, label: "Rendering", etaSec: 10 } });
      await ctx.heartbeat({ progress: { fraction: 0.8, label: "Rendering", etaSec: 2 } });
      beats = 2;
      return { ok: true };
    });
    const job = await queue.enqueue({ ownerId: "u1", kind: "video", payload: { n: 1 } });
    const w = startWorker({ queue, handleSignals: false, log: () => undefined });
    try {
      await expect.poll(() => queue.get(job.id).then((j) => j?.status)).toBe("succeeded");
      expect(beats).toBe(2);
      expect((await queue.get(job.id))?.result).toEqual({ ok: true });
    } finally {
      await w.stop();
    }
  });

  it("runs a job with the Models level and Quality saved on it, and a job without them as the settings are", async () => {
    const queue = new MemoryJobQueue();
    const seen: Array<{ n: unknown; choices: unknown }> = [];
    register("video", async (job) => {
      seen.push({ n: (job.payload as { n: number }).n, choices: scopedChoices() });
      return { ok: true };
    });
    const chosen = await queue.enqueue({ ownerId: "u1", kind: "video", payload: { n: 1, personChoices: { tier: "high", qa: "careful" } } });
    const plain = await queue.enqueue({ ownerId: "u1", kind: "video", payload: { n: 2 } });
    const w = startWorker({ queue, handleSignals: false, log: () => undefined });
    try {
      await expect.poll(() => Promise.all([chosen, plain].map((j) => queue.get(j.id).then((x) => x?.status)))).toEqual(["succeeded", "succeeded"]);
      expect(seen.sort((a, b) => Number(a.n) - Number(b.n))).toEqual([{ n: 1, choices: { tier: "high", qa: "careful" } }, { n: 2, choices: null }]);
    } finally {
      await w.stop();
    }
  });

  it("abort after claim requeues with the checkpoint", async () => {
    const clock = new ManualClock();
    const queue = new MemoryJobQueue(clock);
    register("video", async (_job, ctx, signal) => {
      await ctx.heartbeat({ checkpoint: { providerJobId: "p" } });
      await new Promise<void>((_, reject) => {
        signal.addEventListener("abort", () => reject(new Error("aborted")));
      });
    });
    const job = await queue.enqueue({ ownerId: "u1", kind: "video", payload: { n: 1 }, maxAttempts: 3 });
    const w = startWorker({ queue, handleSignals: false, log: () => undefined });
    try {
      await expect.poll(() => queue.get(job.id).then((j) => j?.checkpoint)).toEqual({ providerJobId: "p" });
      await w.stop();
      expect((await queue.get(job.id))?.status).toBe("running");
      clock.advance(LEASE_MS + 1);
      expect(await queue.recover()).toBe(1);
      const again = await queue.get(job.id);
      expect(again?.status).toBe("queued");
      expect(again?.checkpoint).toEqual({ providerJobId: "p" });
    } finally {
      await w.stop();
    }
  });

  it("a dropped connection is waited out from the checkpoint, and is not one of the job's tries", async () => {
    const queue = new MemoryJobQueue();
    const dropped = [modelNetworkError({ cause: { code: "ENOTFOUND" } }), storageFailed(Object.assign(new Error("socket hang up"), { code: "ECONNRESET" }))];
    const seen: unknown[] = [], labels: string[] = [];
    register("video", async (job, ctx) => {
      seen.push(job.checkpoint);
      labels.push((await queue.get(job.id))?.progress?.label ?? "");
      await ctx.heartbeat({ checkpoint: { predictionId: "paid" }, progress: { fraction: 0.5, label: "Rendering", etaSec: null } });
      const fault = dropped.shift();
      if (fault) throw fault;
      return { ok: true };
    });
    const job = await queue.enqueue({ ownerId: "u1", kind: "video", payload: { n: 1 }, maxAttempts: 1 });
    const w = startWorker({ queue, handleSignals: false, log: () => undefined, outageWaitMs: 5 });
    try {
      await expect.poll(() => queue.get(job.id).then((j) => j?.status)).toBe("succeeded");
      expect(seen).toEqual([null, { predictionId: "paid" }, { predictionId: "paid" }]);
      expect(labels.slice(1)).toEqual(["Waiting for the connection", "Waiting for the connection"]);
      expect((await queue.get(job.id))?.attempts).toBe(1);
    } finally {
      await w.stop();
    }
  });

  it("a host that refuses, a full disk or a model's own fault is reported at once", async () => {
    expect(isOutage(modelNetworkError({ cause: { code: "ENOTFOUND" } }))).toBe(true);
    expect(isOutage(modelNetworkError({ cause: { code: "ECONNREFUSED" } }))).toBe(false);
    expect(isOutage(storageFailed({ name: "AccessDenied" }))).toBe(false);
    expect(isOutage(new RiffError("storage_unavailable", "The disk is full.", ""))).toBe(false);
    expect(isOutage(new RiffError("provider_unavailable", "The model did not answer.", "", { retryable: true, httpStatus: 500 }))).toBe(false);
    expect(isOutage(new Error("anything"))).toBe(false);
  });

  it("calls onJobTerminal only when the job is finished", async () => {
    const queue = new MemoryJobQueue();
    const seen: string[] = [];
    register("video", async () => {
      throw invalidInput("The prompt is empty.", "Write a prompt, then try again.");
    });
    const job = await queue.enqueue({ ownerId: "u1", kind: "video", payload: { n: 1 }, maxAttempts: 1 });
    const w = startWorker({
      queue,
      handleSignals: false,
      log: () => undefined,
      onJobTerminal: (row) => {
        seen.push(`${row.id}:${row.status}`);
      },
    });
    try {
      await expect.poll(() => queue.get(job.id).then((j) => j?.status)).toBe("failed");
      expect(seen).toEqual([`${job.id}:failed`]);
    } finally {
      await w.stop();
    }
  });

  it("a second start returns without logging again", async () => {
    const queue = new MemoryJobQueue();
    const events: unknown[] = [];
    const log = (f: Record<string, unknown>) => {
      events.push(f);
    };
    const a = startWorker({ queue, log, handleSignals: false });
    const b = startWorker({ queue, log, handleSignals: false });
    expect(a).toBe(b);
    expect(events).toEqual([{ event: "worker_started", jobId: null, kind: "worker", code: "started" }]);
    await a.stop();
  });

  it("runs a qa job while both model slots are busy", async () => {
    const queue = new MemoryJobQueue();
    const release: Array<() => void> = [];
    register("video", () => new Promise<void>((resolve) => release.push(resolve)));
    register("qa", async () => ({ ok: true }));
    const a = await queue.enqueue({ ownerId: "u1", kind: "video", payload: { n: 1 } });
    const b = await queue.enqueue({ ownerId: "u1", kind: "video", payload: { n: 2 } });
    const qa = await queue.enqueue({ ownerId: "u1", kind: "qa", payload: { n: 3 } });
    const w = startWorker({ queue, handleSignals: false, log: () => undefined });
    try {
      await expect.poll(() => queue.get(qa.id).then((j) => j?.status)).toBe("succeeded");
      expect((await queue.get(a.id))?.status).toBe("running");
      expect((await queue.get(b.id))?.status).toBe("running");
    } finally {
      for (const r of release) r();
      await w.stop();
    }
  });
});

describe("Stop", () => {
  it("lets a running job finish and cancels only queued ones", async () => {
    const queue = new MemoryJobQueue();
    register("video", async () => { await new Promise((resolve) => setTimeout(resolve, 300)); return { ok: true }; });
    const job = await queue.enqueue({ ownerId: "u1", kind: "video", payload: { n: 1 } });
    const w = startWorker({ queue, handleSignals: false, log: () => undefined, cancelPollMs: 20, cancelGraceMs: 60 });
    try {
      await expect.poll(() => queue.get(job.id).then((j) => j?.status)).toBe("running");
      await queue.cancel(job.id);
      await expect.poll(() => queue.get(job.id).then((j) => j?.status), { timeout: 3_000 }).toBe("succeeded");
    } finally {
      await w.stop();
    }
  });
});

describe("recovery clean-up", () => {
  it("keeps the worker running when the clean-up cannot reach storage", async () => {
    const clock = new ManualClock();
    const queue = new MemoryJobQueue(clock);
    let tried = 0;
    register("video", async () => ({ ok: true }));
    const job = await queue.enqueue({ ownerId: "u1", kind: "video", payload: { n: 1 } });
    const claimed = (await queue.claim({ kinds: ["video"] }))!;
    clock.advance(LEASE_MS + 1_000);
    void claimed;
    const w = startWorker({ queue, handleSignals: false, log: () => undefined, onRecover: async () => { tried++; throw invalidInput("Storage could not be reached.", "Check the connection."); } });
    try {
      await expect.poll(() => queue.get(job.id).then((j) => j?.status)).toBe("succeeded");
      expect(tried).toBeGreaterThan(0);
    } finally {
      await w.stop();
    }
  });
});
