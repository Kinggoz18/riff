import { describe, expect, it } from "vitest";
import { CAMERA_PRESETS } from "../cameras/presets.js";
import { STYLE_PACKS } from "./packs.js";
import { styleCamera, styleCameras, styleProfile } from "./profile.js";

const DEPTH = ["orbit-left", "orbit-right", "crane-up", "crane-down", "dolly-zoom", "handheld", "handheld-subtle", "phone-vertical"];
const FLAT_STYLES = ["cel", "anime", "comic", "caricature", "pixel"];

describe("a film of flat artwork is made with flat camera moves", () => {
  it("every drawn and pixel style is flat; live action, paint, the 3D render and clay are not", () => {
    for (const pack of STYLE_PACKS) expect(styleProfile(pack.id).flatCamera, pack.id).toBe(FLAT_STYLES.includes(pack.id));
    expect(styleProfile(null).flatCamera).toBe(false);
    expect(FLAT_STYLES.every((id) => STYLE_PACKS.some((pack) => pack.id === id))).toBe(true);
  });
  it("in a flat style no camera pick ends as a move through depth or a shake, and every pick still names a real move", () => {
    const ids = CAMERA_PRESETS.map((row) => row.id);
    for (const style of FLAT_STYLES) for (const id of ids) {
      const made = styleCamera(style, id)!;
      expect(DEPTH, `${style} ${id}`).not.toContain(made);
      expect(ids, `${style} ${id}`).toContain(made);
      // A pick that was already flat is the person's own and stays. In pixel art moving closer grows the pixels, so it holds.
      if (style === "pixel" && ["push-in", "pull-out"].includes(id)) expect(made).toBe("static");
      else if (!DEPTH.includes(id)) expect(made).toBe(id);
    }
  });
  it("every other style keeps every pick", () => {
    for (const style of [null, "watercolor", "painterly", "realistic-3d", "clay", "not-a-pack"]) for (const row of CAMERA_PRESETS) expect(styleCamera(style, row.id)).toBe(row.id);
    expect(styleCamera("cel", null)).toBeNull();
  });
  it("the planner is offered only the picks a style suits, so none is swapped behind its back", () => {
    const ids = CAMERA_PRESETS.map((row) => row.id);
    for (const pack of STYLE_PACKS) {
      const offered = styleCameras(pack.id, ids);
      expect(offered, pack.id).toContain("static");
      for (const id of offered) expect(styleCamera(pack.id, id), `${pack.id} ${id}`).toBe(id);
    }
    for (const id of [null, "realistic", "watercolor", "painterly", "realistic-3d"]) expect(styleCameras(id, ids)).toEqual(ids);
    expect(styleCameras("clay", ids)).not.toContain("orbit-left");
    expect(styleCameras("pixel", ids)).not.toContain("push-in");
  });
  it("a heist plan's camera picks under cel: the crane, the handheld and the orbit become a held frame and a pan", () => {
    expect(["crane-down", "static", "handheld", "push-in", "orbit-left", "pan-right"].map((id) => styleCamera("cel", id))).toEqual(["static", "static", "static", "push-in", "pan-left", "pan-right"]);
  });
  it("the planner and the clip are both told, in every flat style", () => {
    for (const id of FLAT_STYLES) {
      const profile = styleProfile(id);
      expect(profile.clipMotion, id).toMatch(/only holds, pans, tilts or pushes in|a fixed frame or a flat sideways scroll only: no zoom, push in, orbit/i);
      expect(profile.staging, id).toMatch(/only holds, pans, tilts or pushes in on the flat artwork|holds still or scrolls sideways, and never moves closer/);
    }
    for (const id of ["cel", "anime", "comic", "caricature"]) expect(styleProfile(id).clipMotion).toMatch(/hold a clear key pose|poses held|then a held pose/);
    expect(styleProfile("cel").clipMotion).toMatch(/snap to the next with a smear frame/);
    expect(styleProfile("cel").clipMotion).not.toMatch(/steady framing/);
  });
});
