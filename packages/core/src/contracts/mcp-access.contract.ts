import type { McpAccess } from "../mcp-access.js";
import { assert, assertEqual, assertRejects, withSubject, type Runner, type Subject } from "./harness.js";
import { newContext, type ContractContext } from "./context.js";

const RESOURCE = "https://mcp.example.test/mcp";
const DAY = 24 * 60 * 60 * 1000;

/** The keys and daily limits behind Riff's MCP endpoint (`McpAccess`). Users `u1` and `u2` need no setup of their own. */
export function mcpAccessContract(t: Runner, make: (ctx: ContractContext) => Promise<Subject<McpAccess>>): void {
  t.describe("McpAccess contract", () => {
    const ctx = newContext();
    const a = withSubject(t, () => make(ctx));

    t.it("shows a key's secret once, then lists the key without it and knows it by its secret", async () => {
      const made = await a().createKey("u1", { name: "Scripts", scopes: ["riff.read"], dailyCapMicroUsd: 2_000_000 });
      assert(made.secret.length >= 32, "a long secret");
      assert(made.secret.startsWith(made.key.prefix), "the prefix is the secret's start");
      assert(made.key.prefix.length < made.secret.length - 16, "the prefix gives little of it away");
      const listed = await a().listKeys("u1");
      assertEqual(listed.map((k) => k.id), [made.key.id], "listed");
      assert(!JSON.stringify(listed).includes(made.secret), "the list never carries the secret");
      assertEqual(listed[0]!.lastUsedAt, null, "not used yet");
      assertEqual(await a().listKeys("u2"), [], "another person sees none");

      ctx.clock.advance(1000);
      const caller = await a().authenticate(made.secret, RESOURCE);
      assertEqual(caller, { userId: "u1", grantId: made.key.id, kind: "key", scopes: ["riff.read"], dailyCapMicroUsd: 2_000_000 }, "the key's caller");
      assert((await a().listKeys("u1"))[0]!.lastUsedAt !== null, "use is noted");
      assertEqual(await a().authenticate(`${made.secret}x`, RESOURCE), null, "a wrong secret is nobody");
      assertEqual(await a().authenticate("", RESOURCE), null, "no secret is nobody");
    });

    t.it("refuses a key with no name or no permission", async () => {
      await assertRejects(a().createKey("u1", { name: " ", scopes: ["riff.read"], dailyCapMicroUsd: null }), "invalid_input", "a name is needed");
      await assertRejects(a().createKey("u1", { name: "x".repeat(61), scopes: ["riff.read"], dailyCapMicroUsd: null }), "invalid_input", "a short name");
      await assertRejects(a().createKey("u1", { name: "Keys", scopes: [], dailyCapMicroUsd: null }), "invalid_input", "at least one permission");
    });

    t.it("revokes only the owner's key, and a revoked key stops working at once", async () => {
      const made = await a().createKey("u1", { name: "Old", scopes: ["riff.read", "riff.spend"], dailyCapMicroUsd: null });
      assert(!(await a().revokeKey("u2", made.key.id)), "not someone else's");
      assert((await a().authenticate(made.secret, RESOURCE)) !== null, "still works");
      assert(await a().revokeKey("u1", made.key.id), "the owner's");
      assertEqual(await a().authenticate(made.secret, RESOURCE), null, "revoked");
      assertEqual(await a().listKeys("u1"), [], "gone from the list");
      assert(!(await a().revokeKey("u1", made.key.id)), "already revoked");
    });

    t.it("keeps each key within its own daily limit, counts a repeated claim once, and starts again the next day", async () => {
      const made = await a().createKey("u1", { name: "Capped", scopes: ["riff.read", "riff.spend"], dailyCapMicroUsd: 1_000_000 });
      const caller = (await a().authenticate(made.secret, RESOURCE))!;
      assertEqual(await a().claimSpend(caller, "job-1", 600_000), { ok: true }, "first fits");
      assertEqual(await a().claimSpend(caller, "job-1", 600_000), { ok: true, again: true }, "a replay passes too, and says it was counted before");
      assertEqual(await a().claimSpend(caller, "job-2", 500_000), { ok: false, spentMicroUsd: 600_000 }, "the second would pass the limit");
      assertEqual(await a().claimSpend(caller, "job-3", 400_000), { ok: true }, "one that fits still does");
      await a().releaseSpend(caller, "job-1");
      assertEqual(await a().claimSpend(caller, "job-2", 500_000), { ok: true }, "a released claim frees its room");

      const other = await a().createKey("u1", { name: "Other", scopes: ["riff.spend"], dailyCapMicroUsd: 1_000_000 });
      const second = (await a().authenticate(other.secret, RESOURCE))!;
      assertEqual(await a().claimSpend(second, "job-1", 900_000), { ok: true }, "each key has its own limit");

      ctx.clock.advance(DAY);
      assertEqual(await a().claimSpend(caller, "job-4", 1_000_000), { ok: true }, "a new day starts again");
    });

    t.it("lets the owner change a limit, and a key without one is held only by the account's caps", async () => {
      const made = await a().createKey("u1", { name: "Open", scopes: ["riff.spend"], dailyCapMicroUsd: null });
      const caller = (await a().authenticate(made.secret, RESOURCE))!;
      assertEqual(await a().claimSpend(caller, "a", 50_000_000), { ok: true }, "no limit of its own");
      assert(!(await a().setDailyCap("u2", made.key.id, 100)), "not someone else's");
      assert(await a().setDailyCap("u1", made.key.id, 100_000), "the owner's");
      assertEqual(await a().claimSpend(caller, "b", 200_000), { ok: false, spentMicroUsd: 50_000_000 }, "the new limit holds");
      assertEqual((await a().listKeys("u1"))[0]!.dailyCapMicroUsd, 100_000, "listed with it");
    });

    t.it("lets only one of two claims at once through a limit that fits one", async () => {
      const made = await a().createKey("u1", { name: "Race", scopes: ["riff.spend"], dailyCapMicroUsd: 1_000_000 });
      const caller = (await a().authenticate(made.secret, RESOURCE))!;
      const both = await Promise.all([a().claimSpend(caller, "x", 700_000), a().claimSpend(caller, "y", 700_000)]);
      assertEqual(both.filter((r) => r.ok).length, 1, "exactly one passes");
    });

    t.it("lists no apps for someone who never signed one in, and revokes nothing that is not theirs", async () => {
      assertEqual(await a().listApps("u1"), [], "none");
      assert(!(await a().revokeApp("u1", "app_nope")), "nothing to revoke");
    });
  });
}
