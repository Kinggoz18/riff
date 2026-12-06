import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import {
  BUILTIN_LIBRARY, LATEST_LIBRARY, PACK_CATALOGUE, PERSON_RIG, SCENE_SPEC_VERSION, clearLayoutPackData, clipFor, clipNames, layoutPackData, layoutQuat,
  libraryCatalogue, libraryFor, matchAsset, parseSceneSpec, poseFigure, sampleFramePose, sceneDrawConfig, setLayoutPackData,
  type LayoutPackData, type SceneSpec, type SceneSubject,
} from "@riff/core";

const { qEulerDeg, qToEulerDeg } = layoutQuat;
const dataFile = (): LayoutPackData => JSON.parse(gunzipSync(readFileSync(join("apps/web/public/layout", PACK_CATALOGUE.data))).toString("utf8")) as LayoutPackData;
const person = (over: Partial<SceneSubject> = {}): SceneSubject => ({ id: "alex", label: "Alex", asset: "person", shape: "capsule", size: [0.5, 1.75, 0.3], color: "#ff3366", keys: [{ t: 0, pos: [0, 0.875, 0], yaw: 0 }], ...over });
const scene = (subjects: SceneSubject[], library = LATEST_LIBRARY.version): SceneSpec => ({
  version: SCENE_SPEC_VERSION, library, aspect: "16:9", fps: 24, durationSec: 4, subjects,
  camera: { lens: 35, ease: "smooth", keys: [{ t: 0, pos: [0, 1.6, 6], target: [0, 1, 0] }] }, cuts: [], notes: "",
});

afterEach(() => clearLayoutPackData());

describe("pack library", () => {
  it("ships a catalogue whose data file holds every mesh, clip and figure piece it names", () => {
    expect(PACK_CATALOGUE.version).toBe(LATEST_LIBRARY.version);
    const data = dataFile();
    expect(data.version).toBe(PACK_CATALOGUE.version);
    for (const a of PACK_CATALOGUE.assets) expect(data.meshes[a.mesh], a.id).toBeDefined();
    for (const c of PACK_CATALOGUE.clips) expect(data.clips[`${c.rig}:${c.name}`], c.name).toBeDefined();
    const bones = new Set(PERSON_RIG.bones.map((b) => b.name));
    for (const c of Object.values(data.clips)) for (const b of Object.keys(c.bones)) expect(bones.has(b), b).toBe(true);
    expect(data.figures?.person?.map((s) => s.bone).sort()).toEqual([...bones].sort());
    // Pack bone names, file names and texture words never reach the app.
    expect(JSON.stringify(PACK_CATALOGUE)).not.toMatch(/\.glb|\.png|texture|material|pelvis|thigh|upperarm_|\.l"|_l"/i);
    expect(JSON.stringify(data)).not.toMatch(/\.glb|\.png|texture|material|pelvis|thigh/i);
  });

  it("resolves scenes to their own library and keeps built-in ids for old scenes", () => {
    expect(libraryFor("builtin-1")).toBe(BUILTIN_LIBRARY);
    expect(libraryFor(undefined)).toBe(BUILTIN_LIBRARY);
    expect(libraryFor(LATEST_LIBRARY.version)).toBe(LATEST_LIBRARY);
    expect(parseSceneSpec(scene([person({ asset: "car" })])).ok).toBe(true);
    expect(parseSceneSpec(scene([person({ asset: "sedan" })], "builtin-1")).ok).toBe(false);
    expect(matchAsset("Police car")?.id).toBe("police-car");
    expect(matchAsset("a car")?.id).toBe("sedan");
    expect(LATEST_LIBRARY.assets.find((a) => a.id === "car")?.hidden).toBe(true);
    const cat = libraryCatalogue();
    expect(cat).toContain("sedan");
    expect(cat).not.toMatch(/(: |, )car \d/);
    expect(cat).toContain("phone");
    expect(cat.length).toBeLessThan(9000);
  });

  it("plays pack clips only once the data is loaded, and a pack wave wins over the built-in one", () => {
    const wave = clipFor("person", "wave", LATEST_LIBRARY)!;
    expect(wave).not.toBe(clipFor("person", "wave"));
    expect(wave.pose(0.5)).toEqual({ bones: {} });
    setLayoutPackData(dataFile(), LATEST_LIBRARY.version);
    const a = wave.pose(0.5);
    expect(Object.keys(a.bones).length).toBeGreaterThan(3);
    expect(wave.pose(0.5)).toEqual(a);
    // A standing clip leaves the legs to the figure's own walk.
    expect(a.bones.lowerLegL).toBeUndefined();
    const walk = clipFor("person", "walk", LATEST_LIBRARY)!;
    expect(walk.speed).toBeGreaterThan(0.5);
    expect(walk.pose(0)).toEqual(walk.pose(walk.period));
    expect(clipNames("person", LATEST_LIBRARY)).toEqual(expect.arrayContaining(["wave", "phone", "sprint", "fold-arms"]));
    expect(clipNames("person")).not.toContain("phone");
    expect(() => setLayoutPackData({ ...dataFile(), version: "other" }, LATEST_LIBRARY.version)).toThrow();
  });

  it("draws pack meshes and jointed figures, with the same parts in the setup and every frame", () => {
    const s = scene([person({ clips: [{ t: 0, clip: "wave" }] }), { id: "car", label: "Car", asset: "sedan", shape: "box", size: [1.8, 1.45, 4.6], color: "#cc3333", keys: [{ t: 0, pos: [3, 0.725, -2], yaw: 90 }] }]);
    const before = sceneDrawConfig(s, 960, 540);
    expect(before.meshes).toBeUndefined();
    expect(before.drawables[1]!.parts).toEqual([{ shape: "box", size: [1.8, 1.45, 4.6] }]);
    setLayoutPackData(dataFile(), LATEST_LIBRARY.version);
    const cfg = sceneDrawConfig(s, 960, 540);
    expect(Object.keys(cfg.meshes ?? {})).toContain("sedan");
    expect(cfg.drawables[1]!.parts).toEqual([{ shape: "mesh", mesh: "sedan", size: [1.8, 1.45, 4.6] }]);
    const f = sampleFramePose(s, 1, 16 / 9);
    cfg.drawables.forEach((d, i) => expect(f.drawables[i]!.parts.length).toBe(d.parts.length * 7));
    expect(cfg.drawables[0]!.parts.filter((p) => p.shape === "mesh")).toHaveLength(PERSON_RIG.bones.length);
  });

  it("leaves built-in scenes exactly as they were when packs load", () => {
    const old = scene([person({ clips: [{ t: 0, clip: "wave" }], keys: [{ t: 0, pos: [-1, 0.875, 0], yaw: 0 }, { t: 4, pos: [2, 0.875, 0], yaw: 0 }] })], "builtin-1");
    const a = [sceneDrawConfig(old, 960, 540), sampleFramePose(old, 1.3, 16 / 9)];
    setLayoutPackData(dataFile(), LATEST_LIBRARY.version);
    expect(layoutPackData()).not.toBeNull();
    expect([sceneDrawConfig(old, 960, 540), sampleFramePose(old, 1.3, 16 / 9)]).toEqual(a);
  });

  it("lets a clip's captured pose pass the joint limits but still limits the model's keys", () => {
    setLayoutPackData(dataFile(), LATEST_LIBRARY.version);
    const s = scene([person({ bones: [{ bone: "lowerArmR", keys: [{ t: 0, rot: [170, 0, 0] }] }] })]);
    const pose = poseFigure(s, s.subjects[0]!, PERSON_RIG, 0, { pos: [0, 0.875, 0], yaw: 0 });
    const q = pose.skeleton.lowerArmR!.q;
    expect(Number.isFinite(q[3])).toBe(true);
    for (const e of [[10, 20, 30], [-80, 45, 170], [120, -60, -20]] as const) {
      const back = qToEulerDeg(qEulerDeg(e[0], e[1], e[2]));
      back.forEach((v, i) => expect(v).toBeCloseTo(e[i]!, 4));
    }
  });
});
