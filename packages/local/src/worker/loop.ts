import {
  jobChoicesOf,
  jobStartOf,
  isRiffError,
  toRiffError,
  type ClaimedJob,
  type HeartbeatUpdate,
  type Job,
  type JobKind,
  type JobQueue,
  type ActiveProvider,
} from "@riff/core";
import {
  CANCEL_GRACE_MS,
  CANCEL_POLL_MS,
  FFMPEG_CONCURRENCY,
  HEARTBEAT_MS,
  HOUR_MS,
  JOB_CONCURRENCY,
  VISION_CONCURRENCY,
  LEASE_MS,
  OUTAGE_MARGIN_MS,
  OUTAGE_WAIT_MAX_MS,
  OUTAGE_WAIT_MS,
  RECOVER_MS,
  SHUTDOWN_MS,
  WORKER_SYMBOL,
  retryInMs,
} from "./constants.js";
import { logEvent } from "./log.js";
import { runAsOwner } from "../own-repository.js";
import { runWithChoices } from "../settings/choice-scope.js";
import { runStartedFrom } from "../jobs/start-scope.js";
import { runFilingFor } from "../jobs/place-scope.js";
import { storageCause } from "../storage/errors.js";
import { exclusiveKinds, handlerFor, modelKinds, visionKinds, type JobHandler, type WorkerCtx } from "./registry.js";
import { ffmpegReason } from "../ffmpeg/fail.js";

export type WorkerHandle = { stop: () => Promise<void> };

export type StartWorkerOpts = {
  queue: JobQueue;
  log?: typeof logEvent;
  handleSignals?: boolean;
  onHour?: () => void;
  onShutdown?: () => void;
  onJobTerminal?: (job: Job) => void | Promise<void>;
  onRecover?: () => void | Promise<void>;
  /** How the provider a job runs on answered it, where the service chooses between two (`watchProviders`). */
  onProvider?: (provider: ActiveProvider, answered: boolean) => void;
  /**
   * Work that runs on its own clock between claims, such as settling costs from providers' bills. Each runs again `everyMs`
   * after its last run started, never twice at once, and a failed run is logged and tried at the next turn.
   */
  periodic?: ReadonlyArray<{ name: string; everyMs: number; run: () => Promise<unknown> }>;
  /**
   * How the loop waits when a turn claimed nothing it could start. Default: 50 ms. A queue that can announce new work
   * (a database notification) passes a wait that ends on that announcement or after its own longest wait; the loop also
   * ends the wait itself as soon as one of its jobs finishes, so a freed slot is filled at once.
   */
  idle?: () => Promise<void>;
  /** Test hooks: how often Stop is checked, and the grace before a job that does not stop is finished as cancelled. */
  cancelPollMs?: number;
  cancelGraceMs?: number;
  /** Test hook: the first wait while nothing can be reached. */
  outageWaitMs?: number;
};

type GlobalWorker = typeof globalThis & { [WORKER_SYMBOL]?: WorkerHandle };

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/** Names that will not resolve, a network that is down, a connection that dropped or never opened. A host that answers and refuses is not one. */
const OUTAGE = /^(?:ENOTFOUND|EAI_AGAIN|ENETUNREACH|ENETDOWN|EHOSTUNREACH|ECONNRESET|ECONNABORTED|ETIMEDOUT|EPIPE|UND_ERR_\w+|NETWORK_ERROR|TimeoutError|NetworkingError)$/;

/** Whether a job stopped only because the provider or the storage could not be reached. */
export function isOutage(e: unknown): boolean {
  if (!isRiffError(e)) return false;
  if (e.networkCode) return e.retryable && OUTAGE.test(e.networkCode);
  if (e.code !== "storage_unavailable" || !e.cause) return false;
  const { kind, code } = storageCause(e.cause);
  return kind === "network" && OUTAGE.test(code);
}

type Slot = "model" | "vision" | "exclusive";

/** One in-process loop. A second start on the same global returns the existing handle. */
export function startWorker(opts: StartWorkerOpts): WorkerHandle {
  const g = globalThis as GlobalWorker;
  if (g[WORKER_SYMBOL]) return g[WORKER_SYMBOL];

  const log = opts.log ?? logEvent;
  log({ event: "worker_started", jobId: null, kind: "worker", code: "started" });

  let alive = true;
  let modelSlots = 0;
  let visionSlots = 0;
  let exclusiveSlots = 0;
  const inflight = new Map<string, AbortController>();
  const running = new Set<Promise<void>>();
  let lastRecover = 0;
  let lastHour = Date.now();
  const periodicStarted = new Map<string, number>();
  const periodicBusy = new Set<string>();

  function runPeriodic(now: number): void {
    for (const task of opts.periodic ?? []) {
      if (periodicBusy.has(task.name) || now - (periodicStarted.get(task.name) ?? 0) < task.everyMs) continue;
      periodicStarted.set(task.name, now);
      periodicBusy.add(task.name);
      const p: Promise<void> = task.run()
        .then(() => undefined, (e: unknown) => log({ event: "periodic_failed", jobId: null, kind: "worker", code: `${task.name}:${toRiffError(e).code}` }))
        .finally(() => periodicBusy.delete(task.name));
      running.add(p);
      void p.finally(() => running.delete(p));
    }
  }

  const silent = new Set<string>();
  /**
   * Tells whoever listens whether the provider a job was stamped with answered it. A job that waits out an outage asks again
   * and again: its silence is told once, or one job would count as several.
   */
  function heard(job: ClaimedJob, answered: boolean): void {
    const provider = jobChoicesOf(job.payload)?.provider;
    if (!provider || !opts.onProvider) return;
    if (answered) silent.delete(job.id); else if (silent.has(job.id)) return; else silent.add(job.id);
    opts.onProvider(provider, answered);
  }

  /**
   * A job's handler, run again from its checkpoint for as long as nothing can be reached. An outage is not one of the job's
   * tries: a plan has two, seconds apart, so a connection that dropped for half a minute failed plans whose answers were
   * already paid for. It gives up with the job's own time, and Stop ends the wait at once.
   */
  async function throughOutages(job: ClaimedJob, ctx: WorkerCtx, signal: AbortSignal, handler: JobHandler): Promise<unknown> {
    const started = Date.now();
    let current = job;
    for (let wait = opts.outageWaitMs ?? OUTAGE_WAIT_MS; ; wait = Math.min(OUTAGE_WAIT_MAX_MS, wait * 2)) {
      try {
        const result = await runAsOwner(job.ownerId, () => runStartedFrom(jobStartOf(job.payload), () => runWithChoices(jobChoicesOf(job.payload), () => runFilingFor(job, () => handler(current, ctx, signal)))));
        heard(job, true);
        return result;
      } catch (e) {
        if (signal.aborted || !isOutage(e) || Date.now() - started + wait > job.timeoutMs - OUTAGE_MARGIN_MS) throw e;
        heard(job, false);
        log({ event: "job_waiting", jobId: job.id, kind: job.kind, code: "outage" });
        const before = await opts.queue.get(job.id);
        await ctx.heartbeat({ progress: { fraction: before?.progress?.fraction ?? 0, label: "Waiting for the connection", etaSec: null } });
        await new Promise<void>((done) => {
          const stop = () => { clearTimeout(timer); done(); };
          const timer = setTimeout(() => { signal.removeEventListener("abort", stop); done(); }, wait);
          signal.addEventListener("abort", stop, { once: true });
        });
        if (signal.aborted) throw e;
        const now = await opts.queue.get(job.id);
        current = { ...job, checkpoint: now?.checkpoint ?? job.checkpoint };
      }
    }
  }

  async function runJob(job: ClaimedJob, slot: Slot): Promise<void> {
    const ac = new AbortController();
    inflight.set(job.id, ac);
    const ctx: WorkerCtx = {
      queue: opts.queue,
      heartbeat: (update?: HeartbeatUpdate) => opts.queue.heartbeat(job.id, job.claimToken, update),
    };
    const hb = setInterval(() => {
      void ctx.heartbeat().then(
        (r) => {
          if (r.cancelRequested) ac.abort();
        },
        () => ac.abort(),
      );
    }, HEARTBEAT_MS);
    hb.unref?.();
    // Stop is noticed within seconds, not at the next heartbeat. A handler that does not wind down in time is finished as cancelled,
    // so Stop never leaves a job running forever; whatever it still produces is dropped.
    let grace: ReturnType<typeof setTimeout> | undefined;
    const watch = setInterval(() => {
      if (ac.signal.aborted) return;
      void opts.queue.get(job.id).then((now) => {
        if (!now?.cancelRequested || now.status !== "running" || ac.signal.aborted) return;
        ac.abort();
        grace = setTimeout(() => { void opts.queue.ackCancel(job.id, job.claimToken).catch(() => undefined); }, opts.cancelGraceMs ?? CANCEL_GRACE_MS);
        grace.unref?.();
      }).catch(() => undefined);
    }, opts.cancelPollMs ?? CANCEL_POLL_MS);
    watch.unref?.();
    const kill = setTimeout(() => ac.abort(), job.timeoutMs);
    kill.unref?.();
    try {
      const handler = handlerFor(job.kind);
      if (!handler) {
        await opts.queue.fail(
          job.id,
          job.claimToken,
          { code: "unsupported", message: "The job failed.", hint: "Try again." },
          { retry: false },
        );
        return;
      }
      // A job runs with the Models level and Quality it was priced with, saved on it when it was queued (`person-choices.ts`).
      const result = await throughOutages(job, ctx, ac.signal, handler);
      await opts.queue.complete(job.id, job.claimToken, result ?? null);
    } catch (e) {
      const current = await opts.queue.get(job.id);
      if (current?.status !== "running") return;
      if (ac.signal.aborted && current.cancelRequested) {
        await opts.queue.ackCancel(job.id, job.claimToken).catch(() => undefined);
        return;
      }
      if (ac.signal.aborted) return;
      const err = toRiffError(e);
      if (err.code === "provider_unavailable") heard(job, false);
      if (err.code === "cancelled") {
        await opts.queue.ackCancel(job.id, job.claimToken).catch(() => undefined);
        return;
      }
      // Why a video step stopped is ffmpeg's to say: the person is told in plain words, and only the log can say more.
      const reason = ffmpegReason(err);
      if (reason) log({ event: "job_failed", jobId: job.id, kind: job.kind, code: err.code, reason });
      await opts.queue
        .fail(job.id, job.claimToken, err.toJobError(), {
          retry: err.retryable,
          retryInMs: retryInMs(job.attempts, err.retryAfterSec),
        })
        .catch(() => undefined);
    } finally {
      clearInterval(hb);
      clearInterval(watch);
      if (grace) clearTimeout(grace);
      clearTimeout(kill);
      inflight.delete(job.id);
      silent.delete(job.id);
      if (slot === "model") modelSlots--;
      else if (slot === "vision") visionSlots--;
      else exclusiveSlots--;
      const done = await opts.queue.get(job.id).catch(() => null);
      if (done && done.status !== "queued" && done.status !== "running") {
        try {
          await opts.onJobTerminal?.(done);
        } catch {
          // Cleanup must not fail the worker.
        }
      }
    }
  }

  async function fill(kinds: JobKind[], slot: Slot): Promise<boolean> {
    const job = await opts.queue.claim({ kinds, leaseMs: LEASE_MS });
    if (!job) return false;
    if (slot === "model") modelSlots++;
    else if (slot === "vision") visionSlots++;
    else exclusiveSlots++;
    const p = runJob(job, slot);
    running.add(p);
    void p.finally(() => {
      running.delete(p);
      wakeLoop?.();
    });
    return true;
  }

  /** Clean-up after a recovery touches storage. With no connection it fails; the worker keeps running and the next recovery tries again. */
  async function recovered(): Promise<void> {
    try { await opts.onRecover?.(); } catch (e) { log({ event: "recover_cleanup_failed", jobId: null, kind: "worker", code: toRiffError(e).code }); }
  }

  async function tick(): Promise<void> {
    const now = Date.now();
    if (now - lastRecover >= RECOVER_MS) {
      const n = await opts.queue.recover();
      lastRecover = now;
      if (n > 0) await recovered();
    }
    if (now - lastHour >= HOUR_MS) {
      opts.onHour?.();
      lastHour = now;
    }
    runPeriodic(now);
    let claimed = true;
    while (claimed && alive) {
      claimed = false;
      if (modelSlots < JOB_CONCURRENCY) claimed = (await fill(modelKinds(), "model")) || claimed;
      if (visionSlots < VISION_CONCURRENCY) claimed = (await fill(visionKinds(), "vision")) || claimed;
      if (exclusiveSlots < FFMPEG_CONCURRENCY) claimed = (await fill(exclusiveKinds(), "exclusive")) || claimed;
    }
  }

  let wakeLoop: (() => void) | null = null;
  function idle(): Promise<void> {
    if (!opts.idle) return sleep(50);
    return new Promise<void>((resolve) => {
      wakeLoop = () => resolve();
      void opts.idle!().then(() => resolve(), () => resolve());
    }).finally(() => {
      wakeLoop = null;
    });
  }

  async function loop(): Promise<void> {
    const n = await opts.queue.recover();
    lastRecover = Date.now();
    if (n > 0) await recovered();
    while (alive) {
      await tick();
      if (alive) await idle();
    }
  }

  const loopDone = loop();

  const stop = async (): Promise<void> => {
    alive = false;
    for (const ac of inflight.values()) ac.abort();
    await Promise.race([Promise.allSettled([...running]), sleep(SHUTDOWN_MS)]);
    opts.onShutdown?.();
    if (g[WORKER_SYMBOL] === handle) delete g[WORKER_SYMBOL];
  };

  const onSignal = () => {
    void stop();
  };
  if (opts.handleSignals !== false) {
    process.once("SIGTERM", onSignal);
    process.once("SIGINT", onSignal);
  }

  const handle: WorkerHandle = { stop };
  g[WORKER_SYMBOL] = handle;
  void loopDone;
  return handle;
}

export function resetWorkerForTests(): void {
  delete (globalThis as GlobalWorker)[WORKER_SYMBOL];
}
