import { beforeAll, describe, expect, it } from "vitest";
import {
  colourName, compileShot, sampleSubject, motionQuality, motionLint, parseSceneSpec, presetForScene, describeBeats, describeStandIns, keepContinuity, LATEST_LIBRARY, layoutCast, layoutPerformance, lintScene, MOTION_LINE, layoutClause, parseShotSpec, PERSON_RIG, poseFigure, resolveMoments, sampleCamera,
  sampleRoot, sceneContinuityLine, sceneDrawConfig, sceneLibrary, SCENE_SPEC_VERSION, type SceneMoment, type SceneSpec, type SceneSubject, type Vec3,
} from "@riff/core";
import { loadLayoutPacks } from "./packs.js";

/** A knockdown: a jab, a stagger, and a fall the draft put 0.8 s later, by a pillar. */
const person = (id: string, keys: SceneSubject["keys"], over: Partial<SceneSubject> = {}): SceneSubject => ({ id, label: id, asset: "person", shape: "capsule", size: [0.5, 1.75, 0.3], color: "#2a4a6a", facing: "keys", keys, ...over });
const pillar: SceneSubject = { id: "pillar", label: "Pillar", shape: "box", size: [0.6, 2.5, 0.6], color: "#555555", keys: [{ t: 0, pos: [3.2, 1.25, 0.2], yaw: 0 }] };
const knockdown = (): SceneSpec => ({
  version: SCENE_SPEC_VERSION, library: LATEST_LIBRARY.version, aspect: "16:9", fps: 24, durationSec: 4, cuts: [], notes: "",
  subjects: [
    person("f1", [{ t: 0, pos: [-1.5, 0.875, 0], yaw: 90 }, { t: 0.8, pos: [0.3, 0.875, 0], yaw: 90 }], { clips: [{ t: 0.8, clip: "jab" }, { t: 2.5, clip: "idle" }] }),
    person("f2", [{ t: 0, pos: [1, 0.875, 0], yaw: 270 }, { t: 1.2, pos: [2.5, 0.875, 0.2], yaw: 270 }, { t: 1.8, pos: [3, 0.875, 0.2], yaw: 270 }], { color: "#6a3a2a", clips: [{ t: 1.8, clip: "fall" }] }),
    pillar,
  ],
  camera: { lens: 35, ease: "smooth", keys: [{ t: 0, pos: [0.5, 2.5, 8], target: [0.5, 1.2, 0] }, { t: 4, pos: [0.5, 2.2, 6.5], target: [1.5, 1, 0] }] },
  moments: [{ t: 1.01, kind: "strike", from: "f1", to: "f2", move: "jab", limb: "handL", part: "head", react: "stagger", force: 0.7 }] as SceneMoment[],
});

// The renderer solves a scene once and poses every frame from it; the tests do the same, so foot contacts are found once.
const solved = new Map<string, ReturnType<typeof resolveMoments>>();
const skeletonAt = (spec: SceneSpec, id: string, t: number) => {
  const key = JSON.stringify(spec);
  const r = solved.get(key) ?? resolveMoments(spec, LATEST_LIBRARY);
  solved.set(key, r);
  const s = r.subjects.find((x) => x.id === id)!;
  return poseFigure(r, s, PERSON_RIG, t, sampleRoot(r, s, t), 0, sceneLibrary(r, LATEST_LIBRARY)).skeleton;
};
const times = (a: number, b: number, step = 1 / 24) => Array.from({ length: Math.floor((b - a) / step) + 1 }, (_, i) => a + i * step);

beforeAll(async () => { expect(await loadLayoutPacks()).toBe(true); });

describe("a knockdown plays as one movement", () => {
  it("runs the stagger straight into the fall, with no wait and no second fall", () => {
    const r = resolveMoments(knockdown(), LATEST_LIBRARY);
    const falls = (r.subjects[1]!.clips ?? []).filter((c) => c.clip === "fall");
    expect(falls).toHaveLength(1);
    expect(falls[0]!.t).toBeLessThan(1.01 + 0.5);
  });

  it("keeps the falling body on the floor and out of the pillar, and still once it is down", () => {
    let lowestInFall = Infinity;
    for (const t of times(1.3, 2.4)) {
      const sk = skeletonAt(knockdown(), "f2", t);
      const low = Math.min(...Object.values(sk).map((b) => b.pos[1]));
      lowestInFall = Math.min(lowestInFall, low);
      // The pack's fall clip throws the hips up; held to the floor, no frame leaves it.
      expect(low, `t=${t.toFixed(2)}`).toBeLessThan(0.2);
      for (const b of Object.values(sk)) expect(Math.max(Math.abs(b.pos[0] - 3.2), Math.abs(b.pos[2] - 0.2)), `t=${t.toFixed(2)}`).toBeGreaterThan(0.28);
    }
    // Once down it stays where it fell: no slide back to where its keys are.
    const a = skeletonAt(knockdown(), "f2", 2.6).hips!.pos;
    const b = skeletonAt(knockdown(), "f2", 3.9).hips!.pos;
    expect(Math.hypot(a[0] - b[0], a[2] - b[2])).toBeLessThan(0.1);
  });

  it("has the winner look at the body and step in, and keeps both in the picture", () => {
    const r = resolveMoments(knockdown(), LATEST_LIBRARY);
    const winner = r.subjects[0]!;
    expect(winner.reach?.some((x) => x.limb === "head-look")).toBe(true);
    expect(winner.keys[winner.keys.length - 1]!.t).toBeGreaterThan(2.5);
    const body = skeletonAt(knockdown(), "f2", 4).hips!.pos;
    const cam = sampleCamera(r, 4);
    const f: [number, number] = [cam.target[0] - cam.pos[0], cam.target[2] - cam.pos[2]];
    const d: [number, number] = [body[0] - cam.pos[0], body[2] - cam.pos[2]];
    const angle = Math.abs(Math.atan2(f[0] * d[1] - f[1] * d[0], f[0] * d[0] + f[1] * d[1])) * 180 / Math.PI;
    expect(angle).toBeLessThan(20);
    expect(r.camera.shake?.amount).toBeGreaterThan(0);
  });
});

describe("movement that reads as people, not a game", () => {
  const speedAt = (spec: SceneSpec, id: string, t: number) => {
    const r = resolveMoments(spec, LATEST_LIBRARY);
    const s = r.subjects.find((x) => x.id === id)!;
    const a = sampleRoot(r, s, t), b = sampleRoot(r, s, t + 0.04);
    return Math.hypot(b.pos[0] - a.pos[0], b.pos[2] - a.pos[2]) / 0.04;
  };

  it("slows into a mark instead of stopping dead from a run", () => {
    const r = resolveMoments(knockdown(), LATEST_LIBRARY);
    const start = r.reports![0]!.start!;
    // A take of this scene went from 3.56 m/s to 0 in one frame as the jab began.
    expect(speedAt(knockdown(), "f1", start - 0.08)).toBeLessThan(1.2);
    expect(speedAt(knockdown(), "f1", 0.3)).toBeGreaterThan(2.5);
  });

  it("faces the way it walks, so a path that turns never crabs sideways", () => {
    const r = resolveMoments(knockdown(), LATEST_LIBRARY);
    const w = r.subjects[0]!;
    for (const t of times(2.2, 3.3, 0.1)) {
      const a = sampleRoot(r, w, t), b = sampleRoot(r, w, t + 0.05);
      if (Math.hypot(b.pos[0] - a.pos[0], b.pos[2] - a.pos[2]) / 0.05 < 0.8) continue;
      const travel = Math.atan2(b.pos[0] - a.pos[0], b.pos[2] - a.pos[2]) * 180 / Math.PI;
      const diff = Math.abs(((((travel - a.yaw) % 360) + 540) % 360) - 180);
      expect(diff, `t=${t.toFixed(1)}`).toBeLessThan(20);
    }
  });

  it("does not let the target back away before the blow lands", () => {
    const r = resolveMoments(knockdown(), LATEST_LIBRARY);
    const b = r.subjects[1]!;
    const at = (t: number) => sampleRoot(r, b, t).pos;
    expect(Math.hypot(at(1.0)[0] - at(0.45)[0], at(1.0)[2] - at(0.45)[2])).toBeLessThan(0.05);
  });

  it("topples rather than glides, and lands on the camera's side of the pillar", () => {
    let fastest = 0;
    for (const t of times(1.3, 2.4, 1 / 24)) {
      const a = skeletonAt(knockdown(), "f2", t).hips!.pos, b = skeletonAt(knockdown(), "f2", t + 1 / 24).hips!.pos;
      if (a[1] > 0.7) fastest = Math.max(fastest, Math.hypot(b[0] - a[0], b[2] - a[2]) * 24);
    }
    // Still up on its legs, the body moves at stagger pace; the clip's 4 m/s glide is gone.
    expect(fastest).toBeLessThan(3);
    const down = skeletonAt(knockdown(), "f2", 3.5).hips!.pos;
    expect(down[2]).toBeGreaterThan(0.2 + 0.3);
  });

  it("gives one blow one impact: the fall that follows has no jolt or camera kick of its own", () => {
    const r = resolveMoments(knockdown(), LATEST_LIBRARY);
    expect(r.subjects[1]!.jolts).toHaveLength(1);
    expect(r.cameraJolts).toHaveLength(1);
  });

  it("fits a camera preset to the whole action, on the side asked for", () => {
    const cam = presetForScene(knockdown(), "orbit-right", { azimuth: -65, height: 1.4, lens: 35 })!;
    const first = cam.keys[0]!;
    const target = first.target as Vec3;
    const side = Math.atan2(first.pos[0] - target[0], first.pos[2] - target[2]) * 180 / Math.PI;
    expect(Math.abs(side - -65)).toBeLessThan(1);
    expect(first.pos[1]).toBe(1.4);
    // Aimed between where the fight starts and where it ends, not at the opening marks only.
    expect(target[0]).toBeGreaterThan(0.5);
    // Without an azimuth it stays on the side the scene's camera is on.
    const kept = presetForScene(knockdown(), "push-in")!;
    expect(kept.keys[0]!.pos[2]).toBeGreaterThan(3);
  });

  it("names every contact and says there are no others, kept when the prompt is tight", () => {
    const beats = describeBeats(knockdown());
    expect(beats).toMatch(/At 1 s f1 jabs f2, who staggers back and goes down/);
    expect(beats).toMatch(/That is the only contact; add no others\./);
    const r = compileShot({ userText: "Two men exchange punches in a garage.", spec: parseShotSpec({}), modelId: "minimax/h3-max/3d-to-video", hasLayoutGuide: true, layoutSubjects: describeStandIns({ ...knockdown(), notes: "" }), layoutBeats: beats, layoutTimeline: "Timeline: " + "x".repeat(300), layoutCast: layoutCast(knockdown()), room: 900 });
    expect(r.prompt).toMatch(/That is the only contact/);
    expect(r.prompt).toMatch(/Stand-ins: /);
  });
});

describe("people meeting, and a camera that spirals in on them", () => {
  const runner = (id: string, x: number, size: Vec3 = [0.5, 1.75, 0.3]): SceneSubject => person(id, [{ t: 0, pos: [x, size[1] / 2, 0], yaw: x < 0 ? 90 : 270 }, { t: 2.8, pos: [Math.sign(x) * 0.2, size[1] / 2, 0], yaw: x < 0 ? 90 : 270 }], { size, facing: "travel" });
  const meeting = (kind: "embrace" | "clash"): SceneSpec => ({
    version: SCENE_SPEC_VERSION, library: LATEST_LIBRARY.version, aspect: "16:9", fps: 24, durationSec: 5, cuts: [], notes: "",
    subjects: [runner("a", -7), runner("b", 7, kind === "embrace" ? [0.45, 1.66, 0.28] : [0.5, 1.75, 0.3])],
    camera: { lens: 28, ease: "smooth", keys: [{ t: 0, pos: [-9, 1.7, 0.6], target: [0, 1.2, 0] }], move: { kind: "spiral-in", from: "a", turns: 0.75, zoom: 45 } },
    moments: [{ t: 2.8, kind, from: "a", to: "b", ...(kind === "clash" ? { limb: "handR" as const, force: 0.7 } : {}) }],
  });

  it("reads the new moments and the camera move from a draft", () => {
    for (const kind of ["embrace", "clash"] as const) {
      const parsed = parseSceneSpec(meeting(kind));
      expect(parsed.ok, kind).toBe(true);
      if (parsed.ok) expect(parsed.spec.camera.move).toEqual({ kind: "spiral-in", from: "a", turns: 0.75, zoom: 45 });
    }
    expect(parseSceneSpec({ ...meeting("embrace"), camera: { ...meeting("embrace").camera, move: { kind: "spiral-in", from: "nobody" } } }).ok).toBe(false);
  });

  it("hugs: they meet halfway chest to chest and each one's hands are behind the other's back", () => {
    const sa = skeletonAt(meeting("embrace"), "a", 3.6);
    const sb = skeletonAt(meeting("embrace"), "b", 3.6);
    expect(Math.hypot(sa.hips!.pos[0] - sb.hips!.pos[0], sa.hips!.pos[2] - sb.hips!.pos[2])).toBeLessThan(0.45);
    // a stands on the -x side, so its hands round b's back are past b's centre (+x).
    for (const h of [sa.handL!, sa.handR!]) expect(h.pos[0]).toBeGreaterThan(sb.hips!.pos[0] - 0.05);
    for (const h of [sb.handL!, sb.handR!]) expect(h.pos[0]).toBeLessThan(sa.hips!.pos[0] + 0.05);
    expect(describeBeats(meeting("embrace"))).toMatch(/At 2.8 s a and b meet and hug/);
    // A hug is touch without a hit: no recoil words.
    expect(layoutPerformance(layoutCast(meeting("embrace")))).toBe(MOTION_LINE);
  });

  it("clashes: the two hands meet a hand's width apart at the instant, then come away, with one camera kick", () => {
    const gap = (t: number) => { const a = skeletonAt(meeting("clash"), "a", t).handR!.pos, b = skeletonAt(meeting("clash"), "b", t).handL!.pos; return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]); };
    expect(gap(2.8)).toBeLessThan(0.2);
    expect(gap(2.4)).toBeGreaterThan(0.5);
    expect(gap(3.2)).toBeGreaterThan(0.4);
    expect(resolveMoments(meeting("clash"), LATEST_LIBRARY).cameraJolts).toHaveLength(1);
  });

  it("spirals in: starts behind the first person, never comes within a metre of anyone, and is side on at the contact", () => {
    for (const kind of ["embrace", "clash"] as const) {
      const r = resolveMoments(meeting(kind), LATEST_LIBRARY);
      expect(r.camera.move, kind).toBeUndefined();
      const a = r.subjects[0]!, b = r.subjects[1]!;
      const c0 = sampleCamera(r, 0).pos, a0 = sampleRoot(r, a, 0).pos;
      expect(c0[0], kind).toBeLessThan(a0[0]);
      for (const t of times(0, 5, 0.1)) {
        const cam = sampleCamera(r, t).pos;
        for (const s of [a, b]) { const p = sampleRoot(r, s, t).pos; expect(Math.hypot(cam[0] - p[0], cam[2] - p[2]), `${kind} t=${t.toFixed(1)}`).toBeGreaterThan(1); }
      }
      const cam = sampleCamera(r, 2.8);
      const view: [number, number] = [cam.target[0] - cam.pos[0], cam.target[2] - cam.pos[2]];
      // The line between them runs along x; side on means looking along z.
      expect(Math.abs(view[0]) / Math.hypot(view[0], view[1]), kind).toBeLessThan(0.35);
    }
  });

  it("drops a hit reaction the draft added next to a moment, so nothing flinches at nothing", () => {
    const spec = knockdown();
    spec.subjects[1] = { ...spec.subjects[1]!, clips: [...(spec.subjects[1]!.clips ?? []), { t: 2.2, clip: "flinch" }] };
    const r = resolveMoments(spec, LATEST_LIBRARY);
    expect((r.subjects[1]!.clips ?? []).some((c) => c.clip === "flinch")).toBe(false);
  });
});

describe("naturalness, measured", () => {
  const runner = (id: string, x: number): SceneSubject => person(id, [{ t: 0, pos: [x, 0.875, 0], yaw: x < 0 ? 90 : 270 }, { t: 2.8, pos: [Math.sign(x) * 0.2, 0.875, 0], yaw: x < 0 ? 90 : 270 }], { facing: "travel" });
  const hug = (): SceneSpec => ({
    version: SCENE_SPEC_VERSION, library: LATEST_LIBRARY.version, aspect: "16:9", fps: 24, durationSec: 5, cuts: [], notes: "",
    subjects: [runner("a", -7), runner("b", 7)],
    camera: { lens: 28, ease: "smooth", keys: [{ t: 0, pos: [-9, 1.7, 0.6], target: [0, 1.2, 0] }] },
    moments: [{ t: 2.8, kind: "embrace", from: "a", to: "b" }],
  });

  // Baselines before the gait work: feet sliding on 43% of floor frames in the hug and 59% for the knockdown's
  // attacker, worst slide 23.5 m/s, worst snap 182 and 134 times the typical change. These gates hold the gains.
  it("keeps feet planted and changes of action smooth in a running hug", () => {
    for (const q of motionQuality(hug())) {
      expect(q.slide, q.id).toBeLessThan(0.12);
      // The worst single frame is a foot coming off its spot; holding feet through the whole contact raised it a little.
      expect(q.worstSlide, q.id).toBeLessThan(6);
      expect(q.snap, q.id).toBeLessThan(40);
    }
  });

  it("keeps the knockdown's attacker planted and his run-to-jab change smooth", () => {
    const f1 = motionQuality(knockdown()).find((q) => q.id === "f1")!;
    expect(f1.slide).toBeLessThan(0.12);
    expect(f1.worstSlide).toBeLessThan(6);
    expect(f1.snap).toBeLessThan(50);
  });

  it("brings a run to a stop without a snap: no one-frame swap from run to walk, no body popping up", () => {
    // Before the gait work: the attacker's run-to-jab stop snapped at about 60 times his typical motion, as the run share
    // fell from 96% to 10% in one frame and the hips rose 14 cm in one frame.
    const r = resolveMoments(knockdown(), LATEST_LIBRARY);
    const s = r.subjects[0]!;
    const lib = sceneLibrary(r, LATEST_LIBRARY);
    const dt = 1 / 24;
    const frames = Array.from({ length: 41 }, (_, i) => poseFigure(r, s, PERSON_RIG, i * dt, sampleRoot(r, s, i * dt), 0, lib).skeleton);
    let worstHip = 0;
    for (let i = 14; i <= 24; i += 1) worstHip = Math.max(worstHip, Math.abs(frames[i]!.hips!.pos[1] - frames[i - 1]!.hips!.pos[1]));
    expect(worstHip).toBeLessThan(0.07);
    // A jump stands out from the steps either side of it (the old swap moved the foot 52 cm in one frame between two small
    // ones); a fast swing does not.
    const step = (i: number) => Math.hypot(frames[i]!.footR!.pos[0] - frames[i - 1]!.footR!.pos[0], frames[i]!.footR!.pos[2] - frames[i - 1]!.footR!.pos[2]);
    for (let i = 14; i <= 24; i += 1) {
      const around = Math.max(step(i - 1), step(i + 1), 0.05);
      expect(step(i), `frame ${i}`).toBeLessThan(around * 2.5);
    }
  });

  it("knocks a man down without a spin, a jump or a snap", () => {
    // Before the gait work: the stagger spun him 124 degrees and back in a third of a second (facing blended the long way
    // round), a flung arm meeting the pillar shoved his whole body 45 cm in one frame, a slow backwards walk flipped his legs half
    // a stride at the halt, and his worst snap was 97 times his typical motion.
    const r = resolveMoments(knockdown(), LATEST_LIBRARY);
    const s = r.subjects[1]!;
    const lib = sceneLibrary(r, LATEST_LIBRARY);
    const dt = 1 / 24;
    let turn = 0;
    let jump = 0;
    let prev = poseFigure(r, s, PERSON_RIG, 0, sampleRoot(r, s, 0), 0, lib).skeleton;
    for (let i = 1; i <= 96; i += 1) {
      const a = sampleRoot(r, s, (i - 1) * dt).yaw, b = sampleRoot(r, s, i * dt).yaw;
      turn = Math.max(turn, Math.abs(((((b - a) % 360) + 540) % 360) - 180));
      const sk = poseFigure(r, s, PERSON_RIG, i * dt, sampleRoot(r, s, i * dt), 0, lib).skeleton;
      jump = Math.max(jump, Math.hypot(sk.hips!.pos[0] - prev.hips!.pos[0], sk.hips!.pos[2] - prev.hips!.pos[2]));
      prev = sk;
    }
    expect(turn).toBeLessThan(25);
    expect(jump).toBeLessThan(0.2);
    expect(motionQuality(knockdown()).find((q) => q.id === "f2")!.snap).toBeLessThan(35);
  });

  it("turns facing the short way round between marks written in different ranges", () => {
    const s = person("p", [{ t: 0, pos: [0, 0.875, 0], yaw: 270 }, { t: 1, pos: [0, 0.875, 0], yaw: -123 }]);
    const mid = sampleSubject(s, 0.5).yaw;
    expect(((mid % 360) + 360) % 360).toBeGreaterThan(237);
    expect(((mid % 360) + 360) % 360).toBeLessThan(270);
  });

  it("locking feet cuts the sliding it measures to a fraction", () => {
    const on = motionQuality(hug())[0]!;
    const off = motionQuality(hug(), undefined, { lockFeet: false })[0]!;
    expect(on.slide).toBeLessThan(off.slide * 0.3);
  });

  it("runs with a jogger's knees, not a knee strike at every step", () => {
    // Before the gait work: at 2.5 m/s the thigh lifted 77 degrees and the knee folded to 60 (a knee strike), and a walk
    // lifted the thigh 54 degrees. People: jog about 45 to 55 and 80; walk about 30.
    const angle = (a: Vec3, b: Vec3, c: Vec3) => { const u = [a[0] - b[0], a[1] - b[1], a[2] - b[2]], v = [c[0] - b[0], c[1] - b[1], c[2] - b[2]]; return (Math.acos(Math.max(-1, Math.min(1, (u[0]! * v[0]! + u[1]! * v[1]! + u[2]! * v[2]!) / (Math.hypot(...u) * Math.hypot(...v))))) * 180) / Math.PI; };
    for (const [v, thighMax, kneeMin] of [[1.2, 42, 100], [2.5, 58, 82]] as const) {
      const spec: SceneSpec = {
        version: SCENE_SPEC_VERSION, library: LATEST_LIBRARY.version, aspect: "16:9", fps: 24, durationSec: 4, cuts: [], notes: "",
        subjects: [person("r", [{ t: 0, pos: [-v * 2, 0.875, 0], yaw: 90 }, { t: 4, pos: [v * 2, 0.875, 0], yaw: 90 }], { facing: "travel" })],
        camera: { lens: 35, ease: "linear", keys: [{ t: 0, pos: [0, 1.5, 10], target: [0, 1, 0] }] },
      };
      let thigh = 0, knee = 180;
      for (let i = 24; i <= 72; i += 1) {
        const sk = skeletonAt(spec, "r", i / 24);
        for (const side of ["L", "R"] as const) {
          const hip = sk[`upperLeg${side}`]!.pos, k = sk[`lowerLeg${side}`]!.pos, foot = sk[`foot${side}`]!.pos;
          thigh = Math.max(thigh, angle([hip[0], hip[1] - 1, hip[2]], hip, k));
          knee = Math.min(knee, angle(hip, k, foot));
        }
      }
      expect(thigh, `${v} m/s thigh`).toBeLessThan(thighMax);
      expect(knee, `${v} m/s knee`).toBeGreaterThan(kneeMin);
    }
  });

  it("walks, runs and sprints at a steady pace with planted feet and no snaps", () => {
    for (const v of [1.2, 2.5, 4.5]) {
      const spec: SceneSpec = {
        version: SCENE_SPEC_VERSION, library: LATEST_LIBRARY.version, aspect: "16:9", fps: 24, durationSec: 4, cuts: [], notes: "",
        subjects: [person("r", [{ t: 0, pos: [-v * 2, 0.875, 0], yaw: 90 }, { t: 4, pos: [v * 2, 0.875, 0], yaw: 90 }], { facing: "travel" })],
        camera: { lens: 35, ease: "linear", keys: [{ t: 0, pos: [0, 1.5, 10], target: [0, 1, 0] }] },
      };
      const q = motionQuality(spec)[0]!;
      // Before the gait work: 43%, 61% and 99% of floor frames sliding.
      expect(q.slide, `${v} m/s`).toBeLessThan(0.25);
      expect(q.snap, `${v} m/s`).toBeLessThan(25);
    }
  });
});

describe("raised floors and seats", () => {
  const stairs: SceneSubject = { id: "s", label: "Stairs", asset: "stairs", shape: "box", size: [1.2, 2, 3.4], color: "#888888", keys: [{ t: 0, pos: [0, 1, 0], yaw: 0 }] };
  const down = (): SceneSpec => ({
    version: SCENE_SPEC_VERSION, library: LATEST_LIBRARY.version, aspect: "16:9", fps: 24, durationSec: 3, cuts: [], notes: "",
    subjects: [stairs, person("runner", [{ t: 0, pos: [0, 2.875, -1.6], yaw: 0 }, { t: 2.5, pos: [0, 0.875, 1.6], yaw: 0 }], { facing: "travel" })],
    camera: { lens: 28, ease: "linear", keys: [{ t: 0, pos: [-5, 2.5, 5], target: [0, 1, 0] }] },
  });
  const stepTop = (z: number) => (z > 1.7 || z < -1.7 ? 0 : Math.min(12, Math.floor((1.7 - z) / (3.4 / 12)) + 1) * (2 / 12));

  it("keeps a runner's feet mostly planted going down a zig-zag flight", () => {
    // Before the gait work: 80% of floor frames sliding; a backwards step count on a figure that faces its travel briefly
    // took it to 61%.
    const q = motionQuality(down())[0]!;
    expect(q.slide).toBeLessThan(0.5);
    expect(q.worstSlide).toBeLessThan(6);
  });

  it("walks down a flight on its steps, never through them or above them", () => {
    for (const t of times(0.3, 2.2, 0.1)) {
      const sk = skeletonAt(down(), "runner", t);
      const feet = [sk.footL!.pos, sk.footR!.pos];
      const gaps = feet.map((p) => p[1] - stepTop(p[2]));
      expect(Math.min(...gaps), `t=${t.toFixed(1)}`).toBeGreaterThan(-0.03);
      expect(Math.min(...gaps), `t=${t.toFixed(1)}`).toBeLessThan(0.2);
    }
    expect(lintScene(down()).filter((i) => /pass through/.test(i.message))).toHaveLength(0);
  });

  it("draws a car see-through with someone in the seat, and says it is solid", () => {
    const car: SceneSubject = { id: "car", label: "Car", asset: "sedan", shape: "box", size: [1.8, 1.45, 4.6], color: "#556677", keys: [{ t: 0, pos: [0, 0.725, 0], yaw: 0 }] };
    const spec: SceneSpec = {
      version: SCENE_SPEC_VERSION, library: LATEST_LIBRARY.version, aspect: "16:9", fps: 24, durationSec: 3, cuts: [], notes: "",
      subjects: [car, person("man", [{ t: 0, pos: [0.38, 0.875, 0.1], yaw: 0 }], { clips: [{ t: 0, clip: "seated" }] })],
      camera: { lens: 35, ease: "linear", keys: [{ t: 0, pos: [4, 1.6, 3], target: [0.4, 1, 0] }] },
    };
    expect(sceneDrawConfig(spec, 640, 360).drawables[0]!.see).toBeLessThan(1);
    expect(sceneDrawConfig({ ...spec, subjects: [car] }, 640, 360).drawables[0]!.see).toBeUndefined();
    expect(describeStandIns(spec)).toMatch(/see-through only so the person inside shows/);
    // Seated from the first frame: the head is never above the roof.
    expect(skeletonAt(spec, "man", 0).head!.pos[1]).toBeLessThan(1.45);
  });
});

describe("the words for the video model", () => {
  it("says how people move only when there are people, and hits only when they touch", () => {
    // One general motion line for every scene with people, whatever happens in it; none for a scene of things only.
    expect(layoutPerformance(layoutCast({ subjects: [pillar], moments: [] }))).toBe("");
    expect(layoutPerformance(layoutCast(knockdown()))).toBe(MOTION_LINE);
    expect(layoutPerformance("people")).toBe(MOTION_LINE);
    expect(MOTION_LINE).toMatch(/the figures mark only where and when people move, not how/);
    expect(MOTION_LINE.length).toBeLessThan(320);
  });

  it("never drops the motion line, even when the stand-ins and contacts fill the room", () => {
    // A knockdown take lost the movement line to a 1,000-character cap that H3 never had.
    const r = compileShot({ userText: "Two men exchange punches in a dimly lit parking garage, one stumbles backward, trips over a concrete pillar, and crashes to the ground with a heavy thud. The victor stands over him, breathing heavily, as the defeated man lies motionless.", spec: parseShotSpec({}), modelId: "minimax/h3-max/3d-to-video", hasLayoutGuide: true, layoutSubjects: describeStandIns({ ...knockdown(), notes: "" }), layoutBeats: describeBeats(knockdown()), layoutTimeline: "Timeline: " + "x".repeat(300), layoutNotes: "y".repeat(300), layoutCast: layoutCast(knockdown()), room: 900 });
    expect(r.prompt).toContain(MOTION_LINE);
    expect(r.prompt).toMatch(/Stand-ins: /);
  });

  it("does not ask for real materials when a stylized look is chosen", () => {
    expect(layoutClause(undefined)).toMatch(/with real materials and natural light/);
    expect(layoutClause(undefined, true)).toMatch(/rendered in the chosen style/);
    expect(layoutClause(undefined, true)).not.toMatch(/real materials/);
  });

  it("keeps who each stand-in is when the words run short, and drops the timeline first", () => {
    const base = { userText: "Two men fight in a garage.", spec: parseShotSpec({}), modelId: "minimax/h3-max/3d-to-video", hasLayoutGuide: true as const, layoutSubjects: describeStandIns(knockdown()), layoutTimeline: "Timeline: " + "x".repeat(300), layoutCast: layoutCast(knockdown()) };
    const roomy = compileShot({ ...base, room: 2000 });
    expect(roomy.prompt).toMatch(/Stand-ins: /);
    expect(roomy.prompt).toMatch(/Performance: the figures mark only/);
    const tight = compileShot({ ...base, room: 900 });
    expect(tight.prompt).toMatch(/Stand-ins: /);
    expect(tight.prompt).toMatch(/Performance: the figures mark only/);
    expect(tight.prompt).not.toMatch(/Timeline: /);
  });

  it("puts back a line that fits once a longer one is dropped, and drops the layout's notes before the people", () => {
    // Long scene notes made the stand-ins line too long, and the performance line had already gone.
    const notes = "Two men exchange punches in a dimly lit parking garage. Fighter One jabs Fighter Two, who stumbles backward, trips near a concrete pillar, and crashes to the ground with a heavy thud. The victor stands over him, breathing heavily, as the defeated man lies motionless.";
    const r = compileShot({ userText: "Two men fight in a garage.", spec: parseShotSpec({}), modelId: "minimax/h3-max/3d-to-video", hasLayoutGuide: true, layoutSubjects: describeStandIns({ ...knockdown(), notes: "" }), layoutNotes: notes, layoutTimeline: "Timeline: " + "x".repeat(300), layoutCast: layoutCast(knockdown()), room: 750 });
    expect(r.prompt).toMatch(/Stand-ins: /);
    expect(r.prompt).toMatch(/Performance: the figures mark only/);
    expect(r.prompt).not.toMatch(/crashes to the ground/);
  });
});

describe("colour words", () => {
  it("names greys as grey and dark colours by their hue, so two stand-ins never share a word by mistake", () => {
    expect(colourName("#555555")).toBe("grey");
    expect(colourName("#2a4a6a")).toBe("blue");
    expect(colourName("#6a3a2a")).toBe("brown");
    expect(colourName("#111111")).toBe("black");
    expect(colourName("#f2f2f2")).toBe("white");
  });
});

describe("continuity between Planner layouts", () => {
  const next = (): SceneSpec => ({
    version: SCENE_SPEC_VERSION, library: LATEST_LIBRARY.version, aspect: "16:9", fps: 24, durationSec: 3, cuts: [], notes: "",
    subjects: [person("f1", [{ t: 0, pos: [0, 0.875, 0], yaw: 0 }], { color: "#00ff00" }), person("f2", [{ t: 0, pos: [1, 0.875, 0], yaw: 0 }])],
    camera: { lens: 50, ease: "linear", keys: [{ t: 0, pos: [0, 1.6, 5], target: [0, 1, 0] }] },
  });

  it("tells the next draft where everyone ended, and which rule holds", () => {
    const line = sceneContinuityLine(knockdown(), "cut");
    expect(line).toMatch(/^Continuity from the shot before, at its end: /);
    expect(line).toMatch(/f2 on the floor at/);
    expect(line).toMatch(/do not cross the line/);
  });

  it("a cut keeps each person's stand-in; a continue shot also starts them, and the camera, where the last shot ended", () => {
    const cut = keepContinuity(next(), knockdown(), "cut");
    expect(cut.subjects[0]!.color).toBe("#2a4a6a");
    expect(cut.subjects[1]!.keys[0]!.pos).toEqual([1, 0.875, 0]);
    const cont = keepContinuity(next(), knockdown(), "continue");
    const body = skeletonAt(knockdown(), "f2", 4).hips!.pos;
    const start = cont.subjects[1]!.keys[0]!.pos as Vec3;
    expect(Math.hypot(start[0] - body[0], start[2] - body[2])).toBeLessThan(0.05);
    expect(cont.subjects[1]!.clips?.[0]).toEqual({ t: 0, clip: "lying" });
    const endCam = sampleCamera(resolveMoments(knockdown(), LATEST_LIBRARY), 4);
    expect(cont.camera.keys[0]!.pos.map((v) => Math.round(v * 10))).toEqual(endCam.pos.map((v) => Math.round(v * 10)));
  });
});

describe("people walk upright", () => {
  // Straight-line travel for 4 s at a steady pace, as a drafted corridor walk does.
  const walker = (speed: number, over: Partial<SceneSubject> = {}): SceneSpec => ({
    version: SCENE_SPEC_VERSION, library: LATEST_LIBRARY.version, aspect: "16:9", fps: 24, durationSec: 4, cuts: [], notes: "",
    subjects: [person("w", [{ t: 0, pos: [0, 0.875, 2 * speed], yaw: 180 }, { t: 4, pos: [0, 0.875, -2 * speed], yaw: 180 }], { facing: "travel", ...over })],
    camera: { lens: 35, ease: "smooth", keys: [{ t: 0, pos: [4, 1.5, 0], target: [0, 1, 0] }] },
  });

  for (const speed of [1.0, 1.4]) {
    it(`at ${speed} m/s the standing leg straightens and both knees are never bent deep together`, () => {
      const [q] = motionQuality(walker(speed), LATEST_LIBRARY);
      expect(q!.straightKnee, "median bend of the straighter knee").toBeLessThan(12);
      // A step change passes through a short dip (foot locking holds the trailing foot); a crouch holds it.
      expect(q!.crouchSec, "longest stretch with both knees past 20 degrees").toBeLessThanOrEqual(0.125);
      expect(q!.bothBent, "deepest moment both knees bend at once").toBeLessThan(22);
    });
  }

  it("a talking walk (an office corridor) walks upright too", () => {
    const talk = walker(1.0, { clips: [{ t: 0, clip: "walk" }, { t: 0.5, clip: "talk" }, { t: 2.5, clip: "talk" }] });
    const [q] = motionQuality(talk, LATEST_LIBRARY);
    expect(q!.straightKnee).toBeLessThan(12);
    expect(q!.crouchSec).toBeLessThanOrEqual(0.125);
    expect(q!.bothBent).toBeLessThan(22);
  });

  it("the layout checks stay quiet on a natural walk and say so when a figure travels crouched", () => {
    expect(motionLint(walker(1.0), LATEST_LIBRARY)).toEqual([]);
    // Kept in a seated pose while its keys carry it across the floor: the draft mistake the prompt now forbids.
    const notes = motionLint(walker(1.0, { clips: [{ t: 0, clip: "sit", loop: true }] }), LATEST_LIBRARY);
    expect(notes.some((n) => n.level === "note" && /walks crouched: both knees stay bent for [\d.]+ s/.test(n.message))).toBe(true);
  });

  it("a jog bends its knees as running does, never as deep as the old crouch", () => {
    const [q] = motionQuality(walker(3), LATEST_LIBRARY);
    // A running leg stays bent through stance (people: about 30-45 degrees) and both are bent in the air, so only the depth
    // is held: well under the crouch it was (72 degrees both at once).
    expect(q!.straightKnee).toBeLessThan(45);
    expect(q!.bothBent).toBeLessThan(62);
  });
});
