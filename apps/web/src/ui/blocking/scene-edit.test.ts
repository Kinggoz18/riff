import { describe, expect, it } from "vitest";
import { LATEST_LIBRARY, parseSceneSpec, sampleCamera, type SceneSpec } from "@riff/core";
import { addCameraKey, addSubject, addSubjectKey, removeCameraKey, removeSubject, removeSubjectKey, sceneSummary, setCamera, setCameraKey, setDuration, setNotes, setSubjectKey, startingScene, toggleCut, updateSubject, withPreset } from "./scene-edit.js";

const base = (): SceneSpec => startingScene({ prompt: "Alex crosses the street", aspect: "16:9", durationSec: 6, presetId: "push-in", shotType: "wide", cast: [{ id: "cast_1", name: "Alex" }, { id: "cast_2", name: "Sam" }] });
const ok = (r: { ok: boolean }) => { expect(r.ok).toBe(true); return (r as { ok: true; scene: SceneSpec }).scene; };

describe("starting scene", () => {
  it("is valid, uses the cast as stand-ins and the preset as the camera", () => {
    const s = base();
    expect(parseSceneSpec(s).ok).toBe(true);
    expect(s.subjects.map((x) => x.label)).toEqual(["Alex", "Sam"]);
    expect(s.subjects[0]?.castRef).toBe("cast_1");
    expect(s.camera.keys.length).toBe(2);
    expect(s.durationSec).toBe(6);
  });
});

describe("edits keep the scene valid and never mutate their input", () => {
  it("changes the camera move around the same stand-ins", () => {
    const s = base();
    const before = JSON.stringify(s);
    const orbit = withPreset(s, "orbit-left");
    expect(JSON.stringify(s)).toBe(before);
    expect(orbit.camera.keys.length).toBeGreaterThan(2);
    expect(parseSceneSpec(orbit).ok).toBe(true);
    expect(sampleCamera(orbit, 6).pos[0]).toBeLessThan(sampleCamera(orbit, 0).pos[0]);
    expect(withPreset(s, null)).toBe(s);
  });
  it("rescales every time when the length changes, and refuses nonsense", () => {
    const s = ok(setDuration(base(), 12));
    expect(s.durationSec).toBe(12);
    expect(s.camera.keys.at(-1)?.t).toBe(12);
    expect(setDuration(base(), 0).ok).toBe(false);
    expect(setDuration(base(), 99).ok).toBe(false);
  });
  it("edits a stand-in and rejects unsafe text with a reason", () => {
    const s = ok(updateSubject(base(), "s1", { label: "Alexandra", shape: "box", color: "#00ff00", size: [1, 2, 1] }));
    expect(s.subjects[0]).toMatchObject({ label: "Alexandra", shape: "box", color: "#00ff00" });
    const bad = updateSubject(base(), "s1", { label: "<script>" });
    expect(bad.ok).toBe(false);
    expect((bad as { error: string }).error).toMatch(/plain/);
    expect(updateSubject(base(), "nope", { label: "x" }).ok).toBe(false);
  });
  it("adds and removes stand-ins, never the last one, and re-aims a camera that followed a removed one", () => {
    let s = ok(addSubject(base()));
    expect(s.subjects).toHaveLength(3);
    expect(new Set(s.subjects.map((x) => x.color)).size).toBe(3);
    s = ok(setCameraKey(s, 0, { target: { subject: "s2" } }));
    s = ok(removeSubject(s, "s2"));
    const t = s.camera.keys[0]!.target;
    expect(Array.isArray(t) ? null : t.subject).toBe("s1");
    expect(removeSubject(ok(removeSubject(base(), "s2")), "s1").ok).toBe(false);
  });
  it("adds a keyframe where the stand-in is at that moment, orders keys, and refuses a duplicate time", () => {
    let s = ok(updateSubject(base(), "s1", { label: "Alex" }));
    s = ok(setSubjectKey(s, "s1", 0, { pos: [-4, 0.85, 0] }));
    s = ok(addSubjectKey(s, "s1", 3));
    expect(s.subjects[0]!.keys.map((k) => k.t)).toEqual([0, 3]);
    expect(addSubjectKey(s, "s1", 3).ok).toBe(false);
    s = ok(setSubjectKey(s, "s1", 1, { t: 5 }));
    s = ok(setSubjectKey(s, "s1", 0, { t: 6 }));
    expect(s.subjects[0]!.keys.map((k) => k.t)).toEqual([5, 6]);
    expect(removeSubjectKey(s, "s1", 0).ok).toBe(true);
    expect(removeSubjectKey(ok(removeSubjectKey(s, "s1", 0)), "s1", 0).ok).toBe(false);
  });
  it("edits camera keys, lens, ease and shake within bounds", () => {
    let s = base();
    s = ok(addCameraKey(s, 3));
    expect(s.camera.keys.map((k) => k.t)).toEqual([0, 3, 6]);
    expect(addCameraKey(s, 3).ok).toBe(false);
    s = ok(setCameraKey(s, 1, { lens: 50 }));
    expect(s.camera.keys[1]?.lens).toBe(50);
    s = ok(setCameraKey(s, 1, { lens: null }));
    expect(s.camera.keys[1]?.lens).toBeUndefined();
    expect(setCameraKey(s, 0, { pos: [999, 1, 1] }).ok).toBe(false);
    s = ok(setCamera(s, { lens: 24, ease: "linear", shake: { amount: 0.3, seed: 4 } }));
    expect(s.camera).toMatchObject({ lens: 24, ease: "linear", shake: { amount: 0.3, seed: 4 } });
    // A lens outside the scene's range is clamped to the nearest one it takes, not refused.
    expect(ok(setCamera(s, { lens: 5 })).camera.lens).toBe(10);
    expect(ok(setCamera(s, { lens: 500 })).camera.lens).toBe(200);
    expect(ok(setCamera(s, { shake: null })).camera.shake).toBeUndefined();
    expect(removeCameraKey(ok(removeCameraKey(s, 0)), 0).ok).toBe(true);
    expect(removeCameraKey(ok(removeCameraKey(ok(removeCameraKey(s, 0)), 0)), 0).ok).toBe(false);
  });
  it("adds and removes a cut, and keeps cuts inside the clip", () => {
    let s = ok(toggleCut(base(), 2));
    expect(s.cuts).toEqual([2]);
    s = ok(toggleCut(s, 2));
    expect(s.cuts).toEqual([]);
    expect(toggleCut(base(), 0).ok).toBe(false);
    expect(toggleCut(base(), 6).ok).toBe(false);
  });
  it("notes are plain words only", () => {
    expect(ok(setNotes(base(), "Alex crosses in front of Sam")).notes).toBe("Alex crosses in front of Sam");
    expect(setNotes(base(), "see https://x.example").ok).toBe(false);
  });
  it("summarises in one plain line", () => {
    expect(sceneSummary(base())).toBe("6 s · 16:9 · 2 stand-ins (2 people) · 2 camera keys");
  });
});

import { addMoment, removeMoment, removeMove, setMoment } from "./scene-edit";
import { addClip as addClipEdit, removeClip as removeClipEdit, removeSubject as removeSubjectEdit, setAsset as setAssetEdit, setClip as setClipEdit, setDuration as setDurationEdit } from "./scene-edit";

describe("library figures and props in the editor", () => {
  const v1 = (): import("@riff/core").SceneSpec => ({ version: 1, aspect: "16:9", fps: 24, durationSec: 4, subjects: [{ id: "a", label: "Alex", shape: "capsule", size: [0.5, 1.7, 0.5], color: "#ff3366", keys: [{ t: 0, pos: [0, 0.85, 0], yaw: 0 }] }], camera: { lens: 35, ease: "smooth", keys: [{ t: 0, pos: [0, 1.6, 6], target: [0, 1, 0] }] }, cuts: [], notes: "" });
  const must = (r: import("./scene-edit").EditResult) => { if (!r.ok) throw new Error(r.error); return r.scene; };

  it("upgrades a version 1 scene when a figure is chosen, keeping the feet on the ground", () => {
    const s = must(setAssetEdit(v1(), "a", "person"));
    expect(s.version).toBe(2);
    expect(s.subjects[0]).toMatchObject({ asset: "person", size: [0.5, 1.75, 0.3], facing: "travel" });
    expect(s.subjects[0]!.keys[0]!.pos[1]).toBeCloseTo(0.875, 4);
    const block = must(setAssetEdit(s, "a", null));
    expect(block.subjects[0]!.asset).toBeUndefined();
  });

  it("adds, changes and removes actions, and scales them with the length", () => {
    let s = must(setAssetEdit(v1(), "a", "person"));
    s = must(addClipEdit(s, "a", 1));
    s = must(setClipEdit(s, "a", 0, { clip: "jump" }));
    expect(s.subjects[0]!.clips).toEqual([{ t: 1, clip: "jump" }]);
    expect(setClipEdit(s, "a", 0, { clip: "moonwalk" }).ok).toBe(false);
    s = must(setDurationEdit(s, 8));
    expect(s.subjects[0]!.clips![0]!.t).toBe(2);
    s = must(removeClipEdit(s, "a", 0));
    expect(s.subjects[0]!.clips).toBeUndefined();
  });

  it("moves a scene onto the newest library when it gets one of its models, keeping its actions", () => {
    let s = must(setAssetEdit(v1(), "a", "person"));
    s = must(addClipEdit(s, "a", 1));
    s = { ...s, library: "builtin-1", subjects: [...s.subjects, { id: "b", label: "Car", asset: "car", shape: "box", size: [1.8, 1.5, 4.4], color: "#cccccc", keys: [{ t: 0, pos: [3, 0.75, 0], yaw: 0 }] }] };
    expect(parseSceneSpec(s).ok).toBe(true);
    const moved = must(setAssetEdit(s, "b", "sedan"));
    expect(moved.library).toBe(LATEST_LIBRARY.version);
    expect(moved.subjects[1]).toMatchObject({ asset: "sedan", size: [1.8, 1.45, 4.6] });
    expect(moved.subjects[0]!.clips).toEqual([{ t: 1, clip: "wave" }]);
    expect(must(setAssetEdit(s, "b", "crate")).library).toBe("builtin-1");
  });

  it("drops a held prop when its holder is removed", () => {
    let s = must(setAssetEdit(v1(), "a", "person"));
    s = { ...s, subjects: [...s.subjects, { id: "b", label: "Sword", asset: "sword", shape: "box", size: [0.08, 1, 0.04], color: "#cccccc", keys: [{ t: 0, pos: [1, 0.5, 0], yaw: 0 }], hold: { subject: "a", hand: "handR" } }] };
    s = must(removeSubjectEdit(s, "a"));
    expect(s.subjects[0]!.hold).toBeUndefined();
  });
});

describe("moments and moves in the editor", () => {
  const two = (): import("@riff/core").SceneSpec => ({
    version: 2, library: LATEST_LIBRARY.version, aspect: "16:9", fps: 24, durationSec: 4, cuts: [], notes: "",
    subjects: [
      { id: "a", label: "Alex", asset: "person", shape: "capsule", size: [0.5, 1.75, 0.3], color: "#ff3366", keys: [{ t: 0, pos: [-2, 0.875, 0], yaw: 0 }] },
      { id: "b", label: "Sam", asset: "person", shape: "capsule", size: [0.5, 1.75, 0.3], color: "#3366ff", keys: [{ t: 0, pos: [1, 0.875, 0], yaw: 0 }] },
      { id: "c", label: "Ball", asset: "ball", shape: "sphere", size: [0.22, 0.22, 0.22], color: "#ffcc00", keys: [{ t: 0, pos: [0, 0.11, 1], yaw: 0 }] },
    ],
    camera: { lens: 35, ease: "smooth", keys: [{ t: 0, pos: [0, 1.6, 6], target: [0, 1, 0] }] },
  });
  const must = (r: import("./scene-edit").EditResult) => { if (!r.ok) throw new Error(r.error); return r.scene; };

  it("adds a strike from the chosen figure, edits it into a throw and removes it", () => {
    let s = must(addMoment(two(), "a", 2));
    expect(s.moments).toEqual([{ t: 2, kind: "strike", from: "a", to: "b" }]);
    expect(addMoment(two(), "c", 2).ok).toBe(false);
    s = must(setMoment(s, 0, { react: "knockback", force: 0.9, move: "kick" }));
    expect(s.moments![0]).toMatchObject({ react: "knockback", force: 0.9, move: "kick" });
    s = must(setMoment(s, 0, { kind: "throw", move: null }));
    expect(s.moments![0]).toMatchObject({ kind: "throw", prop: "c", until: 2.6 });
    expect(s.moments![0]!.move).toBeUndefined();
    s = must(removeMoment(s, 0));
    expect(s.moments).toBeUndefined();
  });

  it("scales moments with the length, drops them with their subject, and clears a removed move", () => {
    expect(setMoment(must(addMoment(two(), "a", 2)), 0, { move: "jab-low" }).ok).toBe(false);
    const s: import("@riff/core").SceneSpec = { ...two(), moves: [{ name: "jab-low", from: "jab", speed: 1.2 }], moments: [{ t: 2, kind: "strike", from: "a", to: "b", move: "jab-low" }] };
    expect(must(setDurationEdit(s, 8)).moments![0]!.t).toBe(4);
    const cleared = must(removeMove(s, "jab-low"));
    expect(cleared.moves).toBeUndefined();
    expect(cleared.moments![0]!.move).toBeUndefined();
    expect(must(removeSubjectEdit(s, "b")).moments).toBeUndefined();
  });
});


describe("staged shots from the recipe library", () => {
  it("rebuild the scene around the people already in it, at its length and shape", async () => {
    const { withRecipe, startingScene } = await import("./scene-edit");
    const scene = startingScene({ prompt: "Mia and Sam", aspect: "16:9", durationSec: 5, presetId: null, cast: [{ id: "cast_a", name: "Mia" }, { id: "cast_b", name: "Sam" }] });
    const got = withRecipe(scene, "over-shoulder");
    if (!got.ok) throw new Error(got.error);
    expect(got.scene.subjects.map((s) => s.label)).toEqual(["Mia", "Sam"]);
    expect(got.scene.durationSec).toBe(5);
    expect(withRecipe(scene, "moonwalk")).toEqual({ ok: false, error: "That staged shot is not in the list." });
  });
});

describe("the Stand-ins picker", () => {
  it("sets and clears how people are drawn, and a staged shot keeps the choice", async () => {
    const { setStandIn, startingScene, withRecipe } = await import("./scene-edit");
    const scene = startingScene({ prompt: "Mia and Sam", aspect: "16:9", durationSec: 5, presetId: null, cast: [{ id: "cast_a", name: "Mia" }, { id: "cast_b", name: "Sam" }] });
    const pinned = setStandIn(scene, "pin");
    expect(pinned.standIn).toBe("pin");
    expect(scene.standIn).toBeUndefined();
    expect("standIn" in setStandIn(pinned, null)).toBe(false);
    expect(parseSceneSpec(pinned).ok).toBe(true);
    const staged = withRecipe(setStandIn(scene, "pin"), "two-shot-push");
    if (!staged.ok) throw new Error(staged.error);
    expect(staged.scene.standIn).toBe("pin");
  });
});
