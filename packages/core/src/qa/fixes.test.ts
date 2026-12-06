import { describe, expect, it } from "vitest";
import { expectedHeads, framingFinding, measureFix, pendingFixes, screenPoint } from "./fixes.js";
import { recipeScene } from "../blocking/recipes/index.js";

describe("the self-checking loop", () => {
  const scene = recipeScene("locked-off", { who: ["Mia"], durationSec: 4 })!;

  it("projects the layout camera's target to the middle of the picture, and a stand-in's head into it", () => {
    const target = scene.camera.keys[0]!.target as [number, number, number];
    const mid = screenPoint(scene, target, 0)!;
    expect(mid.x).toBeCloseTo(0.5, 5);
    expect(mid.y).toBeCloseTo(0.5, 5);
    const [head] = expectedHeads(scene, 1);
    expect(head!.label).toBe("Mia");
    expect(head!.y).toBeLessThan(0.5);
  });

  it("flags framing only when found faces sit far from where the layout puts each head", () => {
    const head = expectedHeads(scene, 1)[0]!;
    const near = [0.5, 1.5, 2.5, 3.5].map((t) => ({ t, faces: [{ x: head.x + 0.03, y: head.y }] }));
    expect(framingFinding(scene, near)).toBeNull();
    const far = [0.5, 1.5, 2.5, 3.5].map((t) => ({ t, faces: [{ x: 0.95, y: 0.9 }] }));
    expect(framingFinding(scene, far)).toMatchObject({ kind: "framing", who: "Mia" });
    // No face found says nothing: the person may face away.
    expect(framingFinding(scene, far.map((s) => ({ ...s, faces: [] })))).toBeNull();
  });

  it("gives one fix per failed check, none for dead time, and never the same fix twice", () => {
    expect(measureFix({ kind: "cuts", found: 0, planned: 1 }, { cuts: [2] })).toBe("Cut at 2.0 s, as planned, and nowhere else.");
    expect(measureFix({ kind: "cuts", found: 2, planned: 0 }, { cuts: [] })).toBe("One continuous take, with no cuts.");
    expect(measureFix({ kind: "still-tail", seconds: 1 }, { cuts: [] })).toBeNull();
    const findings = [{ kind: "cuts", found: 0, planned: 1 } as const, { kind: "blank", seconds: 0.4 } as const];
    expect(pendingFixes(findings, "A boat drifts.", { cuts: [2] })).toHaveLength(2);
    expect(pendingFixes(findings, "A boat drifts. Cut at 2.0 s, as planned, and nowhere else.", { cuts: [2] })).toEqual(["Keep the picture lit from the first frame to the last, with no black or blank frames."]);
  });
});
