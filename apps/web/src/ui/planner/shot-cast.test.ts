import { describe, expect, it } from "vitest";
import { castTicked } from "./shot-cast";

describe("ticking the cast of a shot", () => {
  const ivo = { castId: "c1", label: "Ivo", action: "", changed: "chalk white", turns: "made of glass" }, mara = { castId: "c2", label: "Mara", action: "", enters: true }, dog = { label: "a dog", action: "barks" };
  it("keeps what the shot says of everybody who stays, and starts afresh with whoever is ticked again", () => {
    expect(castTicked([ivo, mara, dog], [{ id: "c1", name: "Ivo" }, { id: "c2", name: "Mara" }, { id: "c3", name: "Tom" }])).toEqual([dog, ivo, mara, { castId: "c3", label: "Tom", action: "" }]);
    const without = castTicked([ivo, mara], [{ id: "c2", name: "Mara" }]); expect(without).toEqual([mara]);
    expect(castTicked(without, [{ id: "c1", name: "Ivo" }, { id: "c2", name: "Mara" }])[0]).toEqual({ castId: "c1", label: "Ivo", action: "" }); expect(castTicked(undefined, [])).toEqual([]);
  });
});
