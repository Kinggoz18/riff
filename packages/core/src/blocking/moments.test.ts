import { describe, expect, it } from "vitest";
import { clipFor } from "./clips.js";
import { describeTimeline } from "./describe.js";
import { inlineSavedMoves, sceneSystem } from "./draft.js";
import { BUILTIN_LIBRARY, LATEST_LIBRARY, libraryCatalogue } from "./library.js";
import { lintScene } from "./lint.js";
import { measureClip } from "./measure.js";
import { partPoint, resolveMoments } from "./moments.js";
import { poseFigure, sampleRoot } from "./pose.js";
import { RIGS } from "./rig.js";
import { mirrorPose, moveClip, sceneLibrary } from "./moves.js";
import { reviseFrames } from "./revise.js";
import { canonicalSceneSpec, parseSceneSpec, SCENE_SPEC_VERSION, type SceneMoment, type SceneSpec, type SceneSubject } from "./spec.js";

const fig = (id: string, x: number, over: Partial<SceneSubject> = {}): SceneSubject => ({ id, label: id[0]!.toUpperCase() + id.slice(1), asset: "person", shape: "capsule", size: [0.5, 1.75, 0.3], color: id === "red" ? "#dd3333" : "#3366ff", keys: [{ t: 0, pos: [x, 0.875, 0], yaw: 0 }], ...over });
const ball: SceneSubject = { id: "ball", label: "Ball", asset: "ball", shape: "sphere", size: [0.22, 0.22, 0.22], color: "#ffcc00", keys: [{ t: 0, pos: [2.5, 0.11, 0.5], yaw: 0 }] };
const scene = (moments: SceneMoment[] | undefined, over: Partial<SceneSpec> = {}, library = LATEST_LIBRARY.version): SceneSpec => ({
  version: SCENE_SPEC_VERSION, library, aspect: "16:9", fps: 24, durationSec: 5, subjects: [fig("red", -3), fig("blue", 1), ball], cuts: [], notes: "",
  camera: { lens: 35, ease: "linear", keys: [{ t: 0, pos: [0, 1.6, 7], target: [0, 1, 0] }] }, ...(moments ? { moments } : {}), ...over,
});
const ok = (raw: unknown) => { const r = parseSceneSpec(raw); if (!r.ok) throw new Error(r.errors.join("; ")); return r.spec; };
const errs = (raw: unknown) => { const r = parseSceneSpec(raw); return r.ok ? "" : r.errors.join(" "); };

describe("moments and moves in the scene", () => {
  it("pulls a hips offset past one metre back to the bound instead of rejecting the scene (a fall)", () => {
    const falling = fig("blue", 1, { bones: [{ bone: "hips", keys: [{ t: 0, rot: [0, 0, 0], move: [0, 0, 0] }, { t: 2, rot: [-60, 0, 0], move: [0, -0.8, -1.6] }] }] });
    const s = ok(scene(undefined, { subjects: [fig("red", -3), falling] }));
    expect(s.subjects[1]!.bones![0]!.keys[1]!.move).toEqual([0, -0.8, -1]);
    expect(errs(scene(undefined, { subjects: [fig("red", -3), fig("blue", 1, { bones: [{ bone: "hips", keys: [{ t: 0, rot: [0, 0, 0], move: [0, "x", 0] }] }] } as never)] }))).toMatch(/move: must be three numbers/);
  });

  it("drops until from a strike or a collision instead of refusing the scene (a planner adds it to say how long a reaction lasts)", () => {
    const spec = ok(scene([{ t: 1, kind: "strike", from: "red", to: "blue", part: "chest", react: "stagger", until: 1.5 } as SceneMoment]));
    expect(spec.moments?.[0]).not.toHaveProperty("until");
    expect(spec.moments?.[0]).toMatchObject({ t: 1, kind: "strike", react: "stagger" });
  });

  it("parses moments and moves, and a scene without them keeps its exact form", () => {
    const plain = ok(scene(undefined));
    expect(canonicalSceneSpec(plain)).not.toMatch(/moments|moves/);
    const s = ok(scene([{ t: 1.5, kind: "strike", from: "red", to: "blue", move: "uppercut", react: "knockback", force: 0.9 }], { moves: [{ name: "uppercut", from: "punch", speed: 1.2, bones: [{ bone: "chest", keys: [{ t: 0, rot: [0, 0, 0] }, { t: 0.2, rot: [-10, 0, 0] }] }], kind: "attack", verb: "uppercuts" }] }));
    expect(s.moments).toHaveLength(1);
    expect(s.moves![0]).toMatchObject({ name: "uppercut", from: "punch", speed: 1.2, kind: "attack" });
    expect(ok({ ...scene(undefined), subjects: [fig("red", -3, { clips: [{ t: 0, clip: "auto" }] }), fig("blue", 1)] }).subjects[0]!.clips).toEqual([{ t: 0, clip: "auto" }]);
  });

  it("refuses moments and moves that cannot be played", () => {
    expect(errs(scene([{ t: 1, kind: "strike", from: "ball", to: "blue" }]))).toMatch(/must be a person figure/);
    expect(errs(scene([{ t: 1, kind: "strike", from: "red", to: "red" }]))).toMatch(/another stand-in/);
    expect(errs(scene([{ t: 1, kind: "pass", from: "red", to: "blue" }]))).toMatch(/single prop/);
    expect(errs(scene([{ t: 1, kind: "grab", from: "red", to: "blue", until: 0.5 }]))).toMatch(/later than t/);
    expect(errs(scene([{ t: 2, kind: "strike", from: "red", to: "blue" }, { t: 1, kind: "strike", from: "blue", to: "red" }]))).toMatch(/time order/);
    expect(errs(scene([{ t: 1, kind: "strike", from: "red", to: "blue", move: "moonwalk" }]))).toMatch(/not a clip or move/);
    expect(errs(scene(undefined, { moves: [{ name: "punch", from: "jab" }] }))).toMatch(/already a library clip/);
    expect(errs(scene(undefined, { moves: [{ name: "spin", from: "nothing" }] }))).toMatch(/not a library clip/);
    expect(errs(scene(undefined, { moves: [{ name: "spin" }] }))).toMatch(/period.*required|needs bone keys/);
    expect(errs(scene(undefined, { moves: [{ name: "half", from: "punch", trim: [0.3, 0.32] }] }))).toMatch(/at least 0.1 s/);
  });

  it("makes moves into clips: mirrored, trimmed, sped up and layered", () => {
    expect(mirrorPose({ bones: { upperArmR: [30, 10, 40], chest: [5, 20, 8] }, move: [0.1, 0, 0] })).toEqual({ bones: { upperArmL: [30, -10, 40], chest: [5, -20, -8] }, move: [-0.1, 0, 0] });
    const wave = clipFor("person", "wave")!;
    const m = moveClip({ name: "wave-left", from: "wave", mirror: true, speed: 2 }, BUILTIN_LIBRARY)!;
    expect(m.period).toBeCloseTo(wave.period / 2, 6);
    expect(m.pose(0.1)).toEqual(mirrorPose(wave.pose(0.2)));
    const keyed = moveClip({ name: "nod-twice", period: 1, bones: [{ bone: "head", keys: [{ t: 0, rot: [0, 0, 0] }, { t: 0.5, rot: [20, 0, 0] }, { t: 1, rot: [0, 0, 0] }] }] }, BUILTIN_LIBRARY)!;
    expect(keyed.pose(0.5).bones.head).toEqual([20, 0, 0]);
    const lib = sceneLibrary(scene(undefined, { moves: [{ name: "wave-left", from: "wave", mirror: true }] }), LATEST_LIBRARY);
    expect(clipFor("person", "wave-left", lib)?.verb).toBe(clipFor("person", "wave", LATEST_LIBRARY)!.verb);
  });

  it("measures when an attack lands, and carries pack measurements in the catalogue", () => {
    const punch = measureClip(clipFor("person", "punch")!)!;
    expect(punch.limb).toBe("handR");
    expect(punch.impact).toBeGreaterThan(0.1);
    expect(punch.impact).toBeLessThan(0.6);
    expect(measureClip(clipFor("person", "kick")!)!.limb).toMatch(/^foot/);
    expect(measureClip(clipFor("person", "wave")!)).toBeNull();
    const packPunch = clipFor("person", "punch", LATEST_LIBRARY)!;
    expect(packPunch.hit).toBeDefined();
    expect(libraryCatalogue()).toMatch(/attacks: [^;]*punch \d/);
  });
});

describe("the moment solver", () => {
  const strike = scene([{ t: 2, kind: "strike", from: "red", to: "blue", move: "punch", force: 0.9 }]);
  it("starts the move so its contact lands on the moment, and hands back to the figure's own motion after", () => {
    const before = JSON.stringify(strike);
    const r = resolveMoments(strike, LATEST_LIBRARY);
    expect(JSON.stringify(strike)).toBe(before);
    expect(resolveMoments(strike, LATEST_LIBRARY)).toBe(r);
    const hit = clipFor("person", "punch", LATEST_LIBRARY)!.hit!;
    const red = r.subjects[0]!;
    expect(red.clips![0]).toEqual({ t: Math.round((2 - hit.impact) * 1e4) / 1e4, clip: "punch" });
    expect(red.clips![1]!.clip).toBe("auto");
    expect(r.reports![0]).toMatchObject({ move: "punch", react: "knockback", early: false });
  });

  it("stands the attacker at the move's reach, lands the hand on the part and lets go", () => {
    const r = resolveMoments(strike, LATEST_LIBRARY);
    const hit = clipFor("person", "punch", LATEST_LIBRARY)!.hit!;
    const red = r.subjects[0]!;
    const blue = r.subjects[1]!;
    const start = 2 - hit.impact;
    const at = red.keys.find((k) => Math.abs(k.t - start) < 1e-3)!;
    const gap = Math.hypot(at.pos[0] - 1, at.pos[2]);
    expect(gap).toBeGreaterThan(hit.reach * 0.9);
    expect(gap).toBeLessThan(hit.reach + 0.3);
    const track = red.reach!.find((t) => t.limb === hit.limb)!;
    expect(track.keys.map((k) => [k.t, k.w])).toEqual([[1.88, 0], [2, 1], [2.15, 0]]);
    // It aims at a point on the body's surface facing the attacker, so the knuckles meet the target, not its centre.
    expect(Array.isArray(track.keys[1]!.to)).toBe(true);
    expect((track.keys[1]!.to as number[])[0]).toBeLessThan(1);
    expect(red.aims?.[0]?.subject).toBe("blue");
    expect(blue.aims?.[0]?.subject).toBe("red");
  });

  it("plays the reaction: clip, jolt, a push along the blow that stays, and a camera jolt for a big hit", () => {
    const r = resolveMoments(scene([{ t: 2, kind: "strike", from: "red", to: "blue", move: "punch", force: 0.9 }], { subjects: [fig("red", -3), fig("blue", 1, { keys: [{ t: 0, pos: [1, 0.875, 0], yaw: 0 }, { t: 4.5, pos: [1, 0.875, 0], yaw: 0 }] }), ball] }), LATEST_LIBRARY);
    const blue = r.subjects[1]!;
    expect(blue.clips?.[0]?.clip).toBe("knocked-back");
    expect(blue.jolts?.[0]).toMatchObject({ t: 2, force: 0.9 });
    expect(blue.jolts![0]!.dir[0]).toBeGreaterThan(0.9);
    const last = blue.keys[blue.keys.length - 1]!;
    expect(last.t).toBe(4.5);
    expect(last.pos[0]).toBeGreaterThan(1.5);
    expect(r.cameraJolts).toEqual([{ t: 2, force: 0.9 }]);
    const soft = resolveMoments(scene([{ t: 2, kind: "strike", from: "red", to: "blue", force: 0.2 }]), LATEST_LIBRARY);
    expect(soft.reports![0]!.react).toBe("flinch");
    expect(soft.cameraJolts).toBeUndefined();
  });

  it("dodges aim at where the target was, blocks start early, and the other limb mirrors the move", () => {
    const dodge = resolveMoments(scene([{ t: 2, kind: "strike", from: "red", to: "blue", react: "dodge" }]), LATEST_LIBRARY);
    const track = dodge.subjects[0]!.reach![0]!;
    expect(Array.isArray(track.keys[1]!.to)).toBe(true);
    expect(dodge.subjects[1]!.clips![0]!.t).toBeCloseTo(1.75, 4);
    const left = resolveMoments(scene([{ t: 2, kind: "strike", from: "red", to: "blue", move: "punch", limb: "handL" }]), LATEST_LIBRARY);
    expect(left.moves).toEqual([{ name: "punch-other", from: "punch", mirror: true }]);
    expect(left.subjects[0]!.clips![0]!.clip).toBe("punch-other");
    expect(left.subjects[0]!.reach![0]!.limb).toBe("handL");
  });

  it("throws and passes fly a prop between hands", () => {
    const pass = resolveMoments(scene([{ t: 1.5, kind: "pass", from: "red", to: "blue", prop: "ball", until: 2.1 }]), LATEST_LIBRARY);
    const b = pass.subjects[2]!;
    expect(b.hold).toBeUndefined();
    expect(b.holds).toEqual([{ subject: "red", hand: expect.stringMatching(/^hand/), to: 1.5 }, { subject: "blue", hand: "handR", from: 2.1 }]);
    expect(b.flights?.[0]).toMatchObject({ t0: 1.5, t1: 2.1, from: { subject: "red" } });
    const thrown = resolveMoments(scene([{ t: 1.5, kind: "throw", from: "red", to: "blue", prop: "ball", until: 1.9, part: "head" }]), LATEST_LIBRARY);
    const head = partPoint(thrown.subjects[1]!, "head", 1.9);
    expect(thrown.subjects[2]!.flights![0]!.to.map((v) => Math.round(v * 100))).toEqual(head.map((v) => Math.round(v * 100)));
    expect(thrown.subjects[1]!.jolts?.[0]?.t).toBe(1.9);
  });

  it("checks what cannot work and says it in words, and samples review frames at the contacts", () => {
    const rushed = scene([{ t: 0.1, kind: "strike", from: "red", to: "blue", move: "kick" }]);
    expect(lintScene(rushed).some((i) => i.level === "fix" && /more time/.test(i.message))).toBe(true);
    const far = scene([{ t: 1, kind: "strike", from: "red", to: "blue", move: "jab" }], { subjects: [fig("red", -3, { keys: [{ t: 0, pos: [-30, 0.875, 0], yaw: 0 }, { t: 0.5, pos: [-30, 0.875, 0], yaw: 0 }] }), fig("blue", 1), ball] });
    expect(lintScene(far).some((i) => i.level === "fix" && /m\/s/.test(i.message))).toBe(true);
    expect(lintScene(strike).filter((i) => i.level === "fix")).toEqual([]);
    expect(describeTimeline(strike)).toMatch(/At 2 s Red punches Blue, who is knocked back/);
    expect(reviseFrames(strike)).toEqual([44, 48, 54]);
    expect(reviseFrames({ durationSec: 4 })).toEqual([10, 35, 60, 86]);
  });
});

describe("the model's tools", () => {
  it("explains moments and moves, and lists saved moves", () => {
    const p = sceneSystem(LATEST_LIBRARY, [{ name: "spin-kick", from: "kick", speed: 1.4, verb: "spin kicks" }]);
    expect(p).toMatch(/exact instant of contact/);
    expect(p).toMatch(/"moments":/);
    expect(p).toMatch(/spin-kick \(spin kicks\)/);
  });
  it("copies a saved move the answer uses into the scene, and leaves its own moves alone", () => {
    const saved = [{ name: "spin-kick", from: "kick", speed: 1.4 }, { name: "unused", from: "wave" }];
    const raw = scene([{ t: 2, kind: "strike", from: "red", to: "blue", move: "spin-kick" }]);
    const out = inlineSavedMoves(raw, saved) as SceneSpec;
    expect(out.moves).toEqual([saved[0]]);
    expect(parseSceneSpec(out).ok).toBe(true);
    const own = { ...raw, moves: [{ name: "spin-kick", from: "kick", speed: 2 }] };
    expect((inlineSavedMoves(own, saved) as SceneSpec).moves).toEqual([{ name: "spin-kick", from: "kick", speed: 2 }]);
  });
});

describe("fight choreography stays physical", () => {
  const pillar: SceneSubject = { id: "pillar", label: "Pillar", shape: "cylinder", size: [0.5, 2.8, 0.5], color: "#777777", keys: [{ t: 0, pos: [6, 1.4, 0], yaw: 0 }] };
  const sampleAt = (s: SceneSubject, t: number) => { const ks = s.keys; let a = ks[0]!; for (const k of ks) if (k.t <= t) a = k; return a.pos; };

  it("an attacker stays where the blow landed instead of drifting back to its first mark", () => {
    const spec = ok(scene([{ t: 1, kind: "strike", from: "red", to: "blue", part: "head", force: 0.5 }], { subjects: [fig("red", -3, { keys: [{ t: 0, pos: [-3, 0.875, 0], yaw: 0 }, { t: 5, pos: [-3, 0.875, 0], yaw: 0 }] }), fig("blue", 1), ball] }));
    const red = resolveMoments(spec, LATEST_LIBRARY).subjects.find((s) => s.id === "red")!;
    const last = red.keys[red.keys.length - 1]!;
    expect(last.pos[0]).toBeGreaterThan(-1.5);
  });

  it("running into a pillar: the runner falls and then lies still, and the pillar never moves", () => {
    const spec = ok(scene([{ t: 2, kind: "collide", from: "blue", to: "pillar", react: "fall", force: 0.7 }], { subjects: [fig("red", -3), fig("blue", 5, { keys: [{ t: 0, pos: [5, 0.875, 0], yaw: 0 }, { t: 2, pos: [5.4, 0.875, 0], yaw: 0 }] }), pillar] }));
    const out = resolveMoments(spec, LATEST_LIBRARY);
    const blue = out.subjects.find((s) => s.id === "blue")!;
    const moved = out.subjects.find((s) => s.id === "pillar")!;
    expect(moved.keys.map((k) => k.pos)).toEqual(pillar.keys.map((k) => k.pos));
    const clips = (blue.clips ?? []).map((c) => c.clip);
    expect(clips).toContain("fall");
    expect(clips[clips.length - 1]).toBe("lying");
    expect(out.reports?.[0]?.react).toBe("fall");
  });

  it("a pillar placed out of reach moves to where the figure stumbles, instead of the figure flying across to it", () => {
    const far = { ...pillar, keys: [{ t: 0, pos: [9, 1.4, 0] as [number, number, number], yaw: 0 }] };
    const spec = ok(scene([{ t: 2, kind: "collide", from: "blue", to: "pillar", react: "fall" }], { subjects: [fig("red", -3), fig("blue", 1, { keys: [{ t: 0, pos: [1, 0.875, 0], yaw: 0 }, { t: 1.6, pos: [1.6, 0.875, 0], yaw: 0 }] }), far] }));
    const out = resolveMoments(spec, LATEST_LIBRARY);
    const moved = out.subjects.find((s) => s.id === "pillar")!;
    const blue = out.subjects.find((s) => s.id === "blue")!;
    expect(sampleAt(moved, 2)[0]).toBeLessThan(3);
    // The figure travels at most a stumble's pace into it.
    const before = blue.keys.filter((k) => k.t <= 2);
    const a = before[before.length - 2]!, b = before[before.length - 1]!;
    expect(Math.hypot(b.pos[0] - a.pos[0], b.pos[2] - a.pos[2]) / Math.max(0.05, b.t - a.t)).toBeLessThanOrEqual(2.6);
  });
});


describe("bodies touch the floor and props, never pass through them", () => {
  const pillar: SceneSubject = { id: "pillar", label: "Pillar", shape: "cylinder", size: [0.5, 2.8, 0.5], color: "#777777", keys: [{ t: 0, pos: [1.2, 1.4, 0], yaw: 0 }] };
  const posed = (spec: SceneSpec, id: string, t: number) => { const s = spec.subjects.find((x) => x.id === id)!; return poseFigure(spec, s, RIGS.person, t, sampleRoot(spec, s, t), 0, LATEST_LIBRARY); };

  it("a figure lowered under the floor is lifted onto it", () => {
    const spec = ok(scene(undefined, { subjects: [fig("red", 0, { keys: [{ t: 0, pos: [0, 0.4, 0], yaw: 0 }] }), fig("blue", 3), ball] }));
    const lowest = Math.min(...Object.values(posed(spec, "red", 1).skeleton).map((b) => b.pos[1]));
    expect(lowest).toBeGreaterThanOrEqual(0);
  });

  it("a figure standing in a pillar is pushed out of it", () => {
    const spec = ok(scene(undefined, { subjects: [fig("red", 1.3), fig("blue", -3), pillar] }));
    const sk = posed(spec, "red", 1).skeleton;
    const closest = Math.min(...Object.values(sk).filter((b) => b.pos[1] < 2.8).map((b) => Math.hypot(b.pos[0] - 1.2, b.pos[2])));
    expect(closest).toBeGreaterThanOrEqual(0.33);
  });

  it("built-in scenes keep their exact old motion", () => {
    const spec = ok(scene(undefined, { subjects: [fig("red", 1.3), fig("blue", -3), pillar] }, BUILTIN_LIBRARY.version));
    const s = spec.subjects.find((x) => x.id === "red")!;
    const pose = poseFigure(spec, s, RIGS.person, 1, sampleRoot(spec, s, 1), 0, BUILTIN_LIBRARY);
    expect(pose.origin[0]).toBeCloseTo(1.3, 5);
  });
});
