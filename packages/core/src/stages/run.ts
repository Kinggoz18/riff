import type { Json } from "../json.js";
import type { Id } from "../types.js";
import type { ArtifactRef } from "../artifacts/store.js";

export type StageState = "pending" | "running" | "checking" | "retrying" | "needs_you" | "done" | "failed";

export type StageCheck = { ok: boolean; score?: number; reason?: string };

export type StageDef<C> = {
  name: string;
  run: (ctx: C) => Promise<ArtifactRef[]>;
  check?: (ctx: C, out: ArtifactRef[]) => Promise<StageCheck>;
  maxRetries: number;
  gate?: "hd";
};

export type StageSnapshot = {
  name: string;
  state: StageState;
  attempt: number;
  artifacts: string[];
  reason: string | null;
};

export type PipelineCheckpoint = {
  stages: StageSnapshot[];
};

export type StageRunnerCtx<C> = {
  inner: C;
  jobId: Id;
  checkpoint: () => Promise<PipelineCheckpoint | null>;
  saveCheckpoint: (cp: PipelineCheckpoint) => Promise<void>;
  log: (entry: { actor: "agent"; action: string; stage: string; detail?: Json }) => Promise<void>;
  gateValid?: (gate: "hd", sha256: string) => Promise<boolean>;
  reserveRetry?: () => Promise<void>;
  signal?: AbortSignal;
};

function emptySnapshots(defs: Array<{ name: string }>): StageSnapshot[] {
  return defs.map((d) => ({ name: d.name, state: "pending" as const, attempt: 0, artifacts: [], reason: null }));
}

export async function runPipeline<C>(defs: StageDef<C>[], ctx: StageRunnerCtx<C>): Promise<StageSnapshot[]> {
  const saved = await ctx.checkpoint();
  const snaps = saved?.stages?.length === defs.length ? saved.stages : emptySnapshots(defs);
  for (let i = 0; i < defs.length; i++) {
    const def = defs[i]!;
    const snap = snaps[i]!;
    if (snap.state === "done") continue;
    if (ctx.signal?.aborted) {
      snap.state = "failed";
      snap.reason = "cancelled";
      await ctx.saveCheckpoint({ stages: snaps });
      throw cancelled();
    }
    if (def.gate === "hd") {
      const sha = snap.artifacts[0] ?? snaps[i - 1]?.artifacts[0];
      if (!sha || !(await ctx.gateValid?.("hd", sha))) {
        snap.state = "needs_you";
        snap.reason = "Make it HD is bound to the draft.";
        await ctx.saveCheckpoint({ stages: snaps });
        await ctx.log({ actor: "agent", action: "gate", stage: def.name, detail: { reason: snap.reason } });
        return snaps;
      }
    }
    if (snap.attempt > 0 && ctx.reserveRetry) {
      try {
        await ctx.reserveRetry();
      } catch (e) {
        snap.state = "needs_you";
        snap.reason = e instanceof Error ? e.message : "This job hit the retry cap.";
        await ctx.saveCheckpoint({ stages: snaps });
        await ctx.log({ actor: "agent", action: "needs_you", stage: def.name, detail: { reason: snap.reason } });
        return snaps;
      }
    }
    snap.state = snap.attempt > 0 ? "retrying" : "running";
    snap.attempt += 1;
    await ctx.saveCheckpoint({ stages: snaps });
    await ctx.log({ actor: "agent", action: snap.state, stage: def.name, detail: { attempt: snap.attempt } });
    try {
      const out = await def.run(ctx.inner);
      snap.artifacts = out.map((a) => a.sha256);
      if (def.check) {
        snap.state = "checking";
        await ctx.saveCheckpoint({ stages: snaps });
        const result = await def.check(ctx.inner, out);
        if (!result.ok) {
          if (snap.attempt <= def.maxRetries) {
            snap.state = "retrying";
            snap.reason = result.reason ?? "Check failed.";
            await ctx.saveCheckpoint({ stages: snaps });
            i -= 1;
            continue;
          }
          snap.state = "needs_you";
          snap.reason = result.reason ?? "Check failed.";
          await ctx.saveCheckpoint({ stages: snaps });
          await ctx.log({ actor: "agent", action: "needs_you", stage: def.name, detail: { reason: snap.reason } });
          return snaps;
        }
      }
      snap.state = "done";
      snap.reason = null;
      await ctx.saveCheckpoint({ stages: snaps });
      await ctx.log({ actor: "agent", action: "done", stage: def.name });
    } catch (e) {
      if (ctx.signal?.aborted) {
        snap.state = "failed";
        snap.reason = "cancelled";
        await ctx.saveCheckpoint({ stages: snaps });
        throw cancelled();
      }
      snap.state = "failed";
      snap.reason = e instanceof Error ? e.message : "Stage failed.";
      await ctx.saveCheckpoint({ stages: snaps });
      await ctx.log({ actor: "agent", action: "failed", stage: def.name });
      throw e;
    }
  }
  return snaps;
}

function cancelled(): Error {
  const e = new Error("cancelled");
  e.name = "AbortError";
  return e;
}

export function upstreamChanged(snaps: StageSnapshot[], fromIndex: number): StageSnapshot[] {
  return snaps.map((s, i) => (i >= fromIndex ? { ...s, state: "pending" as const, attempt: 0, artifacts: [], reason: null } : s));
}
