import { describe, expect, it } from "vitest";
import { takeChanges } from "./take-diff";
import type { JobView } from "./types";

const take = (payload: Record<string, unknown>): JobView => ({ id: "t", status: "succeeded", payload } as unknown as JobView);

describe("take changes", () => {
  it("says First take for the earliest", () => expect(takeChanges(undefined, take({}))).toBe("First take"));
  it("lists camera, model and the seed in plain words", () => {
    expect(takeChanges(take({ prompt: "a", cameraPresetId: "push-in", seed: 1 }), take({ prompt: "a", cameraPresetId: null, seed: 2 }))).toBe("Camera: push-in → none; seed");
    expect(takeChanges(take({ prompt: "a", model: "x" }), take({ prompt: "a", model: "y" }))).toBe("Model: x → y");
  });
  it("notices a prompt edit by the typed words, not the added ones", () => {
    expect(takeChanges(take({ prompt: "a, wide", userText: "a" }), take({ prompt: "a, close", userText: "a" }))).toBe("Same inputs");
    expect(takeChanges(take({ userText: "a" }), take({ userText: "b" }))).toBe("Prompt");
  });
});
