import { describe, expect, it } from "vitest";
import { changedPieces, oneShotEach, piecesToReplan, scriptPieces, scriptRows } from "./script-link.js";

const SCRIPT = "SCENE 1. A boat leaves the harbour at dawn.\nSCENE 2. The boat meets a storm.\nSCENE 3. The boat reaches the far shore.";
const ids = ["s1", "s2", "s3"];

describe("script links", () => {
  const pieces = scriptPieces(SCRIPT);
  const rows = (shotIds: string[], madeFrom?: Record<string, number>) => scriptRows(pieces, shotIds, madeFrom).map((row) => [row.piece?.label ?? null, row.shots]);
  it("puts each scene beside the shots made from it, however many it took", () => {
    expect(pieces.map((p) => p.label)).toEqual(["Scene 1", "Scene 2", "Scene 3"]);
    expect(rows(["a", "b", "c", "d", "e"], { a: 0, b: 0, c: 0, d: 1, e: 2 })).toEqual([["Scene 1", [0, 1, 2]], ["Scene 2", [3]], ["Scene 3", [4]]]);
  });
  it("a plan that does not say is one shot for each, in order, as it was", () => {
    expect(rows(ids)).toEqual([["Scene 1", [0]], ["Scene 2", [1]], ["Scene 3", [2]]]);
    expect(rows(["s1"])).toEqual([["Scene 1", [0]], ["Scene 2", []], ["Scene 3", []]]);
    expect(rows(["s1", "s2", "s3", "s4"])).toEqual([["Scene 1", [0]], ["Scene 2", [1]], ["Scene 3", [2]], [null, [3]]]);
  });
  it("a shot added by hand stays with the one before it, a scene with no shot keeps its place, and a moved shot does not repeat its scene", () => {
    expect(rows(["a", "new", "c"], { a: 0, c: 2 })).toEqual([["Scene 1", [0, 1]], ["Scene 2", []], ["Scene 3", [2]]]);
    expect(rows(["a", "c", "b"], { a: 0, b: 0, c: 1 })).toEqual([["Scene 1", [0]], ["Scene 2", [1]], [null, [2]], ["Scene 3", []]]);
  });
  it("a shot is planned again by its number only where every scene is one shot", () => {
    expect(oneShotEach(pieces, ids)).toBe(true);
    expect(oneShotEach(pieces, ids, { s1: 0, s2: 1, s3: 2 })).toBe(true);
    expect(oneShotEach(pieces, ids, { s1: 0, s2: 0, s3: 2 })).toBe(false);
    expect(oneShotEach(pieces, ["s1", "s2"])).toBe(false);
  });
  it("finds the scenes that changed since planning", () => {
    expect(changedPieces(SCRIPT, SCRIPT)).toEqual([]);
    expect(changedPieces(SCRIPT, SCRIPT.replace("a storm", "a calm"))).toEqual([1]);
    expect(changedPieces(SCRIPT, SCRIPT + "\nSCENE 4. They sing.")).toEqual([3]);
  });
  it("says which scenes can be planned again alone, and when the whole film has to be", () => {
    const calm = SCRIPT.replace("a storm", "a calm");
    const many = { a: 0, b: 1, c: 1, d: 2 };
    expect(piecesToReplan(SCRIPT, calm, ids)).toEqual([1]);
    expect(piecesToReplan(SCRIPT, calm, ["a", "b", "c", "d"], many)).toEqual([1]);
    expect(piecesToReplan(SCRIPT, SCRIPT, ["a", "b", "c", "d"], many)).toBeNull();
    expect(piecesToReplan(SCRIPT, SCRIPT + "\nSCENE 4. They sing.", ["a", "b", "c", "d"], many)).toBeNull();
    expect(piecesToReplan(SCRIPT, calm, ["a", "d"], many)).toBeNull();
    expect(piecesToReplan(SCRIPT, calm, ["a", "b", "c", "d"])).toBeNull();
  });
  it("a brief has no pieces", () => expect(scriptPieces("A boat crosses a city")).toEqual([]));
});
