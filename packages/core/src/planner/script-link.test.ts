import { describe, expect, it } from "vitest";
import { changedPieces, pieceForShot, scriptPieces, shotForPiece } from "./script-link.js";

const SCRIPT = "SCENE 1. A boat leaves the harbour at dawn.\nSCENE 2. The boat meets a storm.\nSCENE 3. The boat reaches the far shore.";
const ids = ["s1", "s2", "s3"];

describe("script links", () => {
  it("splits a script into scenes and maps each to the shot at its position, both ways", () => {
    const pieces = scriptPieces(SCRIPT);
    expect(pieces.map((p) => p.label)).toEqual(["Scene 1", "Scene 2", "Scene 3"]);
    expect(shotForPiece(pieces[1]!, ids)).toBe("s2");
    expect(pieceForShot("s3", ids, pieces)?.label).toBe("Scene 3");
    expect(pieceForShot("nope", ids, pieces)).toBeNull();
    expect(shotForPiece(pieces[2]!, ["s1"])).toBeNull();
  });
  it("finds the scenes that changed since planning", () => {
    expect(changedPieces(SCRIPT, SCRIPT)).toEqual([]);
    expect(changedPieces(SCRIPT, SCRIPT.replace("a storm", "a calm"))).toEqual([1]);
    expect(changedPieces(SCRIPT, SCRIPT + "\nSCENE 4. They sing.")).toEqual([3]);
  });
  it("a brief has no pieces", () => expect(scriptPieces("A boat crosses a city")).toEqual([]));
});
