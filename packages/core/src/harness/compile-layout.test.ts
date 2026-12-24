import { describe, expect, it } from "vitest";
import { compileShot } from "./compile.js";
import { layoutClause, resolveProfile } from "./profiles/index.js";
import type { ShotSpec } from "./spec.js";

const spec: Partial<ShotSpec> = {
  shotType: "wide", camera: { motion: "slow push in", lens: "35mm", viewpoint: "low angle" },
  subjects: [{ label: "Alex", action: "walks" }], beats: [], durationSec: 6, aspect: "16:9", userText: "Alex crosses the street",
};
const run = (modelId: string, hasLayoutGuide: boolean, extra: Record<string, unknown> = {}) =>
  compileShot({ userText: "Alex crosses the street at dusk", spec, modelId, hasLayoutGuide, room: 1500, ...extra });

describe("compile with a layout clip", () => {
  it("leaves out camera, lens, viewpoint and shot-type words the clip already carries, and says why", () => {
    const withClip = run("minimax/h3-max/3d-to-video", true);
    const without = run("minimax/h3-max/3d-to-video", false);
    expect(without.prompt).toMatch(/Wide shot|35mm|slow push in|Low angle/i);
    expect(withClip.prompt).not.toMatch(/Wide shot\.|35mm lens|Camera: slow push in|Low angle view/i);
    expect(withClip.notes.join(" ")).toMatch(/layout clip carries the camera/i);
  });
  it("always says what the clip is for, in instructions rather than bans", () => {
    const r = run("minimax/h3-max/3d-to-video", true);
    expect(r.prompt).toMatch(/supplies only the camera, blocking, relative positions, timing and occlusion/);
    expect(r.prompt).toMatch(/Each stand-in appears as its real subject, with real materials and natural light/);
    expect(r.prompt).not.toMatch(/Do not show/);
    expect(r.additions.some((a) => a.id === "layout-guide")).toBe(true);
  });
  it("keeps the user's words exactly, in front", () => {
    expect(run("minimax/h3-max/3d-to-video", true).prompt.startsWith("Alex crosses the street at dusk")).toBe(true);
  });
  it("names the clip the way each family expects", () => {
    expect(run("minimax/h3-max/3d-to-video", true).prompt).toContain("The layout video supplies");
    expect(run("minimax/h3-max/reference-to-video", true).prompt).toContain("Video 1 supplies");
    expect(run("alibaba/wan-3.0/reference-to-video", true).prompt).toContain("Video 1 supplies");
    expect(run("bytedance/seedance-2.5/reference-to-video", true).prompt).toContain("@Video1 supplies");
  });
  it("sends a negative only where the model has a negative field, and says so where it does not", () => {
    const wan = run("alibaba/wan-3.0/reference-to-video", true);
    expect(wan.negative).toMatch(/grey stand-in shapes/);
    const h3 = run("minimax/h3-max/3d-to-video", true);
    expect(h3.negative).toBeUndefined();
    expect(h3.notes.join(" ")).toMatch(/no negative field/i);
  });
  it("the layout sentence is the last thing dropped when the prompt is tight", () => {
    const tight = compileShot({ userText: "Alex crosses the street at dusk", spec: { ...spec, avoid: [] }, modelId: "minimax/h3-max/3d-to-video", hasLayoutGuide: true, photoreal: true, room: layoutClause({ reference: "scene-intent", acceptsSeed: false }).length + 4 });
    expect(tight.prompt).toMatch(/supplies only the camera/);
    expect(tight.dropped.map((d) => d.id)).not.toContain("layout-guide");
  });
  it("without a layout clip nothing changes", () => {
    const a = run("alibaba/wan-3.0/reference-to-video", false);
    expect(a.additions.some((x) => x.id === "layout-guide")).toBe(false);
    expect(a.notes.join(" ")).not.toMatch(/layout/i);
  });
});

describe("layout profiles", () => {
  it("the 3D route has its own profile with no seed and a 2000 character intent", () => {
    const p = resolveProfile("minimax/h3-max/3d-to-video");
    expect(p.id).toBe("minimax-3d");
    expect(p.layout).toMatchObject({ reference: "scene-intent", promptMax: 2000, acceptsSeed: false });
  });
  it("the other MiniMax route keeps its profile and gains a layout style", () => {
    const p = resolveProfile("minimax/h3-max/reference-to-video");
    expect(p.id).toBe("minimax-h3-max");
    expect(p.layout?.reference).toBe("numbered");
  });
  it("a model with no layout style gets none", () => {
    expect(resolveProfile("kwaivgi/kling-v4.0").layout).toBeUndefined();
  });
});
