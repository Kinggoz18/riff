import { DEFAULT_BUDGET, type BudgetCaps } from "../paid/budget.js";
import { emptyWorld } from "../planner/world.js";
import type { Repository } from "../repository.js";
import type { AgentLog, AssetTags, CallLedger, ExtensionData, Gates, Preferences, QaScoreRow, QaScores, RecipeRow, Recipes, SavedVoices } from "../stores.js";
import type { Asset } from "../types.js";
import { EXTENSION_LIMITS } from "../stores.js";
import { newContext, type ContractContext } from "./context.js";
import { assert, assertEqual, assertRejects, withSubject, type Runner, type Subject } from "./harness.js";
import { project } from "./repository.contract.js";

const T0 = "2026-01-01T00:00:00.000Z";
const T1 = "2026-01-02T00:00:00.000Z";

const caps = (over: Partial<BudgetCaps> = {}): BudgetCaps => ({ ...DEFAULT_BUDGET, perJobCalls: 2, perProjectCalls: 3, perJobRetries: 1, perProjectRetries: 1, ...over });

/** A ledger and the repository on the same database: variant projects are read from the projects table. */
export function callLedgerContract(t: Runner, make: (ctx: ContractContext) => Promise<Subject<{ ledger: CallLedger; repository: Repository }>>): void {
  t.describe("CallLedger contract", () => {
    const ctx = newContext();
    const s = withSubject(t, () => make(ctx));

    t.it("holds one unit and reads it back", async () => {
      const row = await s().ledger.reserve({ jobId: "j1", projectId: null, caps: caps(), provider: "fal" });
      assert(row.state === "held" && row.units === 1 && row.kind === "call" && row.provider === "fal", "a held call");
      assertEqual(await s().ledger.get(row.id), row, "get returns the stored reservation");
      assert((await s().ledger.get("rsv_missing")) === null, "unknown id is null");
    });

    t.it("refuses a call past the job cap", async () => {
      await s().ledger.reserve({ jobId: "j1", projectId: null, caps: caps() });
      await s().ledger.reserve({ jobId: "j1", projectId: null, caps: caps() });
      await assertRejects(s().ledger.reserve({ jobId: "j1", projectId: null, caps: caps() }), "budget", "third call on a cap of two");
      await s().ledger.reserve({ jobId: "j2", projectId: null, caps: caps() });
    });

    t.it("counts a project across its jobs, and a variant against the project it came from", async () => {
      await s().repository.saveProject(project("p1"));
      await s().repository.saveProject({ ...project("p2"), world: { ...emptyWorld(), variantOf: "p1" } });
      await s().ledger.reserve({ jobId: "j1", projectId: "p1", caps: caps() });
      await s().ledger.reserve({ jobId: "j2", projectId: "p2", caps: caps() });
      await s().ledger.reserve({ jobId: "j3", projectId: "p1", caps: caps() });
      assert((await s().ledger.openCount({ projectId: "p2", kind: "call" })) === 3, "the variant shares the count");
      await assertRejects(s().ledger.reserve({ jobId: "j4", projectId: "p2", caps: caps() }), "budget", "project cap of three");
    });

    t.it("keeps retries apart from calls", async () => {
      await s().ledger.reserve({ jobId: "j1", projectId: null, kind: "retry", caps: caps() });
      await assertRejects(s().ledger.reserve({ jobId: "j1", projectId: null, kind: "retry", caps: caps() }), "budget", "one retry");
      await s().ledger.reserve({ jobId: "j1", projectId: null, caps: caps() });
      assert((await s().ledger.openCount({ jobId: "j1", kind: "call" })) === 1, "calls counted alone");
    });

    t.it("settles and releases only held calls, and released calls stop counting", async () => {
      const a = await s().ledger.reserve({ jobId: "j1", projectId: null, caps: caps() });
      const b = await s().ledger.reserve({ jobId: "j1", projectId: null, caps: caps() });
      await s().ledger.settle(a.id, 1234, "pred-a");
      await s().ledger.release(a.id);
      const settled = await s().ledger.get(a.id);
      assert(settled?.state === "settled" && settled.settledMicroUsd === 1234 && settled.predictionId === "pred-a", "settled stays settled");
      await s().ledger.release(b.id);
      await s().ledger.settle(b.id, 99, "pred-b");
      const released = await s().ledger.get(b.id);
      assert(released?.state === "released" && released.settledMicroUsd === null, "released stays released");
      assert((await s().ledger.openCount({ jobId: "j1", kind: "call" })) === 1, "only the settled call counts");
    });

    t.it("releases a job's held calls and clears a project's", async () => {
      await s().repository.saveProject(project("p1"));
      await s().ledger.reserve({ jobId: "j1", projectId: "p1", caps: caps() });
      const kept = await s().ledger.reserve({ jobId: "j1", projectId: "p1", caps: caps() });
      await s().ledger.settle(kept.id, 1, "pred");
      await s().ledger.reserve({ jobId: "j2", projectId: "p1", caps: caps() });
      assert((await s().ledger.releaseHeldForJob("j1")) === 1, "one held call of j1");
      assert((await s().ledger.listHeld()).map((r) => r.jobId).join() === "j2", "j2's call is still held");
      await s().ledger.clearProject("p1");
      assert((await s().ledger.openCount({ projectId: "p1", kind: "call" })) === 0, "the project starts again");
    });

    t.it("lists held calls oldest first, up to a limit", async () => {
      const first = await s().ledger.reserve({ jobId: "j1", projectId: null, caps: caps() });
      ctx.clock.advance(10);
      await s().ledger.reserve({ jobId: "j2", projectId: null, caps: caps() });
      ctx.clock.advance(10);
      await s().ledger.reserve({ jobId: "j3", projectId: null, caps: caps() });
      assertEqual((await s().ledger.listHeld()).map((r) => r.jobId), ["j1", "j2", "j3"], "oldest first");
      assertEqual((await s().ledger.listHeld(1)).map((r) => r.id), [first.id], "limit");
    });

    t.it("never lets calls made at once pass a cap", async () => {
      const results = await Promise.allSettled(Array.from({ length: 6 }, () => s().ledger.reserve({ jobId: "j1", projectId: null, caps: caps({ perJobCalls: 2 }) })));
      assert(results.filter((r) => r.status === "fulfilled").length === 2, "exactly two of six fit");
      assert((await s().ledger.openCount({ jobId: "j1", kind: "call" })) === 2, "two counted");
    });
  });
}

export function agentLogContract(t: Runner, make: (ctx: ContractContext) => Promise<Subject<AgentLog>>): void {
  t.describe("AgentLog contract", () => {
    const ctx = newContext();
    const log = withSubject(t, () => make(ctx));

    t.it("lists a job's entries in the order they were appended", async () => {
      log().append({ jobId: "j1", actor: "runner", action: "start", detail: { n: 1 } });
      log().append({ jobId: "j2", actor: "qa", action: "score" });
      log().append({ jobId: "j1", projectId: "p1", actor: "runner", action: "done", stage: "send", detail: { ok: true } });
      await log().flush();
      const rows = await log().list("j1");
      assertEqual(rows.map((r) => [r.action, r.stage, r.projectId, r.detail]), [["start", null, null, { n: 1 }], ["done", "send", "p1", { ok: true }]], "j1 in order");
      assert(rows.every((r) => r.jobId === "j1" && r.actor === "runner" && r.createdAt === ctx.clock.now()), "fields and time");
      assertEqual((await log().list("j2")).map((r) => r.detail), [{}], "no detail is {}");
      assertEqual(await log().list("j3"), [], "unknown job is empty");
    });

    t.it("refuses a detail that is not plain JSON, at once", () => {
      let threw = false;
      try {
        log().append({ jobId: "j1", actor: "runner", action: "bad", detail: { when: new Date() } as never });
      } catch {
        threw = true;
      }
      assert(threw, "a Date is not plain JSON");
    });
  });
}

export function gatesContract(t: Runner, make: (ctx: ContractContext) => Promise<Subject<Gates>>): void {
  t.describe("Gates contract", () => {
    const ctx = newContext();
    const g = withSubject(t, () => make(ctx));

    t.it("keeps the latest approval per job and gate", async () => {
      assert((await g().approvedSha("j1", "use-take")) === null, "none yet");
      await g().approve("j1", "use-take", "aaa");
      await g().approve("j1", "use-take", "bbb");
      await g().approve("j1", "other", "ccc");
      assert((await g().approvedSha("j1", "use-take")) === "bbb", "replaced");
      assert(await g().valid("j1", "use-take", "bbb"), "valid for the approved sha");
      assert(!(await g().valid("j1", "use-take", "aaa")), "not for an older one");
      assert(!(await g().valid("j2", "use-take", "bbb")), "not for another job");
    });
  });
}

const score = (over: Partial<QaScoreRow> = {}): QaScoreRow => ({
  id: "gen1:1", generationId: "gen1", shotId: "s1", take: 1, identity: 0.8, style: 0.7, motion: 0.6, status: "pass", jobId: "j1", createdAt: T0, ...over,
});

export function qaScoresContract(t: Runner, make: (ctx: ContractContext) => Promise<Subject<QaScores>>): void {
  t.describe("QaScores contract", () => {
    const ctx = newContext();
    const q = withSubject(t, () => make(ctx));

    t.it("upserts by id, keeping where and when it was made", async () => {
      assertEqual(await q().save(score()), score(), "save returns the row");
      await q().save(score({ identity: 0.1, status: "fail", jobId: "j9", shotId: "other", take: 7, createdAt: T1 }));
      assertEqual(await q().get("gen1:1"), score({ identity: 0.1, status: "fail", jobId: "j9" }), "scores, status and job change");
      assert((await q().get("missing")) === null, "unknown is null");
    });

    t.it("finds the latest take of a generation and the newest score of a shot", async () => {
      await q().save(score({ id: "gen1:1", take: 1, createdAt: T1 }));
      await q().save(score({ id: "gen1:2", take: 2, createdAt: T0 }));
      await q().save(score({ id: "gen2:1", generationId: "gen2", take: 1, createdAt: "2026-01-03T00:00:00.000Z" }));
      assert((await q().latestForGeneration("gen1"))?.id === "gen1:2", "highest take");
      assert((await q().latestForShot("s1"))?.id === "gen2:1", "newest in the shot");
      assert((await q().latestForGeneration("none")) === null && (await q().latestForShot("none")) === null, "none");
    });

    t.it("approves a take for one sha", async () => {
      await q().approveTake("j1", "abc");
      assert(await q().takeApproved("j1", "abc"), "approved");
      assert(!(await q().takeApproved("j1", "def")), "another sha is not");
      assert(q().now() === new Date(ctx.clock.now()).toISOString(), "now is the store's clock");
    });
  });
}

const asset = (id: string, ownerId: string): Asset => ({
  id, ownerId, kind: "image", source: "upload", storageKey: `assets/${ownerId}/${id}/original`, contentType: "image/png",
  bytes: 10, width: 1, height: 1, durationSec: null, posterKey: null, createdAt: T0,
});

/** Tags and the repository on the same database: search joins the assets table for the owner. */
export function assetTagsContract(t: Runner, make: (ctx: ContractContext) => Promise<Subject<{ tags: AssetTags; repository: Repository }>>): void {
  t.describe("AssetTags contract", () => {
    const ctx = newContext();
    const s = withSubject(t, () => make(ctx));

    t.it("replaces an asset's tags and lists them in order", async () => {
      await s().tags.replace("a1", ["sea", "boat"]);
      assertEqual(await s().tags.replace("a1", ["night", "boat"]), ["night", "boat"], "returns what it set");
      assertEqual(await s().tags.listForAsset("a1"), ["boat", "night"], "tag order");
      await s().tags.replace("a1", []);
      assertEqual(await s().tags.listForAsset("a1"), [], "cleared");
    });

    t.it("lists many assets at once, with an entry for each", async () => {
      await s().tags.replace("a1", ["b", "a"]);
      await s().tags.replace("a2", ["c"]);
      const map = await s().tags.listForAssets(["a1", "a2", "a3"]);
      assertEqual([...map.entries()], [["a1", ["a", "b"]], ["a2", ["c"]], ["a3", []]], "every id");
      assert((await s().tags.listForAssets([])).size === 0, "nothing asked");
    });

    t.it("searches only the owner's assets", async () => {
      await s().repository.saveAsset(asset("a1", "u1"));
      await s().repository.saveAsset(asset("a2", "u1"));
      await s().repository.saveAsset(asset("a3", "u2"));
      await s().tags.replace("a1", ["harbour"]);
      await s().tags.replace("a2", ["sea"]);
      await s().tags.replace("a3", ["harbour"]);
      assertEqual(await s().tags.searchAssetIds("u1", " HARB "), ["a1"], "case-insensitive, trimmed, own assets");
      assertEqual(await s().tags.searchAssetIds("u2", "harbour"), ["a3"], "the other owner");
      assertEqual(await s().tags.searchAssetIds("u1", "   "), [], "empty query");
    });
  });
}

export function savedVoicesContract(t: Runner, make: (ctx: ContractContext) => Promise<Subject<SavedVoices>>): void {
  t.describe("SavedVoices contract", () => {
    const ctx = newContext();
    const v = withSubject(t, () => make(ctx));
    const voice = { key: "ref_1", ownerId: "u1", assetId: "ast_1", durationMs: 9000, words: "warm, low", by: "person" as const };

    t.it("saves, stamps and reads a voice", async () => {
      const saved = await v().save(voice);
      assert(saved.updatedAt === new Date(ctx.clock.now()).toISOString(), "stamped from the clock");
      assertEqual(await v().get("u1", "ref_1"), saved, "read back");
      assert((await v().get("u2", "ref_1")) === null, "another owner sees nothing");
    });

    t.it("remembers a provider voice id once made", async () => {
      await v().save(voice);
      const after = await v().remember("u1", "ref_1", "fal-ai/voice", "v-123");
      assertEqual(after?.made, { "fal-ai/voice": "v-123" }, "remembered");
      assert((await v().remember("u1", "missing", "x", "y")) === null, "nothing to remember on");
    });

    t.it("deletes only the owner's voice", async () => {
      await v().save(voice);
      await v().delete("u2", "ref_1");
      assert((await v().get("u1", "ref_1")) !== null, "another owner cannot delete it");
      await v().delete("u1", "ref_1");
      assert((await v().get("u1", "ref_1")) === null, "deleted");
    });
  });
}

const recipe = (id: string, over: Partial<RecipeRow> = {}): RecipeRow => ({
  id, ownerId: "u1", name: `Recipe ${id}`, format: "ugc-ad", parentId: null, world: emptyWorld(), createdAt: T0, updatedAt: T0, ...over,
});

export function recipesContract(t: Runner, make: (ctx: ContractContext) => Promise<Subject<Recipes>>): void {
  t.describe("Recipes contract", () => {
    const ctx = newContext();
    const r = withSubject(t, () => make(ctx));

    t.it("saves with a trimmed name and keeps when it was made", async () => {
      const saved = await r().save(recipe("r1", { name: "  Launch  " }));
      assert(saved.name === "Launch", "trimmed");
      const again = await r().save(recipe("r1", { name: "Relaunch", createdAt: T1, updatedAt: T1 }));
      assert(again.createdAt === T0 && again.updatedAt === T1 && again.name === "Relaunch", "createdAt kept");
      assertEqual(await r().get("r1"), again, "get returns the stored row");
    });

    t.it("refuses an empty or long name", async () => {
      await assertRejects(r().save(recipe("r1", { name: "  " })), "invalid_input", "empty");
      await assertRejects(r().save(recipe("r1", { name: "x".repeat(81) })), "invalid_input", "over 80");
    });

    t.it("lists the owner's, newest first, and deletes idempotently", async () => {
      await r().save(recipe("r1", { updatedAt: T0 }));
      await r().save(recipe("r2", { updatedAt: T1 }));
      await r().save(recipe("r3", { ownerId: "u2" }));
      assertEqual((await r().list("u1")).map((x) => x.id), ["r2", "r1"], "newest first, own only");
      await r().delete("r2");
      await r().delete("r2");
      assertEqual((await r().list("u1")).map((x) => x.id), ["r1"], "deleted");
    });
  });
}

export function extensionDataContract(t: Runner, make: (ctx: ContractContext) => Promise<Subject<ExtensionData>>): void {
  t.describe("ExtensionData contract", () => {
    const ctx = newContext();
    const e = withSubject(t, () => make(ctx));

    t.it("keeps each extension's rows to itself", async () => {
      await e().set("ext-a", "notes", "k1", { n: 1 });
      assertEqual(await e().get("ext-a", "notes", "k1"), { n: 1 }, "read back");
      assert((await e().get("ext-b", "notes", "k1")) === null, "another extension sees nothing");
      assertEqual(await e().delete("ext-b", "notes", "k1"), { deleted: false }, "nor deletes it");
      assertEqual(await e().delete("ext-a", "notes", "k1"), { deleted: true }, "deleted");
    });

    t.it("refuses bad names and values over the limit", async () => {
      await assertRejects(e().set("ext-a", "Bad Name", "k", 1), "invalid_input", "collection");
      await assertRejects(e().set("ext-a", "notes", "", 1), "invalid_input", "empty key");
      await assertRejects(e().set("ext-a", "notes", "big", "x".repeat(EXTENSION_LIMITS.valueBytes)), "invalid_input", "value too large");
    });

    t.it("lists in key order, by prefix, from a key, in pages", async () => {
      for (const k of ["b2", "a1", "b1", "b3"]) await e().set("ext-a", "notes", k, k);
      const first = await e().list("ext-a", "notes", { prefix: "b", limit: 2 });
      assertEqual(first, { items: [{ key: "b1", value: "b1" }, { key: "b2", value: "b2" }], next: "b2" }, "first page");
      assertEqual(await e().list("ext-a", "notes", { prefix: "b", after: first.next, limit: 2 }), { items: [{ key: "b3", value: "b3" }], next: null }, "last page");
      assert((await e().purge("ext-a")) === 4, "purged");
      assertEqual(await e().list("ext-a", "notes"), { items: [], next: null }, "empty after purge");
    });
  });
}

export function preferencesContract(t: Runner, make: (ctx: ContractContext) => Promise<Subject<Preferences>>): void {
  t.describe("Preferences contract", () => {
    const ctx = newContext();
    const p = withSubject(t, () => make(ctx));

    t.it("keeps each owner's choices to themselves", async () => {
      assert((await p().get("u1", "theme")) === null, "nothing yet");
      await p().set("u1", "theme", "riff-light");
      await p().set("u2", "theme", "riff-dark");
      await p().set("u1", "activeProjectId", "prj_1");
      assert((await p().get("u1", "theme")) === "riff-light", "u1's theme");
      assert((await p().get("u2", "theme")) === "riff-dark", "u2's theme");
      assert((await p().get("u2", "activeProjectId")) === null, "u2 has no open project");
      await p().set("u1", "theme", null);
      assert((await p().get("u1", "theme")) === null && (await p().get("u2", "theme")) === "riff-dark", "cleared for u1 only");
    });

    t.it("refuses an empty or long value", async () => {
      await assertRejects(p().set("u1", "theme", ""), "invalid_input", "empty");
      await assertRejects(p().set("u1", "theme", "x".repeat(201)), "invalid_input", "too long");
    });
  });
}
