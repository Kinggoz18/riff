import { describe, expect, it } from "vitest";
import { runPipeline, upstreamChanged, type PipelineCheckpoint, type StageDef, type StageRunnerCtx, type StageSnapshot } from "./run.js";

function ctx(init?: PipelineCheckpoint) {
  let stored: PipelineCheckpoint | null = init ?? null;
  const logs: string[] = [];
  const runner: StageRunnerCtx<Record<string, never>> = {
    inner: {},
    jobId: "job_1",
    checkpoint: async () => stored,
    saveCheckpoint: async (cp: PipelineCheckpoint) => {
      stored = cp;
    },
    log: async (entry) => {
      logs.push(`${entry.stage}:${entry.action}`);
    },
    gateValid: async () => true,
  };
  return {
    logs,
    runner,
    get snaps(): StageSnapshot[] {
      return stored?.stages ?? [];
    },
  };
}

describe("stage runner", () => {
  it("check failure retries then stops at limit", async () => {
    let n = 0;
    const defs: StageDef<unknown>[] = [
      {
        name: "mask",
        maxRetries: 2,
        run: async () => {
          n += 1;
          return [{ sha256: `h${n}` }];
        },
        check: async () => ({ ok: false, reason: "spill" }),
      },
    ];
    const c = ctx();
    const snaps = await runPipeline(defs, c.runner);
    expect(snaps[0]?.state).toBe("needs_you");
    expect(snaps[0]?.attempt).toBe(3);
    expect(n).toBe(3);
    expect(c.logs.some((l) => l === "mask:needs_you")).toBe(true);
  });

  it("retry cap stops and asks", async () => {
    let retries = 0;
    const defs: StageDef<unknown>[] = [
      {
        name: "mask",
        maxRetries: 5,
        run: async () => [{ sha256: "h" }],
        check: async () => ({ ok: false, reason: "spill" }),
      },
    ];
    const c = ctx();
    c.runner.reserveRetry = async () => {
      retries += 1;
      if (retries > 1) throw new Error("This job hit the retry cap.");
    };
    const snaps = await runPipeline(defs, c.runner);
    expect(snaps[0]?.state).toBe("needs_you");
    expect(snaps[0]?.reason).toBe("This job hit the retry cap.");
    expect(retries).toBe(2);
  });

  it("gate invalidated when upstream hash changes", () => {
    const snaps: StageSnapshot[] = [
      { name: "draft", state: "done", attempt: 1, artifacts: ["aaa"], reason: null },
      { name: "hd", state: "done", attempt: 1, artifacts: ["bbb"], reason: null },
    ];
    const next = upstreamChanged(snaps, 1);
    expect(next[0]?.state).toBe("done");
    expect(next[1]?.state).toBe("pending");
    expect(next[1]?.artifacts).toEqual([]);
  });

  it("restart resumes at the last done stage", async () => {
    const seen: string[] = [];
    const defs: StageDef<unknown>[] = [
      { name: "a", maxRetries: 0, run: async () => (seen.push("a"), [{ sha256: "a" }]) },
      { name: "b", maxRetries: 0, run: async () => (seen.push("b"), [{ sha256: "b" }]) },
    ];
    const c = ctx({
      stages: [
        { name: "a", state: "done", attempt: 1, artifacts: ["a"], reason: null },
        { name: "b", state: "pending", attempt: 0, artifacts: [], reason: null },
      ],
    });
    await runPipeline(defs, c.runner);
    expect(seen).toEqual(["b"]);
    expect(c.snaps.map((s) => s.state)).toEqual(["done", "done"]);
  });

  it("hd gate stops without approval", async () => {
    const defs: StageDef<unknown>[] = [
      { name: "draft", maxRetries: 0, run: async () => [{ sha256: "aaa" }] },
      { name: "hd", maxRetries: 0, gate: "hd", run: async () => [{ sha256: "bbb" }] },
    ];
    const c = ctx();
    const snaps = await runPipeline(defs, { ...c.runner, gateValid: async () => false });
    expect(snaps[0]?.state).toBe("done");
    expect(snaps[1]?.state).toBe("needs_you");
  });

  it("cancel stops the current stage", async () => {
    const ac = new AbortController();
    const defs: StageDef<unknown>[] = [
      {
        name: "a",
        maxRetries: 0,
        run: async () => {
          ac.abort();
          throw new Error("late");
        },
      },
    ];
    const c = ctx();
    await expect(runPipeline(defs, { ...c.runner, signal: ac.signal })).rejects.toMatchObject({ name: "AbortError" });
    expect(c.snaps[0]?.state).toBe("failed");
  });
});
