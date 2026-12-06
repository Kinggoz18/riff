import type { Identity } from "../identity.js";
import { newContext, type ContractContext } from "./context.js";
import { assert, withSubject, type Runner, type Subject } from "./harness.js";

export function identityContract(t: Runner, make: (ctx: ContractContext) => Promise<Subject<Identity>>): void {
  t.describe("Identity contract", () => {
    const ctx = newContext();
    const i = withSubject(t, () => make(ctx));

    t.it("returns a stable user with an id and a name", async () => {
      const [a, b] = [await i().currentUser(), await i().currentUser()];
      assert(a.id.length > 0 && a.name.trim().length > 0, "non-empty id and name");
      assert(a.id === b.id, "stable id");
    });

    t.it("returns the same id from a fresh instance", async () => {
      const again = await make(ctx);
      try {
        assert((await again.impl.currentUser()).id === (await i().currentUser()).id, "stable across restarts");
      } finally {
        await again.cleanup?.();
      }
    });
  });
}
