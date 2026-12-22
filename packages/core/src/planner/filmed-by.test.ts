import { describe, expect, it } from "vitest";
import { STYLE_PACKS } from "../styles/packs.js";
import { styleProfile } from "../styles/profile.js";
import { lookWithoutDevice, namesFilmingDevice, plannedLook, withoutFilmingDevice } from "./filmed-by.js";

describe("a look never names what films it", () => {
  it("the T1 look keeps its framing and feel, and loses the device", () => {
    expect(withoutFilmingDevice("phone camera wide, slight distortion at edges")).toBe("wide, slight distortion at edges");
    expect(withoutFilmingDevice("natural phone footage feel")).toBe("natural handheld footage feel");
  });
  it("every way of naming a device goes", () => {
    const looks = ["shot on an iPhone, soft daylight", "filmed with a GoPro, wide", "webcam look, flat light", "smartphone selfie cam, close", "handheld, shot on a phone", "DSLR, shallow focus", "front-facing camera, arm's length", "as if filmed on a phone; warm grade", "mobile phone video quality", "drone, high and wide"];
    for (const look of looks) {
      const out = withoutFilmingDevice(look);
      expect(namesFilmingDevice(out), `${look} -> ${out}`).toBe(false);
      expect(out, look).not.toMatch(/^[,; ]|[,; ]$|,,|  | ,/);
      expect(out.length, look).toBeGreaterThan(0);
    }
    expect(withoutFilmingDevice("handheld, shot on a phone")).toBe("handheld");
    expect(withoutFilmingDevice("webcam look, flat light")).toBe("fixed, eye level look, flat light");
  });
  it("a look that names no device is left exactly as written", () => {
    for (const look of ["35mm, shallow focus, warm grade", "handheld at arm's length", "soft window light; muted teal and amber", "microphone on the desk"]) expect(withoutFilmingDevice(look)).toBe(look);
  });
  it("cleans every field of a look", () => {
    expect(lookWithoutDevice({ palette: "warm", lens: "phone camera wide", light: "", texture: "natural phone footage feel", grade: "" })).toEqual({ palette: "warm", lens: "wide", light: "", texture: "natural handheld footage feel", grade: "" });
  });
});

describe("a look the plan wrote, in the film's own style", () => {
  const look = { palette: "slate greys, one warm accent", lens: "35mm, phone camera feel", light: "storm light", texture: "fine grain", grade: "cool and contrasty" };
  it("keeps lens, texture and grade for live action, without what films it", () => {
    expect(plannedLook(look, null)).toMatchObject({ palette: look.palette, light: look.light, texture: "fine grain", grade: "cool and contrasty" });
    expect(plannedLook(look, null).lens).toContain("35mm");
    expect(plannedLook(look, null).lens).not.toMatch(/phone/);
  });
  it("is only colours and light in every style that finishes a picture its own way", () => {
    for (const { id } of STYLE_PACKS) {
      const own = plannedLook(look, id);
      if (styleProfile(id).lensLooks) expect(own.lens, id).toContain("35mm");
      else expect(own, id).toEqual({ palette: look.palette, light: look.light, lens: "", texture: "", grade: "" });
    }
  });
});
