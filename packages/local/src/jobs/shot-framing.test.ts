import { expect, it } from "vitest";
import { shot } from "../../../core/src/contracts/repository.contract.js";
import { checkShotPatch } from "./shot-authoring.js";
import { sentSpec, shotWithContext } from "./plan-api.js";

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

it("sends the place its words name, never the one it was planned in or the sequence's", () => {
  const spec = { setting: "mountain top: A bare rocky summit.", light: "Bright day with a blazing red parasol.", sound: { sfx: ["paws scraping rock"] }, beats: ["Hare drags his chest over the last rock and reaches for the red parasol."], camera: { motion: "pushing in slowly from the last rock" } };
  const scene = { setting: "a small tiled kitchen", lighting: "one bright ceiling light", props: "a kettle", colours: "", camera: "" };
  const planned = shot("a", "p", 0, { prompt: "Hare drags his chest over the last rock and reaches for the red parasol.", spec });
  expect(shotWithContext(planned, context)).toContain("Scene: mountain top: A bare rocky summit. Scene lighting: Bright day with a blazing red parasol.");
  expect(sentSpec(planned, "9:16")).toMatchObject(spec);
  const pond = "Exterior, pond, sunset.\nA boy runs into the shallows and the water bursts up all round him.", now = { ...planned, prompt: pond };
  expect(shotWithContext(now, context)).toBe(pond);
  expect(shotWithContext(now, { ...context, scene })).toBe(pond);
  expect(sentSpec(now, "9:16")).not.toMatchObject({ sound: { sfx: spec.sound.sfx } });
  expect(sentSpec(now, "9:16")).toMatchObject({ beats: [], camera: { motion: "static", open: true } });
  // Words that name no place are in the sequence's, and so are words that name the same one.
  for (const words of ["A boy laughs.", "Interior, kitchen, morning.\nA boy laughs."]) expect(shotWithContext(shot("a", "p", 0, { prompt: words }), { ...context, scene })).toContain("Scene: a small tiled kitchen.");
});

it("checks a shot for the Movement a person chose, not the one it was planned with", () => {
  const planned = { prompt: "She smiles.", spec: { camera: { motion: "a slow push toward her hands", presetId: "dolly-in" } } };
  expect(sentSpec(shot("a", "p", 0, { ...planned, cameraPresetId: "dolly-in" }), "9:16").camera).toEqual({ motion: "a slow push toward her hands", presetId: "dolly-in" });
  expect(sentSpec(shot("a", "p", 0, { ...planned, cameraPresetId: "orbit-left" }), "9:16").camera).toEqual({ motion: "orbit left", presetId: "orbit-left" });
});
