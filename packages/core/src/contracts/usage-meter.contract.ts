import { iso } from "../clock.js";
import type { NewUsageEntry, UsageMeter } from "../usage-meter.js";
import { nextSettleCheck, settledAmount } from "../usage/settle.js";
import { newContext, type ContractContext } from "./context.js";
import { allPages, assert, assertEqual, assertRejects, withSubject, type Runner, type Subject } from "./harness.js";

const entry = (entryKey: string, costMicroUsd: number, over: Partial<NewUsageEntry> = {}): NewUsageEntry => ({
  userId: "u",
  entryKey,
  jobId: "j1",
  kind: "video",
  model: "m",
  units: 4,
  unit: "second",
  costMicroUsd,
  costSource: "reported",
  estimateMicroUsd: costMicroUsd,
  provider: "replicate",
  providerJobId: "pred_1",
  ...over,
});

export function usageMeterContract(t: Runner, make: (ctx: ContractContext) => Promise<Subject<UsageMeter>>): void {
  t.describe("UsageMeter contract", () => {
    const ctx = newContext();
    const m = withSubject(t, () => make(ctx));

    t.it("records with an id and the current time", async () => {
      const e = await m().record(entry("j1:1", 160_000));
      assert(e.id.length > 0 && e.at === iso(ctx.clock.now()) && e.costMicroUsd === 160_000, "stored entry");
      assert(e.provider === "replicate" && e.providerJobId === "pred_1", "provider and job id");
    });

    t.it("never double-counts a repeated entry key", async () => {
      const a = await m().record(entry("j1:1", 160_000));
      const b = await m().record(entry("j1:1", 999_999));
      assertEqual(b, a, "same entry back");
      assert((await m().total("u")) === 160_000, "counted once");
    });

    t.it("rejects invalid amounts", async () => {
      await assertRejects(m().record(entry("x", -1)), "invalid_input", "negative cost");
      await assertRejects(m().record(entry("y", 0.5)), "invalid_input", "fractional micro-dollars");
      await assertRejects(m().record(entry("z", 1, { units: -1 })), "invalid_input", "negative units");
      await assertRejects(m().record(entry("", 1)), "invalid_input", "empty entry key");
      await assertRejects(m().record(entry("nan", 1, { units: Number.NaN })), "invalid_input", "NaN units");
    });

    t.it("lists newest first and totals match the list for every filter", async () => {
      const start = iso(ctx.clock.now());
      for (let i = 0; i < 5; i++) {
        await m().record(entry(`k${i}`, 10_000 * (i + 1), { jobId: i % 2 === 0 ? "even" : "odd" }));
        ctx.clock.advance(1_000);
      }
      const mid = iso(ctx.clock.now() - 3_000);
      await m().record(entry("other-user", 1, { userId: "v" }));
      const all = await allPages((cursor) => m().list("u", {}, cursor === undefined ? { limit: 2 } : { limit: 2, cursor }));
      assertEqual(all.map((e) => e.entryKey), ["k4", "k3", "k2", "k1", "k0"], "newest first, paged once, scoped");
      for (const filter of [{}, { since: mid }, { until: mid }, { since: start, until: mid }, { jobId: "even" }]) {
        const listed = await allPages((cursor) => m().list("u", filter, cursor === undefined ? {} : { cursor }));
        const sum = listed.reduce((s, e) => s + settledAmount(e).microUsd, 0);
        assert((await m().total("u", filter)) === sum, `total matches list for ${JSON.stringify(filter)}`);
      }
      assertEqual((await m().list("u", { since: mid })).items.map((e) => e.entryKey), ["k4", "k3", "k2"], "since is inclusive");
    });

    t.it("totals count the reported cost, else the estimate, whatever the state", async () => {
      await m().record(entry("reported", 30_000, { estimateMicroUsd: 90_000 }));
      await m().record(entry("settling", 0, { costSource: "settling", estimateMicroUsd: 40_000 }));
      await m().record(entry("estimate", 0, { costSource: "not_reported", estimateMicroUsd: 20_000 }));
      await m().record(entry("unpriced", 0, { costSource: "not_reported", estimateMicroUsd: null }));
      assert((await m().total("u")) === 90_000, "30k reported + 40k and 20k estimated + nothing for the unpriced call");
    });

    t.it("a settling entry is due on the schedule and settles once", async () => {
      const recorded = await m().record(entry("s1", 0, { costSource: "settling", estimateMicroUsd: 50_000 }));
      assert(recorded.billing === null && recorded.costSource === "settling", "recorded with no bill");
      const firstCheck = nextSettleCheck(recorded.at, Date.parse(recorded.at))!;
      assertEqual(await m().dueToSettle(iso(Date.parse(firstCheck) - 1), 10), [], "not due before its first look-up");
      assertEqual((await m().dueToSettle(firstCheck, 10)).map((e) => e.id), [recorded.id], "due at its first look-up");
      const later = iso(Date.parse(firstCheck) + 60_000);
      const moved = await m().settle(recorded.id, { costSource: "settling", nextAt: later });
      assert(moved?.costSource === "settling", "still settling");
      assertEqual(await m().dueToSettle(firstCheck, 10), [], "moved to the later look-up");
      const billing = { source: "test bill", lines: [{ unit: "second", quantity: 4, unitPriceUsd: 0.05, subtotalMicroUsd: 200_000, discountMicroUsd: 20_000, totalMicroUsd: 180_000 }] };
      const settled = await m().settle(recorded.id, { costSource: "reported", costMicroUsd: 180_000, billing });
      assert(settled?.costSource === "reported" && settled.costMicroUsd === 180_000, "actual cost stored");
      assertEqual(settled?.billing, billing, "bill stored line by line");
      assertEqual(await m().dueToSettle(later, 10), [], "no longer due");
      const again = await m().settle(recorded.id, { costSource: "reported", costMicroUsd: 1, billing: null });
      assertEqual(again, settled, "a repeated look-up never rewrites a settled cost");
      assertEqual(await m().settle(recorded.id, { costSource: "not_reported" }), settled, "nor ends it");
      assertEqual((await m().list("u")).items[0], settled, "list shows the settled entry");
      assert((await m().total("u")) === 180_000, "the total counts the actual cost, not the estimate");
      assert((await m().settle("usage_missing", { costSource: "not_reported" })) === null, "unknown id");
    });

    t.it("an entry not settled in time keeps its estimate, and only settling entries are ever due", async () => {
      const s = await m().record(entry("late", 0, { costSource: "settling", estimateMicroUsd: 70_000 }));
      await m().record(entry("done", 10_000));
      await m().record(entry("other", 0, { userId: "v", costSource: "settling", estimateMicroUsd: 1 }));
      const due = await m().dueToSettle(iso(Date.parse(s.at) + 3_600_000), 10);
      assertEqual(due.map((e) => e.entryKey).sort(), ["late", "other"], "every user's settling entries, nothing else");
      assertEqual((await m().dueToSettle(iso(Date.parse(s.at) + 3_600_000), 1)).length, 1, "at most the limit");
      const ended = await m().settle(s.id, { costSource: "not_reported" });
      assert(ended?.costSource === "not_reported" && ended.costMicroUsd === 0 && ended.estimateMicroUsd === 70_000, "estimate stands");
      await assertRejects(m().settle(s.id, { costSource: "reported", costMicroUsd: -1, billing: null }), "invalid_input", "negative cost");
    });
  });
}
