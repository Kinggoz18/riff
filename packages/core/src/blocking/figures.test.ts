import { describe, expect, it } from "vitest";
import { BUILTIN_CLIPS, clipFor } from "./clips.js";
import { sceneWithRepair } from "./draft.js";
import { BUILTIN_LIBRARY, LATEST_LIBRARY, fallbackFor, findAsset, libraryCatalogue, matchAsset } from "./library.js";
import { lintScene, inFrame } from "./lint.js";
import { groupLayout, pathLength, poseFigure, sampleFramePose, sampleRoot, sceneDrawConfig, travelSpeed } from "./pose.js";
import { len3, sub3 } from "./quat.js";
import { PERSON_RIG, RIGS } from "./rig.js";
import { canonicalSceneSpec, parseSceneSpec, SCENE_LIMITS, SCENE_SPEC_V1, SCENE_SPEC_VERSION, type SceneSpec, type SceneSubject } from "./spec.js";
import { sceneFromShotSpec } from "./camera-paths.js";
import { parseShotSpec } from "../harness/spec.js";

const person = (over: Partial<SceneSubject> = {}): SceneSubject => ({ id: "alex", label: "Alex", asset: "person", shape: "capsule", size: [0.5, 1.75, 0.3], color: "#ff3366", keys: [{ t: 0, pos: [0, 0.875, 0], yaw: 0 }], ...over });
const scene = (subjects: SceneSubject[], over: Partial<SceneSpec> = {}): SceneSpec => ({
  version: SCENE_SPEC_VERSION, library: BUILTIN_LIBRARY.version, aspect: "16:9", fps: 24, durationSec: 4, subjects,
  camera: { lens: 35, ease: "smooth", keys: [{ t: 0, pos: [0, 1.6, 6], target: [0, 1, 0] }] }, cuts: [], notes: "", ...over,
});
const ok = (raw: unknown) => { const r = parseSceneSpec(raw); if (!r.ok) throw new Error(r.errors.join("; ")); return r.spec; };
const errs = (raw: unknown) => { const r = parseSceneSpec(raw); return r.ok ? "" : r.errors.join(" "); };

describe("built-in library", () => {
  it("matches names and synonyms, the last word winning", () => {
    const B = BUILTIN_LIBRARY;
    expect(matchAsset("Rex the dog", B)?.id).toBe("dog");
    expect(matchAsset("Police car", B)?.id).toBe("car");
    expect(matchAsset("dog bed", B)?.id).toBe("bed");
    expect(matchAsset("Two soldiers", B)?.id).toBe("person");
    expect(matchAsset("Zorblax", B)).toBeUndefined();
  });
  it("falls back to the nearest plain block by kind", () => {
    expect(fallbackFor("helicopter")).toMatchObject({ shape: "box", known: true });
    expect(fallbackFor("helicopter").size[2]).toBeGreaterThan(fallbackFor("helicopter").size[1]);
    expect(fallbackFor("statue").size[1]).toBeGreaterThan(fallbackFor("statue").size[0]);
    expect(fallbackFor("moon").shape).toBe("sphere");
    expect(fallbackFor("Zorblax").known).toBe(false);
  });
  it("has unique ids, sizes, and a catalogue with no paths or links", () => {
    const ids = BUILTIN_LIBRARY.assets.map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const a of BUILTIN_LIBRARY.assets) expect(a.rig || a.parts?.length).toBeTruthy();
    const cat = libraryCatalogue(BUILTIN_LIBRARY);
    expect(cat).toContain("person");
    expect(cat).toContain("wave");
    expect(cat).not.toMatch(/\/|https?:/);
    expect(cat.length).toBeLessThan(2600);
  });
  it("every clip is deterministic and stays inside its own bones", () => {
    for (const [rig, clips] of Object.entries(BUILTIN_CLIPS)) {
      const names = new Set(RIGS[rig as keyof typeof RIGS].bones.map((b) => b.name));
      for (const c of clips) for (const t of [0, c.period / 3, c.period]) {
        const a = c.pose(t);
        expect(a).toEqual(c.pose(t));
        for (const b of Object.keys(a.bones)) expect(names.has(b), `${c.name} ${b}`).toBe(true);
      }
    }
  });
});

describe("scene version 2", () => {
  it("still parses version 1 unchanged, and its canonical form has no new fields", () => {
    const v1 = { ...scene([{ id: "a", label: "A", shape: "capsule", size: [0.5, 1.7, 0.5], color: "#ff0000", keys: [{ t: 0, pos: [0, 0.85, 0], yaw: 0 }] }]), version: SCENE_SPEC_V1 } as Record<string, unknown>;
    delete v1.library;
    const spec = ok(v1);
    expect(spec.version).toBe(1);
    expect(canonicalSceneSpec(spec)).not.toMatch(/library|asset/);
  });
  it("rejects version 2 fields on a version 1 scene", () => {
    const v1 = { ...scene([person()]), version: SCENE_SPEC_V1 } as Record<string, unknown>;
    delete v1.library;
    expect(errs(v1)).toMatch(/asset: is not a known field/);
  });
  it("needs the library version and known asset, clip, bone and limb names", () => {
    expect(errs({ ...scene([person()]), library: "other-9" })).toMatch(/library/);
    expect(errs(scene([person({ asset: "dragon" })]))).toMatch(/not in the library/);
    expect(errs(scene([person({ clips: [{ t: 0, clip: "moonwalk" }] })]))).toMatch(/not a clip/);
    expect(errs(scene([person({ bones: [{ bone: "tailbone", keys: [{ t: 0, rot: [0, 0, 0] }] }] })]))).toMatch(/not a bone/);
    expect(errs(scene([person({ reach: [{ limb: "tail", keys: [{ t: 0, to: [0, 1, 0] }] }] })]))).toMatch(/must be one of/);
    expect(errs(scene([{ ...person(), asset: "car", clips: [{ t: 0, clip: "walk" }] }]))).toMatch(/only figures/);
    expect(errs(scene([person({ bones: [{ bone: "head", keys: [{ t: 0, rot: [0, 0, 0], move: [0, 1, 0] }] }] })]))).toMatch(/move: is not a known field/);
  });
  it("checks references, holders and the drawn cap", () => {
    expect(errs(scene([person({ facing: { subject: "ghost" } })]))).toMatch(/facing.subject/);
    const sword = { id: "sword", label: "Sword", asset: "sword", shape: "box" as const, size: [0.08, 1, 0.04] as [number, number, number], color: "#cccccc", keys: [{ t: 0, pos: [0, 1, 0] as [number, number, number], yaw: 0 }] };
    expect(ok(scene([person(), { ...sword, hold: { subject: "alex", hand: "handR" } }])).subjects[1]!.hold).toEqual({ subject: "alex", hand: "handR" });
    expect(errs(scene([person(), { ...sword, hold: { subject: "sword", hand: "handR" } }]))).toMatch(/person figure/);
    expect(errs(scene([person({ group: { formation: "grid", count: 60, spacing: 1, seed: 1 } }), person({ id: "b", group: { formation: "line", count: 10, spacing: 1, seed: 2 } })]))).toMatch(/at most 64/);
  });
  it("never accepts code or links inside clip or bone names", () => {
    expect(errs(scene([person({ clips: [{ t: 0, clip: "javascript:alert(1)" }] })]))).toMatch(/not a clip/);
    expect(errs(scene([person({ asset: "https://x.example/a.glb" })]))).toMatch(/not in the library/);
  });
});

describe("posing", () => {
  it("puts a standing figure's feet on the ground and its head near its height", () => {
    const s = ok(scene([person()]));
    const pose = poseFigure(s, s.subjects[0]!, PERSON_RIG, 0, sampleRoot(s, s.subjects[0]!, 0));
    expect(Math.abs(pose.skeleton.footL!.pos[1])).toBeLessThan(0.06);
    expect(pose.skeleton.head!.pos[1]).toBeGreaterThan(1.45);
    expect(pose.skeleton.head!.pos[1]).toBeLessThan(1.75);
  });
  it("walks with stride matched to travel, faces where it goes, and is the same every time", () => {
    const walker = person({ facing: "travel", keys: [{ t: 0, pos: [-3, 0.875, 0], yaw: 0 }, { t: 4, pos: [3, 0.875, 0], yaw: 0 }] });
    const s = ok(scene([walker]));
    expect(pathLength(s.subjects[0]!, 2)).toBeCloseTo(3, 5);
    expect(travelSpeed(s.subjects[0]!, 2, 4)).toBeCloseTo(1.5, 3);
    expect(sampleRoot(s, s.subjects[0]!, 2).yaw).toBeCloseTo(90, 3);
    const a = sampleFramePose(s, 1.3, 16 / 9);
    expect(a).toEqual(sampleFramePose(s, 1.3, 16 / 9));
    const still = sampleFramePose(ok(scene([person()])), 1.3, 16 / 9);
    expect(a.drawables[0]!.parts).not.toEqual(still.drawables[0]!.parts);
  });
  it("adds bone keys on top of the clip and clamps them to the bone's range", () => {
    const raised = ok(scene([person({ bones: [{ bone: "upperArmR", keys: [{ t: 0, rot: [170, 0, 0] }] }] })]));
    const over = ok(scene([person({ bones: [{ bone: "lowerLegR", keys: [{ t: 0, rot: [-90, 0, 0] }] }] })]));
    const sk = poseFigure(raised, raised.subjects[0]!, PERSON_RIG, 0, sampleRoot(raised, raised.subjects[0]!, 0)).skeleton;
    expect(sk.handR!.pos[1]).toBeGreaterThan(sk.upperArmR!.pos[1]);
    const knee = poseFigure(over, over.subjects[0]!, PERSON_RIG, 0, sampleRoot(over, over.subjects[0]!, 0)).skeleton;
    expect(Math.abs(knee.footR!.pos[2] - knee.lowerLegR!.pos[2])).toBeLessThan(0.05);
  });
  it("reaches a hand to a point and eases off with the weight", () => {
    const target: [number, number, number] = [-0.3, 1.3, 0.4];
    const s = ok(scene([person({ reach: [{ limb: "handR", keys: [{ t: 0, to: target, w: 1 }, { t: 2, to: target, w: 0 }] }] })]));
    const at = (t: number) => poseFigure(s, s.subjects[0]!, PERSON_RIG, t, sampleRoot(s, s.subjects[0]!, t)).skeleton.handR!.pos;
    expect(len3(sub3(at(0), target))).toBeLessThan(0.02);
    expect(len3(sub3(at(3), target))).toBeGreaterThan(0.3);
  });
  it("draws a crowd as copies with a seeded layout, and a held prop in the hand", () => {
    const crowd = person({ group: { formation: "scatter", count: 12, spacing: 1.2, seed: 9 } });
    expect(groupLayout(crowd)).toEqual(groupLayout(crowd));
    expect(new Set(groupLayout(crowd).map((c) => c.offset.join())).size).toBe(12);
    const sword = { id: "sword", label: "Sword", asset: "sword", shape: "box" as const, size: [0.08, 1, 0.04] as [number, number, number], color: "#cccccc", keys: [{ t: 0, pos: [5, 0.5, 0] as [number, number, number], yaw: 0 }], hold: { subject: "alex", hand: "handR" as const } };
    const s = ok(scene([person(), sword]));
    const cfg = sceneDrawConfig(s, 960, 540);
    expect(cfg.drawables).toHaveLength(2);
    const pose = sampleFramePose(s, 0, 16 / 9);
    const hand = poseFigure(s, s.subjects[0]!, PERSON_RIG, 0, sampleRoot(s, s.subjects[0]!, 0)).skeleton.handR!.pos;
    const blade = pose.drawables[1]!.parts.slice(0, 3) as [number, number, number];
    expect(len3(sub3(blade, hand))).toBeLessThan(0.8);
    expect(pose.drawables.every((d, i) => d.parts.length === cfg.drawables[i]!.parts.length * 7)).toBe(true);
  });
  it("draws a version 1 stand-in as one part at its key", () => {
    const v1 = { ...scene([{ id: "a", label: "A", shape: "box", size: [1, 1, 1], color: "#ff0000", keys: [{ t: 0, pos: [1, 0.5, 2], yaw: 0 }] }]), version: SCENE_SPEC_V1 } as Record<string, unknown>;
    delete v1.library;
    const s = ok(v1);
    expect(sceneDrawConfig(s, 10, 10).drawables[0]!.parts).toEqual([{ shape: "box", size: [1, 1, 1] }]);
    expect(sampleFramePose(s, 0, 1).drawables[0]!.parts).toEqual([1, 0.5, 2, 0, 0, 0, 1]);
  });
});

describe("lint and the repair", () => {
  it("finds a buried subject, a camera inside one and a subject never seen", () => {
    const buried = lintScene(ok(scene([person({ keys: [{ t: 0, pos: [0, 0, 0], yaw: 0 }] })])));
    expect(buried.some((i) => i.level === "fix" && /under the ground/.test(i.message))).toBe(true);
    const inside = lintScene(ok(scene([person()], { camera: { lens: 35, ease: "smooth", keys: [{ t: 0, pos: [0, 1, 0], target: [0, 1, -5] }] } })));
    expect(inside.some((i) => /inside Alex/.test(i.message))).toBe(true);
    const behind = lintScene(ok(scene([person({ keys: [{ t: 0, pos: [0, 0.875, 20], yaw: 0 }] })])));
    expect(behind.some((i) => /never in the picture/.test(i.message))).toBe(true);
    expect(lintScene(ok(scene([person()]))).filter((i) => i.level === "fix")).toEqual([]);
    expect(inFrame(ok(scene([person()])), [0, 1, 0], 0)).toBe(true);
  });
  it("uses the one repair for a lint problem and keeps the better answer", async () => {
    const bad = scene([person({ keys: [{ t: 0, pos: [0, 0.875, 20], yaw: 0 }] })]);
    const good = scene([person()]);
    const prompts: string[] = [];
    let reserved = 0;
    const answers = [JSON.stringify(bad), JSON.stringify(good)];
    const out = await sceneWithRepair({ library: BUILTIN_LIBRARY, request: "Alex stands", reserve: async () => { reserved += 1; }, complete: async (p) => { prompts.push(p); return answers.shift()!; } });
    expect(reserved).toBe(2);
    expect(prompts[1]).toMatch(/never in the picture/);
    expect(out.ok && out.spec.subjects[0]!.keys[0]!.pos[2]).toBe(0);
    const worse = await sceneWithRepair({ library: BUILTIN_LIBRARY, request: "x", reserve: async () => undefined, complete: async () => JSON.stringify(bad) });
    expect(worse.ok && worse.issues.some((i) => i.level === "fix")).toBe(true);
  });
  it("starts shots with figures for people and props for named things", () => {
    const shot = parseShotSpec({ userText: "Alex walks his dog past a car", subjects: [{ label: "Alex", action: "" }, { label: "Rex the dog", action: "" }, { label: "Car", action: "" }], durationSec: 5, aspect: "16:9", camera: {} });
    const s = sceneFromShotSpec(shot);
    // A named thing gets the pack model when the library has one ("Car" is the clay sedan).
    expect(s.subjects.map((x) => x.asset)).toEqual(["person", "dog", "sedan"]);
    expect(s.library).toBe(LATEST_LIBRARY.version);
    expect(parseSceneSpec(s).ok).toBe(true);
    for (const x of s.subjects) expect(x.keys[0]!.pos[1]).toBeCloseTo(x.size[1] / 2, 5);
    expect(SCENE_LIMITS.maxDrawn).toBe(64);
    expect(clipFor("person", "wave")?.verb).toBe("waves");
    expect(findAsset("sword")?.grip).toBeDefined();
  });
});

import { reviseFrames, revisePrompt, reviseScene } from "./revise.js";

describe("look and revise", () => {
  const good = () => scene([person()]);
  const moved = () => scene([person({ keys: [{ t: 0, pos: [0.5, 0.875, 0], yaw: 0 }] })]);
  it("takes frames inside the clip and sends the scene, request and checks", () => {
    expect(reviseFrames({ durationSec: 4 })).toEqual([10, 35, 60, 86]);
    const p = revisePrompt(ok(good()), "Shot: Alex waves", [{ level: "note", message: "Alex is small." }]);
    expect(p).toMatch(/Shot: Alex waves/);
    expect(p).toMatch(/Alex is small/);
    expect(p).toMatch(/"ok":true/);
  });
  it("stops at ok, keeps a valid correction, and never runs more than two rounds", async () => {
    let calls = 0;
    const fine = await reviseScene({ spec: ok(good()), request: "x", look: async () => { calls += 1; return '{"ok":true}'; } });
    expect(fine).toMatchObject({ changed: false, rounds: 1 });
    calls = 0;
    const answers = [JSON.stringify(moved()), JSON.stringify(good()), JSON.stringify(moved())];
    const out = await reviseScene({ spec: ok(good()), request: "x", look: async () => { calls += 1; return answers.shift()!; } });
    expect(calls).toBe(2);
    expect(out.changed).toBe(true);
  });
  it("refuses a correction that is unreadable or worse", async () => {
    const buried = scene([person({ keys: [{ t: 0, pos: [0, -2, 0], yaw: 0 }] })]);
    const worse = await reviseScene({ spec: ok(good()), request: "x", look: async () => JSON.stringify(buried) });
    expect(worse.changed).toBe(false);
    const junk = await reviseScene({ spec: ok(good()), request: "x", look: async () => "I think it is great" });
    expect(junk).toMatchObject({ changed: false, rounds: 1 });
  });
});
