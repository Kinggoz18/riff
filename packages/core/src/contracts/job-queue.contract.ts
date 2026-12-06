import { iso } from "../clock.js";
import type { JobQueue } from "../job-queue.js";
import type { JobError } from "../types.js";
import { newContext, type ContractContext } from "./context.js";
import { allPages, assert, assertEqual, assertRejects, withSubject, type Runner, type Subject } from "./harness.js";

const ERR: JobError = { code: "provider_unavailable", message: "The model did not answer.", hint: "Reshoot in a minute." };
const own = { ownerId: "u1" } as const;

export function jobQueueContract(t: Runner, make: (ctx: ContractContext) => Promise<Subject<JobQueue>>): void {
  t.describe("JobQueue contract", () => {
    const ctx = newContext();
    const q = withSubject(t, () => make(ctx));
    const clock = ctx.clock;

    t.it("enqueues a clean queued job with defaults", async () => {
      const j = await q().enqueue({ ...own, kind: "video", payload: { prompt: "x" } });
      assert(j.status === "queued" && j.attempts === 0 && j.maxAttempts === 3 && j.timeoutMs === 900_000, "defaults");
      assert(j.progress === null && j.result === null && j.error === null && j.checkpoint === null && !j.cancelRequested, "empty state");
      assertEqual(j.payload, { prompt: "x" }, "payload round-trips");
      assertEqual(await q().get(j.id), j, "get returns the job");
      assert((await q().get("missing")) === null, "unknown id is null");
    });

    t.it("returns the existing job for a repeated idempotency key", async () => {
      const a = await q().enqueue({ ...own, kind: "video", payload: 1, idempotencyKey: "k" });
      const b = await q().enqueue({ ...own, kind: "video", payload: 2, idempotencyKey: "k" });
      const c = await q().enqueue({ ...own, kind: "image", payload: 3, idempotencyKey: "k" });
      assert(a.id === b.id && b.payload === 1, "same owner, kind and key");
      assert(c.id !== a.id, "a different kind is a different job");
    });

    t.it("freshIfDead starts a new job only when the one using the key failed or was cancelled", async () => {
      const a = await q().enqueue({ ...own, kind: "video", payload: 1, idempotencyKey: "again", freshIfDead: true });
      const waiting = await q().enqueue({ ...own, kind: "video", payload: 2, idempotencyKey: "again", freshIfDead: true });
      assert(waiting.id === a.id, "a queued job is still returned");
      const claimed = (await q().claim({ kinds: ["video"] }))!;
      assert((await q().fail(claimed.id, claimed.claimToken, ERR)).status === "failed", "the first try failed");
      const plain = await q().enqueue({ ...own, kind: "video", payload: 3, idempotencyKey: "again" });
      assert(plain.id === a.id, "without the flag the failed job is returned");
      const b = await q().enqueue({ ...own, kind: "video", payload: 4, idempotencyKey: "again", freshIfDead: true });
      assert(b.id !== a.id && b.status === "queued" && b.payload === 4, "with the flag a new job starts");
      assert((await q().get(a.id))?.status === "failed", "the failed job stays as history");
      assert((await q().enqueue({ ...own, kind: "video", payload: 5, idempotencyKey: "again", freshIfDead: true })).id === b.id, "and the new one is then the one returned");
    });

    t.it("claims oldest first, never twice, and only the asked kinds", async () => {
      const a = await q().enqueue({ ...own, kind: "video", payload: 1 });
      clock.advance(1);
      const b = await q().enqueue({ ...own, kind: "video", payload: 2 });
      clock.advance(1);
      const img = await q().enqueue({ ...own, kind: "image", payload: 3 });
      const [c1, c2, c3] = await Promise.all([q().claim({ kinds: ["video"] }), q().claim({ kinds: ["video"] }), q().claim({ kinds: ["video"] })]);
      assert(c1?.id === a.id && c2?.id === b.id && c3 === null, "oldest first, no double claim");
      assert(c1.status === "running" && c1.attempts === 1 && c1.startedAt === iso(clock.now()) && c1.claimToken.length > 0, "running state");
      assert((await q().claim())?.id === img.id, "any kind when none given");
    });

    t.it("does not claim before runAfter", async () => {
      await q().enqueue({ ...own, kind: "video", payload: 1, delayMs: 5_000 });
      assert((await q().claim()) === null, "delayed job is not claimable yet");
      clock.advance(5_000);
      assert((await q().claim()) !== null, "claimable once due");
    });

    t.it("stores heartbeats and rejects stale tokens", async () => {
      const j = await q().enqueue({ ...own, kind: "video", payload: 1 });
      const c = await q().claim();
      assert(c, "claimed");
      const hb = await q().heartbeat(j.id, c.claimToken, { progress: { fraction: 0.62, label: "Rendering", etaSec: 38 }, checkpoint: { providerJobId: "x" } });
      assert(hb.cancelRequested === false, "no cancel yet");
      const got = await q().get(j.id);
      assertEqual(got?.progress, { fraction: 0.62, label: "Rendering", etaSec: 38 }, "progress stored");
      assertEqual(got?.checkpoint, { providerJobId: "x" }, "checkpoint stored");
      await assertRejects(q().heartbeat(j.id, "wrong"), "lease_lost", "wrong token");
      await q().complete(j.id, c.claimToken, { assetId: "a1" });
      await assertRejects(q().heartbeat(j.id, c.claimToken), "lease_lost", "token ends with the attempt");
      const done = await q().get(j.id);
      assert(done?.status === "succeeded" && done.progress === null && done.finishedAt !== null, "succeeded");
      assertEqual(done.result, { assetId: "a1" }, "result stored");
    });

    t.it("retries with backoff until maxAttempts, keeping the checkpoint", async () => {
      const j = await q().enqueue({ ...own, kind: "video", payload: 1, maxAttempts: 2 });
      const c1 = await q().claim();
      assert(c1, "first claim");
      await q().heartbeat(j.id, c1.claimToken, { checkpoint: { step: 1 } });
      const r1 = await q().fail(j.id, c1.claimToken, ERR, { retry: true, retryInMs: 10_000 });
      assert(r1.status === "queued" && r1.runAfter === iso(clock.now() + 10_000) && r1.progress === null, "requeued with backoff, progress cleared");
      assertEqual(r1.error, ERR, "last error kept while waiting");
      assert((await q().claim()) === null, "not claimable during backoff");
      clock.advance(10_000);
      const c2 = await q().claim();
      assert(c2?.attempts === 2, "second attempt");
      assertEqual(c2.checkpoint, { step: 1 }, "checkpoint survives the retry");
      const r2 = await q().fail(j.id, c2.claimToken, ERR, { retry: true });
      assert(r2.status === "failed" && r2.finishedAt !== null, "failed after max attempts");
      assertEqual(r2.error, ERR, "error stored");
    });

    t.it("a retry that succeeds drops the earlier attempt's error", async () => {
      const j = await q().enqueue({ ...own, kind: "image", payload: 1, maxAttempts: 2 });
      const c1 = await q().claim();
      assert(c1, "first claim");
      await q().fail(j.id, c1.claimToken, ERR, { retry: true });
      const c2 = await q().claim();
      assert(c2, "second claim");
      const done = await q().complete(j.id, c2.claimToken, { ok: true });
      assert(done.status === "succeeded" && done.error === null, "succeeded with no stale error");
    });

    t.it("fails at once without retry", async () => {
      const j = await q().enqueue({ ...own, kind: "image", payload: 1 });
      const c = await q().claim();
      assert(c, "claimed");
      assert((await q().fail(j.id, c.claimToken, ERR)).status === "failed", "no retry");
    });

    t.it("cancels queued jobs at once and leaves running jobs to finish", async () => {
      const a = await q().enqueue({ ...own, kind: "video", payload: 1 });
      assert((await q().cancel(a.id))?.status === "cancelled", "queued -> cancelled");
      assert((await q().claim()) === null, "cancelled job is never claimed");
      const b = await q().enqueue({ ...own, kind: "video", payload: 2 });
      const c = await q().claim();
      assert(c?.id === b.id, "claimed");
      const req = await q().cancel(b.id);
      assert(req?.status === "running" && !req.cancelRequested, "running job is left alone");
      assert(!(await q().heartbeat(b.id, c.claimToken)).cancelRequested, "worker sees no cancel");
      assert((await q().complete(b.id, c.claimToken, { ok: true })).status === "succeeded", "worker finishes it");
      assert((await q().cancel(b.id))?.status === "succeeded", "finished job unchanged");
      assert((await q().cancel("missing")) === null, "unknown id");
    });

    t.it("recovers jobs whose worker died or hung", async () => {
      const a = await q().enqueue({ ...own, kind: "video", payload: 1, maxAttempts: 2, timeoutMs: 120_000 });
      const c1 = await q().claim({ leaseMs: 30_000 });
      assert(c1, "claimed");
      await q().heartbeat(a.id, c1.claimToken, { checkpoint: { providerJobId: "p" } });
      clock.advance(30_001);
      assert((await q().recover()) === 1, "expired lease recovered");
      const waiting = await q().get(a.id);
      assert(waiting?.status === "queued" && waiting.error?.code === "lease_lost", "a lost lease is not a timeout");
      await assertRejects(q().heartbeat(a.id, c1.claimToken), "lease_lost", "old worker loses the job");
      const c2 = await q().claim({ leaseMs: 30_000 });
      assert(c2?.id === a.id && c2.attempts === 2, "requeued and claimable");
      // The lease was lost, the time limit was not passed: the waiting job said so, and once it runs again it has no error.
      assert(c2.error === null && (await q().get(a.id))?.error === null, "a running job carries no error from an earlier attempt");
      assertEqual(c2.checkpoint, { providerJobId: "p" }, "checkpoint kept for resume");
      for (let i = 0; i < 5; i++) {
        clock.advance(25_000);
        await q().heartbeat(a.id, c2.claimToken);
      }
      assert((await q().recover()) === 1, "attempt past timeoutMs is recovered even with heartbeats");
      const timedOut = await q().get(a.id);
      assert(timedOut?.status === "failed" && timedOut.error?.code === "timeout", "fails with timeout at max attempts");
    });

    t.it("requeues a running job whose worker died after Stop, since Stop leaves it running", async () => {
      const a = await q().enqueue({ ...own, kind: "video", payload: 1 });
      const c = await q().claim({ leaseMs: 1_000 });
      assert(c, "claimed");
      await q().cancel(a.id);
      clock.advance(1_001);
      await q().recover();
      assert((await q().get(a.id))?.status === "queued", "requeued on recovery, not cancelled");
    });

    t.it("lists newest first per owner and purges old finished jobs", async () => {
      const ids: string[] = [];
      for (let i = 0; i < 5; i++) {
        ids.push((await q().enqueue({ ...own, kind: "image", payload: i })).id);
        clock.advance(1);
      }
      await q().enqueue({ ownerId: "u2", kind: "image", payload: 9 });
      const all = await allPages((cursor) => q().list({ ownerId: "u1" }, cursor === undefined ? { limit: 2 } : { limit: 2, cursor }));
      assertEqual(all.map((j) => j.id), [...ids].reverse(), "newest first, scoped, paged once");
      const first = ids[0];
      assert(first, "has a job");
      const c = await q().claim();
      assert(c?.id === first, "claims oldest");
      await q().complete(first, c.claimToken);
      assertEqual((await q().list({ ownerId: "u1", status: ["succeeded"] })).items.map((j) => j.id), [first], "status filter");
      const finishedAt = (await q().get(first))?.finishedAt;
      assert(finishedAt !== null && finishedAt !== undefined, "finished");
      assert((await q().purge(finishedAt)) === 0, "cutoff is exclusive");
      clock.advance(1_000);
      assert((await q().purge(iso(clock.now()))) === 1, "purges finished before the cutoff");
      assert((await q().get(first)) === null && (await q().list({ ownerId: "u1" })).items.length === 4, "only finished jobs purged");
    });

    t.it("scopes an idempotency key to the owner and filters by group", async () => {
      const a = await q().enqueue({ ...own, kind: "video", payload: 1, idempotencyKey: "k", groupId: "g1" });
      const b = await q().enqueue({ ownerId: "u2", kind: "video", payload: 2, idempotencyKey: "k", groupId: "g1" });
      await q().enqueue({ ...own, kind: "image", payload: 3, groupId: "g2" });
      assert(a.id !== b.id, "different owner");
      assertEqual((await q().list({ ownerId: "u1", groupId: "g1" })).items.map((j) => j.id), [a.id], "group filter");
    });

    t.it("filters by project before paging and keeps owner scope", async () => {
      const match = await q().enqueue({ ...own, kind: "image", payload: { projectId: "project_a" } });
      clock.advance(1);
      await q().enqueue({ ...own, kind: "video", payload: { projectId: "project_b" } });
      await q().enqueue({ ...own, kind: "image", payload: null });
      await q().enqueue({ ownerId: "u2", kind: "image", payload: { projectId: "project_a" } });
      const page = await q().list({ ownerId: own.ownerId, projectId: "project_a" }, { limit: 1 });
      assertEqual(page.items.map(job => job.id), [match.id], "project and owner filter");
      assertEqual(page.nextCursor, null, "one matching job");
    });

    t.it("rejects bad input, and a dead lease cannot write before recover", async () => {
      await assertRejects(q().enqueue({ ...own, kind: "video", payload: { a: undefined } }), "invalid_input", "undefined payload field");
      await assertRejects(q().enqueue({ ...own, kind: "video", payload: { n: Number.NaN } }), "invalid_input", "NaN payload");
      await assertRejects(q().enqueue({ ...own, kind: "video", payload: new Date(0) }), "invalid_input", "date payload");
      await assertRejects(q().enqueue({ ...own, kind: "video", payload: 1, idempotencyKey: "" }), "invalid_input", "empty idempotency key");
      await assertRejects(q().enqueue({ ...own, kind: "video", payload: 1, delayMs: -1 }), "invalid_input", "negative delay");
      await assertRejects(q().claim({ leaseMs: 0 }), "invalid_input", "zero lease");
      const j = await q().enqueue({ ...own, kind: "video", payload: 1 });
      const c = await q().claim({ leaseMs: 1_000 });
      assert(c, "claimed");
      await assertRejects(q().heartbeat(j.id, c.claimToken, { progress: { fraction: 2, label: "Rendering", etaSec: 1 } }), "invalid_input", "fraction above 1");
      assert((await q().get(j.id))?.progress === null, "bad progress is not stored");
      clock.advance(1_000);
      await assertRejects(q().heartbeat(j.id, c.claimToken), "lease_lost", "expired lease");
      await assertRejects(q().complete(j.id, c.claimToken, { ok: true }), "lease_lost", "expired lease cannot finish");
      assert((await q().get(j.id))?.status === "running", "job untouched");
      assert((await q().recover()) === 1 && (await q().recover()) === 0, "recover once");
      assert((await q().claim())?.attempts === 2, "requeued after the dead lease");
    });
  });
}
