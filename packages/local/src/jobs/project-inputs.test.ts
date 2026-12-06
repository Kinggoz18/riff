import { expect, it } from "vitest";
import { parseMemory } from "@riff/core";
import { attachProjectCast } from "./project-inputs.js";

const picture = (id: string) => ({ source: { type: "asset" as const, id }, role: "identity" as const, strength: 1 });
it("needs room for one face per cast member, prioritises named cast, and never silently drops a named person", () => {
  const memory = parseMemory({ cast: [
    { id: "ana", name: "Ana", pin: "always", references: [picture("a"), picture("a2")] },
    { id: "maya", name: "Maya", pin: "named", references: [picture("m"), picture("m2")] },
    { id: "sol", name: "Sol", description: "A red coat", identityAssets: [{ provider: "p", assetId: "registered" }] },
  ] });
  // Two faces fit in two pictures; the worker sends Maya's and Ana's faces and leaves the second views out.
  expect(attachProjectCast(memory, "Maya and Sol wait.", [], 2)).toEqual({ references: [picture("m"), picture("m2"), picture("a"), picture("a2")], excluded: [] });
  expect(attachProjectCast(memory, "Maya and Sol wait.", [], 1)).toEqual({ references: [picture("m"), picture("m2")], excluded: ["Ana"] });
  expect(attachProjectCast(memory, "Maya waits.", [], 0).blocked).toMatch(/Maya is named/);
  expect(attachProjectCast(memory, "Maya waits.", [picture("m")], 2).references).toHaveLength(4);
  expect(attachProjectCast(memory, "She waits.", [], 1, ["maya"]).references).toEqual([picture("m"), picture("m2")]);
  expect(attachProjectCast(memory, "She waits.", [picture("m"), picture("m2")], 1).references).toEqual([picture("m"), picture("m2")]);
});
