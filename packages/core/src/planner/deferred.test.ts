import { describe, expect, it } from "vitest";
import { sizeInWords } from "./coherence.js";
import { spatialFaults, spatialRepair } from "./spatial.js";
import { briefTitle } from "./templates.js";
import { SET_EDIT_LINE } from "./blocked-pictures.js";
import { compileShot } from "../harness/compile.js";
import type { PlannedShot } from "./parse.js";

const shot = (over: Partial<PlannedShot>): PlannedShot => ({ prompt: "x", durationSec: 4, cameraPreset: "static", mood: "", lighting: "", cut: "hard", references: [], ...over });

describe("a shoulder named by pronoun belongs to the person named before it", () => {
  const names = ["Marcus", "Diane"];
  const layout = [{ place: "", people: [{ name: "Marcus", side: "left" as const, by: "" }, { name: "Diane", side: "right" as const, by: "" }], props: [] }];
  const wide = shot({ prompt: "Wide shot of Marcus frame-left and Diane frame-right at the truck.", cast: names });
  const pointing = shot({ prompt: "Medium shot. Marcus stands frame-left in the foreground, with the back of his pointing hand and shoulder visible in lower frame-right foreground, Diane frame-right.", cast: names });
  it("is found, and put back on that person's own side", () => {
    const faults = spatialFaults([wide, pointing], { names, layout });
    expect(faults.filter((row) => row.kind === "shoulder")).toEqual([{ shot: 2, kind: "shoulder", problem: "Marcus's shoulder is at frame-right but Marcus stands frame-left." }]);
    const fixed = spatialRepair([wide, pointing], { names, layout });
    expect(fixed.shots[1]!.prompt).toContain("shoulder visible in lower frame-left foreground");
    expect(spatialFaults(fixed.shots, { names, layout }).filter((row) => row.kind === "shoulder")).toEqual([]);
  });
  it("leaves a shoulder on the right side, and one that belongs to nobody named, alone", () => {
    const fine = shot({ prompt: "Medium shot. Diane stands frame-right, her shoulder at the frame-right edge, Marcus frame-left.", cast: names });
    expect(spatialFaults([wide, fine], { names, layout }).filter((row) => row.kind === "shoulder")).toEqual([]);
    const nobody = shot({ prompt: "Medium shot of Marcus frame-left and Diane frame-right. A stranger passes, their shoulder at frame-left.", cast: names });
    expect(spatialRepair([wide, nobody], { names, layout }).shots[1]!.prompt).toBe(nobody.prompt);
  });
});

describe("the size a shot's words say by distance", () => {
  it("reads a face close to the camera or filling the frame as a close shot, after any size the words name", () => {
    expect(sizeInWords("The presenter leans in, face close to camera on the right side of frame.")).toBe("close");
    expect(sizeInWords("Her face fills the frame as she laughs.")).toBe("close");
    expect(sizeInWords("Close to the lens, his head tilts.")).toBe("close");
    expect(sizeInWords("Wide shot of the kitchen, her face close to the camera.")).toBe("wide");
    // An object near the lens says nothing about the size of the shot.
    expect(sizeInWords("She holds the bottle close to the lens.")).toBeNull();
    expect(sizeInWords("A man walks a dog.")).toBeNull();
    // The planner's own example opens a detail this way; following close on someone is not a size.
    expect(sizeInWords("Close on a green knitted glove lying on the wet slats.")).toBe("close");
    expect(sizeInWords("Two riders follow close on her heels through the market.")).toBeNull();
  });
});

describe("Photoreal follows the output", () => {
  it("a still carries the photographic cues and no motion blur; a clip keeps it", () => {
    const still = compileShot({ modelId: "bytedance/seedream-4.5", room: 800, userText: "A water bottle on a counter.", photoreal: true, still: true });
    expect(still.prompt).toMatch(/natural skin texture, available light, small imperfections/);
    expect(still.prompt).not.toMatch(/motion blur|footage/);
    expect(compileShot({ modelId: "kwaivgi/kling-v4.0", room: 800, userText: "A woman walks.", photoreal: true }).prompt).toMatch(/real motion blur/);
  });
});

describe("a set picture made from a composed one keeps products plain", () => {
  it("says no lettering, brands or logos on packaging, labels and signs", () => {
    expect(SET_EDIT_LINE).toMatch(/Packaging, labels and signs stay plain: no lettering, brands or logos on anything/);
  });
});

describe("a project's name from its brief ends on a whole phrase", () => {
  it("keeps a short first sentence whole", () => {
    expect(briefTitle("A dog finds a bone. Then loses it.")).toBe("A dog finds a bone");
    expect(briefTitle("[plan] A night shift in an empty hospital.")).toBe("A night shift in an empty hospital");
  });
  it("never ends on a joining word, an open quote or half a word", () => {
    expect(briefTitle('A breathless late-night infomercial for a water bottle that "remembers your feelings"')).toBe("A breathless late-night infomercial for a water bottle");
    for (const brief of ["Three coworkers argue over who moved the stapler and what it means for the future of the open-plan office", "An explainer about how tides work, and why the moon pulls the sea more than the sun does on most days", "A calm morning by the lake with a heron and the first light on the water and nothing else at all happening"]) {
      const title = briefTitle(brief);
      expect(title.length).toBeLessThanOrEqual(60);
      expect(brief.startsWith(title)).toBe(true);
      expect(brief[title.length]).toMatch(/[\s,;:]/);
      expect(title.split(" ").pop()).not.toMatch(/^(?:a|an|the|and|or|of|for|to|in|on|with|that|which|who|as|its|their)$/i);
      expect((title.match(/"/g) ?? []).length % 2).toBe(0);
    }
  });
  it("has something to say for a brief with one long word or none", () => {
    expect(briefTitle("Supercalifragilisticexpialidocious")).toBe("Supercalifragilisticexpialidocious");
    expect(briefTitle("   ")).toBe("");
  });
});
