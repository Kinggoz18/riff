import { describe, expect, it } from "vitest";
import { BUILTIN_LIBRARY } from "./library.js";
import { sampleFramePose, sceneDrawConfig } from "./pose.js";
import { parseSceneSpec, SCENE_SPEC_VERSION, SCENE_STAND_INS, type SceneSpec, type SceneSubject } from "./spec.js";
import { LAYOUT_RENDERER_VERSION } from "./sample.js";
import { makeLayoutRef, parseLayoutRef } from "./layout.js";
import { blockOrderLine, DEFAULT_BLOCK_ORDER, playbookFor, playbookOf, resolveProfile, type ModelProfile } from "../harness/profiles/index.js";
import { compileShot } from "../harness/compile.js";
import type { IncrementalHash } from "../hash.js";

const person = (id: string, x: number): SceneSubject => ({ id, label: id, asset: "person", shape: "capsule", size: [0.5, 1.75, 0.3], color: "#ff3366", keys: [{ t: 0, pos: [x, 0.875, 0], yaw: 0 }] });
const ok = (raw: unknown) => { const r = parseSceneSpec(raw); if (!r.ok) throw new Error(r.errors.join("; ")); return r.spec; };
const scene = (over: Partial<SceneSpec> = {}): SceneSpec => ok({
  version: SCENE_SPEC_VERSION, library: BUILTIN_LIBRARY.version, aspect: "16:9", fps: 24, durationSec: 4, subjects: [person("alex", -1), person("sam", 1)],
  camera: { lens: 35, ease: "smooth", keys: [{ t: 0, pos: [0, 1.6, 6], target: [0, 1, 0] }] }, cuts: [], notes: "", ...over,
});
const hash = (): IncrementalHash => { let s = ""; return { update: (c) => { s += new TextDecoder().decode(c); }, digestHex: () => `x${s.length}` }; };

describe("model playbooks", () => {
  it("default to today's behaviour for every family", () => {
    for (const id of ["kwaivgi/kling-v4.0", "bytedance/seedance-2.5", "google/veo-3.1", "alibaba/wan-3.0", "minimax/h3-max/3d-to-video", "minimax/h3", "ltx/ltx-2", "acme/other"]) {
      const book = playbookFor(id);
      expect(book.standIn, id).toBe("figure");
      expect(book.avoid, id).toEqual([]);
      expect(book.blockOrder, id).toEqual(DEFAULT_BLOCK_ORDER);
    }
    expect(playbookFor("minimax/h3-max/3d-to-video")).toMatchObject({ performance: "clip", promptStyle: "intent" });
    expect(playbookFor("google/veo-3.1").speech).toBe("native");
    expect(blockOrderLine(DEFAULT_BLOCK_ORDER)).toBe("Write each shot prompt in this order: who or what (the subject), what it does, where, the mood and light, then the camera.");
  });

  it("swaps words a model gets wrong in Riff's own lines, and only flags them in the person's words", () => {
    const profile: ModelProfile = { ...resolveProfile("acme/other"), id: "test", label: "Test", playbook: { avoid: [{ word: "wide shot", use: "full view" }] } };
    const r = compileShot({ userText: "A wide shot of a harbour.", spec: { shotType: "wide" }, profile, room: 500 });
    expect(r.flags.some((f) => f.includes('"wide shot"'))).toBe(true);
    expect(r.prompt.startsWith("A wide shot of a harbour.")).toBe(true);
    const r2 = compileShot({ userText: "A harbour at dawn.", spec: { shotType: "wide" }, profile, room: 500 });
    expect(r2.prompt).toContain("full view");
    expect(r2.prompt.toLowerCase()).not.toContain("wide shot");
  });
});

describe("the pin stand-in", () => {
  it("draws each person as a capsule at their height with a mark on the side they face", () => {
    const s = scene();
    const cfg = sceneDrawConfig(s, 960, 540, undefined, "pin");
    expect(cfg.drawables[0]!.parts).toEqual([{ shape: "capsule", size: [0.4375, 1.75, 0.4375] }, { shape: "box", size: [0.175, 0.13125, 0.175] }]);
    const pose = sampleFramePose(s, 0, 16 / 9, undefined, "pin");
    const [body, mark] = [pose.drawables[0]!.parts.slice(0, 3), pose.drawables[0]!.parts.slice(7, 10)];
    expect(body).toEqual([-1, 0.875, 0]);
    // Facing yaw 0 is +z: the mark sits in front of the body, above its middle.
    expect(mark[2]).toBeGreaterThan(body[2]!);
    expect(mark[1]).toBeGreaterThan(body[1]!);
    expect(pose.drawables.every((d, i) => d.parts.length === cfg.drawables[i]!.parts.length * 7)).toBe(true);
  });

  it("is off by default: figures draw exactly as before", () => {
    const s = scene();
    expect(sceneDrawConfig(s, 960, 540)).toEqual(sceneDrawConfig(s, 960, 540, undefined, "figure"));
    expect(sampleFramePose(s, 1, 16 / 9)).toEqual(sampleFramePose(s, 1, 16 / 9, undefined, "figure"));
    expect(sceneDrawConfig(s, 960, 540).drawables[0]!.parts.length).toBeGreaterThan(2);
  });

  it("offers only figure and pin; a scene or a frozen layout saved with the removed hybrid style opens as pins", () => {
    expect([...SCENE_STAND_INS]).toEqual(["figure", "pin"]);
    const saved = parseSceneSpec({ ...scene(), standIn: "hybrid" });
    expect(saved.ok && saved.spec.standIn).toBe("pin");
    const frozen = makeLayoutRef(scene(), hash(), { standIn: "pin" });
    expect(parseLayoutRef({ ...JSON.parse(JSON.stringify(frozen)), standIn: "hybrid" }).standIn).toBe("pin");
  });

  it("is frozen on the layout of a new take, and a stored layout keeps it", () => {
    expect(LAYOUT_RENDERER_VERSION).toBe(5);
    const plain = makeLayoutRef(scene(), hash());
    expect(plain).not.toHaveProperty("standIn");
    const pinned = makeLayoutRef(scene(), hash(), { standIn: "pin" });
    expect(parseLayoutRef(JSON.parse(JSON.stringify(pinned))).standIn).toBe("pin");
    // A take stored before version 4 keeps its own renderer version.
    expect(parseLayoutRef({ ...plain, rendererVersion: 3 }).rendererVersion).toBe(3);
    const test: ModelProfile = { ...resolveProfile("acme/other"), playbook: { standIn: "pin" } };
    expect(playbookOf(test).standIn).toBe("pin");
  });
});

describe("the scene's Stand-ins choice", () => {
  it("is kept when valid, refused otherwise, absent by default, and changes the scene's hash", () => {
    expect(scene().standIn).toBeUndefined();
    expect(scene({ standIn: "pin" }).standIn).toBe("pin");
    const bad = parseSceneSpec({ ...scene(), standIn: "ghost" });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.errors.join(" ")).toContain("standIn");
    expect(makeLayoutRef(scene({ standIn: "pin" }), hash()).specHash).not.toBe(makeLayoutRef(scene(), hash()).specHash);
  });
});
