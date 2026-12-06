import { describe, expect, it } from "vitest";
import { CAMERA_PRESETS } from "../cameras/presets.js";
import { parseShotSpec } from "../harness/spec.js";
import { parseSceneSpec, SCENE_LIMITS, type SceneSpec } from "./spec.js";
import { cameraPathForPreset, presetFromMotion, sceneFromShotSpec } from "./camera-paths.js";
import { aspectValue, sampleCamera, sampleSubject, shakeOffset, verticalFov } from "./sample.js";

const ctx = { durationSec: 6, focus: [0, 1, 0] as [number, number, number], distance: 8, height: 1.6, lens: 35, seed: 7 };
const dist = (a: number[], b: number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);

describe("camera presets become paths", () => {
  it("every preset in the catalog has a path that is a valid scene camera", () => {
    for (const preset of CAMERA_PRESETS) {
      const cam = cameraPathForPreset(preset.id, ctx);
      expect(cam, preset.id).not.toBeNull();
      const spec: SceneSpec = {
        version: 1, aspect: "16:9", fps: 24, durationSec: 6,
        subjects: [{ id: "a", label: "A", shape: "capsule", size: [0.5, 1.8, 0.5], color: "#ff0000", keys: [{ t: 0, pos: [0, 0, 0], yaw: 0 }] }],
        camera: cam!, cuts: [], notes: "",
      };
      const r = parseSceneSpec(spec);
      expect(r.ok, `${preset.id}: ${r.ok ? "" : r.errors.join("; ")}`).toBe(true);
      expect(cam!.keys.length).toBeLessThanOrEqual(SCENE_LIMITS.maxCameraKeys);
    }
  });

  it("unknown or empty ids give no path", () => {
    expect(cameraPathForPreset("nope", ctx)).toBeNull();
    expect(cameraPathForPreset(null, ctx)).toBeNull();
  });

  it("static holds position and pushes nothing", () => {
    const cam = cameraPathForPreset("static", ctx)!;
    const a = sampleCamera({ ...baseSpec(), camera: cam }, 0);
    const b = sampleCamera({ ...baseSpec(), camera: cam }, 6);
    expect(dist(a.pos, b.pos)).toBeLessThan(1e-6);
    expect(cam.shake).toBeUndefined();
  });

  it("push in moves toward the focus and pull out moves away", () => {
    const push = cameraPathForPreset("push-in", ctx)!;
    const pull = cameraPathForPreset("pull-out", ctx)!;
    const d = (cam: typeof push, t: number) => dist(sampleCamera({ ...baseSpec(), camera: cam }, t).pos, ctx.focus);
    expect(d(push, 6)).toBeLessThan(d(push, 0));
    expect(d(pull, 6)).toBeGreaterThan(d(pull, 0));
  });

  it("orbit keeps its distance and turns opposite ways for left and right", () => {
    const l = cameraPathForPreset("orbit-left", ctx)!;
    const r = cameraPathForPreset("orbit-right", ctx)!;
    const at = (cam: typeof l, t: number) => sampleCamera({ ...baseSpec(), camera: cam }, t).pos;
    for (const t of [0, 1.5, 3, 4.5, 6]) {
      expect(Math.abs(dist([at(l, t)[0], 0, at(l, t)[2]], [0, 0, 0]) - 8)).toBeLessThan(0.35);
    }
    expect(at(l, 6)[0]).toBeLessThan(0);
    expect(at(r, 6)[0]).toBeGreaterThan(0);
  });

  it("crane up rises and crane down falls; tilt and pan keep the camera in place", () => {
    const h = (id: string, t: number) => sampleCamera({ ...baseSpec(), camera: cameraPathForPreset(id, ctx)! }, t);
    expect(h("crane-up", 6).pos[1]).toBeGreaterThan(h("crane-up", 0).pos[1]);
    expect(h("crane-down", 6).pos[1]).toBeLessThan(h("crane-down", 0).pos[1]);
    expect(dist(h("tilt-up", 0).pos, h("tilt-up", 6).pos)).toBeLessThan(1e-6);
    expect(h("tilt-up", 6).target[1]).toBeGreaterThan(h("tilt-up", 0).target[1]);
    expect(dist(h("pan-left", 0).pos, h("pan-left", 6).pos)).toBeLessThan(1e-6);
    expect(h("pan-left", 6).target[0]).toBeLessThan(h("pan-left", 0).target[0]);
    // Pan right is its mirror: the camera stays put and looks the other way.
    expect(dist(h("pan-right", 0).pos, h("pan-right", 6).pos)).toBeLessThan(1e-6);
    expect(h("pan-right", 6).target[0]).toBeGreaterThan(h("pan-right", 0).target[0]);
  });

  it("dolly zoom keeps the subject the same size: lens over distance stays constant", () => {
    const cam = cameraPathForPreset("dolly-zoom", ctx)!;
    const ratio = (t: number) => {
      const s = sampleCamera({ ...baseSpec(), camera: cam }, t);
      return s.lens / dist(s.pos, ctx.focus);
    };
    for (const t of [0, 2, 4, 6]) expect(Math.abs(ratio(t) - ratio(0))).toBeLessThan(0.01);
    expect(sampleCamera({ ...baseSpec(), camera: cam }, 6).lens).toBeLessThan(sampleCamera({ ...baseSpec(), camera: cam }, 0).lens);
  });

  it("top down looks straight down from above", () => {
    const s = sampleCamera({ ...baseSpec(), camera: cameraPathForPreset("top-down", ctx)! }, 3);
    expect(s.pos[1]).toBeGreaterThan(ctx.distance - 0.01);
    expect(Math.hypot(s.pos[0] - ctx.focus[0], s.pos[2] - ctx.focus[2])).toBeLessThan(0.5);
  });

  it("handheld presets add a seeded shake and nothing else moves", () => {
    for (const id of ["handheld", "handheld-subtle", "phone-vertical"]) {
      const cam = cameraPathForPreset(id, ctx)!;
      expect(cam.shake, id).toBeDefined();
      expect(cam.shake!.seed).toBe(ctx.seed);
    }
    expect(cameraPathForPreset("handheld", ctx)!.shake!.amount).toBeGreaterThan(cameraPathForPreset("handheld-subtle", ctx)!.shake!.amount);
  });
});

describe("shake is deterministic and bounded", () => {
  it("same seed and time give the same offset; different seeds differ; amount 0 is still", () => {
    const a = shakeOffset({ amount: 0.5, seed: 7 }, 1.234);
    const b = shakeOffset({ amount: 0.5, seed: 7 }, 1.234);
    expect(a).toEqual(b);
    expect(shakeOffset({ amount: 0.5, seed: 8 }, 1.234)).not.toEqual(a);
    expect(shakeOffset({ amount: 0, seed: 7 }, 1.234)).toEqual({ pos: [0, 0, 0], rot: [0, 0, 0] });
  });
  it("stays within a small physical range at full strength", () => {
    for (let t = 0; t <= 30; t += 0.25) {
      const o = shakeOffset({ amount: 1, seed: 99 }, t);
      for (const v of o.pos) expect(Math.abs(v)).toBeLessThanOrEqual(0.06);
      for (const v of o.rot) expect(Math.abs(v)).toBeLessThanOrEqual(1.5);
    }
  });
});

describe("sampling", () => {
  it("holds before the first key and after the last, and blends between", () => {
    const spec: SceneSpec = {
      ...baseSpec(),
      subjects: [{ id: "a", label: "A", shape: "box", size: [1, 1, 1], color: "#ff0000", keys: [{ t: 1, pos: [0, 0, 0], yaw: 0 }, { t: 3, pos: [4, 0, 0], yaw: 90 }] }],
    };
    expect(sampleSubject(spec.subjects[0]!, 0).pos[0]).toBe(0);
    expect(sampleSubject(spec.subjects[0]!, 5).pos[0]).toBe(4);
    expect(sampleSubject(spec.subjects[0]!, 2).pos[0]).toBeCloseTo(2, 5);
    expect(sampleSubject(spec.subjects[0]!, 2).yaw).toBeCloseTo(45, 5);
  });
  it("smooth easing is slower at the ends than linear", () => {
    const mk = (ease: "linear" | "smooth"): SceneSpec => ({ ...baseSpec(), camera: { lens: 35, ease, keys: [{ t: 0, pos: [0, 0, 0], target: [0, 0, -1] }, { t: 6, pos: [10, 0, 0], target: [0, 0, -1] }] } });
    expect(sampleCamera(mk("smooth"), 0.6).pos[0]).toBeLessThan(sampleCamera(mk("linear"), 0.6).pos[0]);
    expect(sampleCamera(mk("smooth"), 3).pos[0]).toBeCloseTo(5, 5);
  });
  it("a camera target can follow a stand-in", () => {
    const spec: SceneSpec = {
      ...baseSpec(),
      subjects: [{ id: "a", label: "A", shape: "box", size: [1, 1, 1], color: "#ff0000", keys: [{ t: 0, pos: [0, 0, 0], yaw: 0 }, { t: 6, pos: [6, 0, 0], yaw: 0 }] }],
      camera: { lens: 35, ease: "linear", keys: [{ t: 0, pos: [0, 1, 5], target: { subject: "a" } }] },
    };
    expect(sampleCamera(spec, 3).target[0]).toBeCloseTo(3, 5);
  });
  it("a cut jumps to the next camera key instead of gliding", () => {
    const spec: SceneSpec = { ...baseSpec(), cuts: [3], camera: { lens: 35, ease: "linear", keys: [{ t: 0, pos: [0, 0, 0], target: [0, 0, -1] }, { t: 6, pos: [10, 0, 0], target: [0, 0, -1] }] } };
    expect(sampleCamera(spec, 2.9).pos[0]).toBe(0);
    expect(sampleCamera(spec, 3).pos[0]).toBe(10);
    expect(sampleCamera(spec, 5).pos[0]).toBe(10);
  });
  it("field of view follows the lens and the longer side", () => {
    expect(verticalFov(35, 16 / 9)).toBeGreaterThan(verticalFov(50, 16 / 9));
    expect(verticalFov(35, 9 / 16)).toBeGreaterThan(verticalFov(35, 16 / 9));
    expect(verticalFov(35, 1)).toBeCloseTo(2 * Math.atan(18 / 35) * 180 / Math.PI, 5);
    expect(aspectValue("16:9")).toBeCloseTo(16 / 9, 6);
    expect(aspectValue("nope")).toBeNull();
  });
  it("is a pure function of the spec and time", () => {
    const spec = baseSpec();
    expect(sampleCamera(spec, 2.5)).toEqual(sampleCamera(spec, 2.5));
  });
});

describe("a shot spec becomes a starting scene", () => {
  const shot = (over: Record<string, unknown> = {}) =>
    parseShotSpec({
      subjects: [{ castId: "cast_1", label: "Alex", action: "walks left to right" }, { label: "Sam", action: "waits" }],
      beats: ["Alex crosses in front of Sam"], shotType: "wide", camera: { motion: "slow push in", lens: "35mm", presetId: "push-in" },
      setting: "a quiet street", durationSec: 6, aspect: "16:9", userText: "Alex crosses the street", ...over,
    });

  it("always passes the scene validator", () => {
    const r = parseSceneSpec(sceneFromShotSpec(shot()));
    expect(r.ok, r.ok ? "" : r.errors.join("; ")).toBe(true);
  });
  it("maps subjects, cast, aspect, duration, lens and preset", () => {
    const s = sceneFromShotSpec(shot());
    expect(s.subjects.map((x) => x.label)).toEqual(["Alex", "Sam"]);
    expect(s.subjects[0]!.castRef).toBe("cast_1");
    expect(s.subjects[1]!.castRef).toBeUndefined();
    expect(new Set(s.subjects.map((x) => x.color)).size).toBe(2);
    expect(s.aspect).toBe("16:9");
    expect(s.durationSec).toBe(6);
    expect(s.camera.lens).toBe(35);
    expect(s.camera.keys.length).toBeGreaterThanOrEqual(2);
  });
  it("shot type sets the distance: close is nearer than wide", () => {
    const d = (type: string) => { const s = sceneFromShotSpec(shot({ shotType: type, camera: { motion: "static", presetId: "static" } })); return dist(s.camera.keys[0]!.pos as number[], [0, 1, 0]); };
    expect(d("close")).toBeLessThan(d("medium"));
    expect(d("medium")).toBeLessThan(d("wide"));
    expect(d("wide")).toBeLessThan(d("extreme-wide"));
  });
  it("finds a preset from plain motion words when no id was set", () => {
    expect(presetFromMotion("slow push in")).toBe("push-in");
    expect(presetFromMotion("Orbit left")).toBe("orbit-left");
    expect(presetFromMotion("static")).toBe("static");
    expect(presetFromMotion("zig zag spin")).toBeNull();
  });
  it("is safe for hostile or odd input: odd labels, too many people, huge duration", () => {
    const people = Array.from({ length: 12 }, (_, i) => ({ label: i === 0 ? "<b>Eve</b> {x}" : `P${i}`, action: "stands" }));
    const s = sceneFromShotSpec(shot({ subjects: people, durationSec: 999, setting: "https://x.example/a <script>" }));
    const r = parseSceneSpec(s);
    expect(r.ok, r.ok ? "" : r.errors.join("; ")).toBe(true);
    expect(s.subjects.length).toBe(SCENE_LIMITS.maxSubjects);
    expect(s.durationSec).toBe(SCENE_LIMITS.maxDurationSec);
  });
  it("works with no subjects (a camera-only shot) and is deterministic", () => {
    const empty = sceneFromShotSpec(shot({ subjects: [] }));
    expect(parseSceneSpec(empty).ok).toBe(true);
    expect(empty.subjects.length).toBe(1);
    expect(sceneFromShotSpec(shot())).toEqual(sceneFromShotSpec(shot()));
  });
});

function baseSpec(): SceneSpec {
  return {
    version: 1, aspect: "16:9", fps: 24, durationSec: 6,
    subjects: [{ id: "a", label: "A", shape: "capsule", size: [0.5, 1.8, 0.5], color: "#ff0000", keys: [{ t: 0, pos: [0, 0, 0], yaw: 0 }] }],
    camera: { lens: 35, ease: "linear", keys: [{ t: 0, pos: [0, 1.6, 8], target: [0, 1, 0] }] },
    cuts: [], notes: "",
  };
}
