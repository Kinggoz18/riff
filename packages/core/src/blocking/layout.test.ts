import { describe, expect, it } from "vitest";
import { assertVideoPayload, emptyVideoPayload, videoContentKey, videoIdempotencyKey } from "../jobs/video.js";
import type { IncrementalHash } from "../hash.js";
import { layoutBilledSeconds, makeLayoutRef, parseLayoutRef } from "./layout.js";
import { LAYOUT_RENDERER_VERSION } from "./sample.js";
import type { SceneSpec } from "./spec.js";

const scene = (over: Partial<SceneSpec> = {}): SceneSpec => ({
  version: 1, aspect: "16:9", fps: 24, durationSec: 6,
  subjects: [{ id: "a", label: "Alex", shape: "capsule", size: [0.5, 1.8, 0.5], color: "#ff3366", keys: [{ t: 0, pos: [0, 0.9, 0], yaw: 0 }] }],
  camera: { lens: 35, ease: "smooth", keys: [{ t: 0, pos: [0, 1.6, 8], target: [0, 1, 0] }] },
  cuts: [], notes: "", ...over,
});
const hasher = (): IncrementalHash => { let s = ""; return { update: (c) => { s += new TextDecoder().decode(c); }, digestHex: () => `x${s.length}-${[...s].reduce((n, ch) => (n * 31 + ch.charCodeAt(0)) >>> 0, 7).toString(16)}` }; };

describe("layout reference", () => {
  it("freezes the scene, its hash and the renderer version", () => {
    const ref = makeLayoutRef(scene(), hasher(), { presetId: "push-in" });
    expect(ref.rendererVersion).toBe(LAYOUT_RENDERER_VERSION);
    expect(ref.specHash).toMatch(/^x/);
    expect(ref.assetId).toBeNull();
    expect(ref.presetId).toBe("push-in");
    expect(ref.shortSide).toBe(540);
  });
  it("a different scene gives a different hash, the same scene the same", () => {
    const a = makeLayoutRef(scene(), hasher()).specHash;
    expect(makeLayoutRef(scene(), hasher()).specHash).toBe(a);
    expect(makeLayoutRef(scene({ durationSec: 7 }), hasher()).specHash).not.toBe(a);
  });
  it("refuses an invalid scene with a reason", () => {
    expect(() => makeLayoutRef(scene({ durationSec: 99 }), hasher())).toThrow(/scene is not valid/i);
    expect(() => parseLayoutRef({ sceneSpec: { nope: 1 } })).toThrow();
    expect(() => parseLayoutRef(null)).toThrow();
  });
  it("clamps the render size", () => {
    expect(makeLayoutRef(scene(), hasher(), { shortSide: 10 }).shortSide).toBe(128);
    expect(makeLayoutRef(scene(), hasher(), { shortSide: 9999 }).shortSide).toBe(1080);
  });
  it("bills each shot at its own minimum, and a cut starts a new shot", () => {
    expect(layoutBilledSeconds({ durationSec: 6, cuts: [] }, 5)).toBe(6);
    expect(layoutBilledSeconds({ durationSec: 3, cuts: [] }, 5)).toBe(5);
    expect(layoutBilledSeconds({ durationSec: 8, cuts: [2] }, 5)).toBe(5 + 6);
  });
});

describe("layout on the video payload", () => {
  const base = { prompt: "Alex crosses the street", durationSec: 6, model: "minimax/h3-max/3d-to-video" };
  it("round-trips and keeps the frozen asset id", () => {
    const ref = { ...makeLayoutRef(scene(), hasher()), assetId: "asset_clip" };
    const p = assertVideoPayload({ ...base, layout: ref });
    expect(p.layout?.assetId).toBe("asset_clip");
    expect(p.layout?.sceneSpec.subjects[0]?.label).toBe("Alex");
  });
  it("rejects an invalid layout instead of dropping it", () => {
    expect(() => assertVideoPayload({ ...base, layout: { sceneSpec: { version: 9 } } })).toThrow();
  });
  it("a payload without a layout is unchanged", () => {
    expect(assertVideoPayload(base).layout).toBeUndefined();
    expect(emptyVideoPayload().layout).toBeUndefined();
  });
  it("the scene is part of the idempotency and content keys", () => {
    const a = assertVideoPayload({ ...base, layout: makeLayoutRef(scene(), hasher()) });
    const b = assertVideoPayload({ ...base, layout: makeLayoutRef(scene({ durationSec: 7 }), hasher()) });
    const none = assertVideoPayload(base);
    expect(videoIdempotencyKey(a, hasher(), "g")).not.toBe(videoIdempotencyKey(b, hasher(), "g"));
    expect(videoIdempotencyKey(a, hasher(), "g")).not.toBe(videoIdempotencyKey(none, hasher(), "g"));
    expect(videoContentKey(a, hasher(), { seedSet: false })).not.toBe(videoContentKey(b, hasher(), { seedSet: false }));
  });
});

import { colourName, describeStandIns } from "./describe.js";
describe("who each stand-in is", () => {
  it("names the colour nearest the swatch", () => {
    expect(colourName("#ff3366")).toBe("red");
    expect(colourName("#ff64aa")).toBe("pink");
    expect(colourName("#3366ff")).toBe("blue");
    expect(colourName("#33cc66")).toBe("green");
    expect(colourName("#ffffff")).toBe("white");
    expect(colourName("nope")).toBe("grey");
  });
  it("says which shape stands for whom, then the notes", () => {
    const text = describeStandIns({ subjects: [{ id: "a", label: "Alex", shape: "capsule", size: [1, 1, 1], color: "#ff0000", keys: [{ t: 0, pos: [0, 0, 0], yaw: 0 }] }, { id: "c", label: "Car", shape: "box", size: [1, 1, 1], color: "#3366ff", keys: [{ t: 0, pos: [0, 0, 0], yaw: 0 }] }], notes: "Alex crosses in front of the car" });
    expect(text).toBe("Stand-ins: the red capsule is Alex; the blue box is Car. Alex crosses in front of the car.");
  });
});

import { parseShotSpec } from "../harness/spec.js";
describe("scene on the shot spec", () => {
  it("round-trips a valid scene and drops one that no longer validates", () => {
    const ok = parseShotSpec({ userText: "x", durationSec: 6, aspect: "16:9", scene: scene() });
    expect(ok.scene?.subjects[0]?.label).toBe("Alex");
    const bad = parseShotSpec({ userText: "x", durationSec: 6, aspect: "16:9", scene: { version: 7 } });
    expect(bad.scene).toBeUndefined();
    expect(parseShotSpec({ userText: "x" }).scene).toBeUndefined();
  });
});

import { describeTimeline } from "./describe.js";
describe("timeline", () => {
  const subjects = (x1: number, z1 = 0): SceneSpec["subjects"] => [{ id: "a", label: "Alex", shape: "capsule", size: [1, 1, 1], color: "#ff0000", keys: [{ t: 0, pos: [-2, 0, 0], yaw: 0 }, { t: 6, pos: [x1, 0, z1], yaw: 0 }] }];
  it("spans the whole clip, states who travels which way, and splits at cuts", () => {
    expect(describeTimeline({ durationSec: 6, cuts: [], subjects: subjects(2) })).toBe("Timeline: 0–6 s, one continuous take. Alex moves from left to right.");
    expect(describeTimeline({ durationSec: 6, cuts: [2.5], subjects: subjects(-6) })).toBe("Timeline: 0–2.5 s, shot 1; 2.5–6 s, shot 2. Alex moves from right to left.");
    expect(describeTimeline({ durationSec: 4, cuts: [], subjects: subjects(-2, 4) })).toBe("Timeline: 0–4 s, one continuous take. Alex moves toward the camera.");
    expect(describeTimeline({ durationSec: 4, cuts: [], subjects: subjects(-2, 0) })).toBe("Timeline: 0–4 s, one continuous take.");
  });
});
