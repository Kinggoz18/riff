import { expect, it } from "vitest";
import { shot } from "../../../core/src/contracts/repository.contract.js";
import { checkShotPatch } from "./shot-authoring.js";
import { shotWithContext } from "./plan-api.js";

const context = { references: [], stylePresetId: null, mood: "", lighting: "", seedPolicy: "fixed" as const, seed: 1 };

it("accepts a listed shot type or none, and refuses anything else", () => {
  expect(checkShotPatch({ framing: "close-up" })).toEqual({ framing: "close-up" });
  expect(checkShotPatch({ framing: "" })).toEqual({ framing: "" });
  expect(() => checkShotPatch({ framing: "dutch-tilt" })).toThrow(/not listed/);
  expect(() => checkShotPatch({ framing: 3 })).toThrow(/not listed/);
});

it("opens the generated prompt with the shot type sentence, and adds nothing without one", () => {
  expect(shotWithContext(shot("a", "p", 0, { prompt: "She smiles.", framing: "close-up" }), context)).toBe("Close-up on the face or key detail. She smiles.");
  expect(shotWithContext(shot("a", "p", 0, { prompt: "She smiles." }), context)).toBe("She smiles.");
});
