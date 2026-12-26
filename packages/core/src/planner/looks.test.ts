import { describe, expect, it } from "vitest";
import { emptyMemory, type CastItem } from "../harness/memory.js";
import type { ReferenceRole, ReferenceUse } from "../types.js";
import { PLACE_LOOKS_MAX, planLooks } from "./looks.js";

const use = (id: string, role: ReferenceRole): ReferenceUse => ({ source: { type: "asset", id }, role }) as ReferenceUse;
const person = (id: string, over: Partial<CastItem> = {}): CastItem => ({ id: `cast-${id}`, kind: "person", name: id, sourceId: null, references: [use(id, "identity")], sheetAssetId: null, viewAssetIds: [], description: "", pin: "named", identityAssets: [], ...over });

describe("how often a plan looks at the pictures it is given", () => {
  it("is once at each place, once at a product and once at everybody together", () => {
    expect(planLooks([], null)).toBe(0);
    expect(planLooks([use("mara", "identity"), use("olek", "identity")], null)).toBe(1);
    expect(planLooks([use("mug", "object"), use("shop", "scene"), use("hall", "scene"), use("mara", "identity")], null)).toBe(4);
    // A picture that only sets the look is not looked at, and one place attached twice is one place.
    expect(planLooks([use("print", "style"), use("shop", "scene"), use("shop", "scene")], null)).toBe(1);
    expect(planLooks(Array.from({ length: 9 }, (_row, i) => use(`place-${i}`, "scene")), null)).toBe(PLACE_LOOKS_MAX);
  });
  it("leaves out what an earlier plan has seen, and looks again at everybody once one of them is new", () => {
    const seen = person("mara", { seen: { short: "the red-haired woman", look: "red hair, a grey coat", of: "mara" }, references: [use("mara", "identity"), use("mara-side", "identity")] });
    const memory = { ...emptyMemory(), sceneNotes: { shop: { summary: "A shop.", places: [] } }, cast: [seen, { ...person("mug"), kind: "product" as const, description: "a blue mug", references: [use("mug", "object")] }] };
    const known = [use("mara", "identity"), use("mara-side", "identity"), use("mug", "object"), use("shop", "scene")];
    expect(planLooks(known, memory)).toBe(0);
    expect(planLooks([...known, use("olek", "identity"), use("hall", "scene")], memory)).toBe(2);
    // One prop nobody has described is looked at, whatever is known of the others, and two of them in one look.
    const thing = (id: string, description = "") => ({ ...person(id), kind: "product" as const, description, references: [use(id, "object")] });
    expect(planLooks([...known, use("key", "object")], { ...memory, cast: [...memory.cast, thing("key"), thing("lamp")] })).toBe(1);
    expect(planLooks([...known, use("key", "object")], { ...memory, cast: [...memory.cast, thing("key", "an old brass key")] })).toBe(0);
    // Another picture put first is another picture of them.
    expect(planLooks([use("mara-side", "identity")], { ...memory, cast: [{ ...seen, references: [...seen.references].reverse() }] })).toBe(1);
  });
});
