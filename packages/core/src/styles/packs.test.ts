import { describe, expect, it } from "vitest";
import { isRiffError } from "../errors.js";
import { applyLook, applyStyle, stylePack, stylePhrase, STYLE_PACKS } from "./packs.js";

describe("style packs", () => {
  it("ten pack ids", () => {
    const ids = STYLE_PACKS.map((row) => row.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(STYLE_PACKS.filter((row) => row.cover)).toHaveLength(10);
    expect(STYLE_PACKS.map((row) => row.cover)).toEqual(ids.map((id) => `/styles/${id}.webp`));
    expect(ids).toEqual(["cel", "anime", "watercolor", "clay", "comic", "pixel", "painterly", "caricature", "realistic-3d", "realistic"]);
    expect(STYLE_PACKS.map((row) => row.label)).toEqual(["Cel", "Anime", "Watercolor", "Clay", "Comic", "Pixel", "Painterly", "Caricature", "Realistic 3D", "Realistic"]);
    expect(stylePack("cel")?.label).toBe("Cel");
    expect(stylePhrase(null)).toBeNull();
    expect(stylePhrase("nope")).toBeNull();
  });

  it("comic phrase has no halftone word", () => {
    const comic = STYLE_PACKS.find((row) => row.id === "comic");
    expect(comic?.phrase).toBe("printed comic, bold ink shapes, flat color");
    expect(comic?.phrase.toLowerCase()).not.toContain("halftone");
    for (const row of STYLE_PACKS) {
      expect(row.phrase.toLowerCase()).not.toMatch(/\b(halftone|smoke|lightning|storm|confetti)\b/);
    }
  });

  it("applyStyle appends the phrase and throws when the prompt is full", () => {
    expect(applyStyle("a paper boat", null)).toBe("a paper boat");
    expect(applyStyle("a paper boat", "clean ink lines, flat color, cel look")).toBe(
      "a paper boat. clean ink lines, flat color, cel look",
    );
    expect(applyStyle("a paper boat. clean ink lines, flat color, cel look", "chunky pixels, limited color")).toBe(
      "a paper boat. chunky pixels, limited color",
    );
    const full = "x".repeat(1000);
    expect(() => applyStyle(full, "chunky pixels, limited color")).toThrow();
    try {
      applyStyle(full, "chunky pixels, limited color");
    } catch (e) {
      expect(isRiffError(e, "invalid_input")).toBe(true);
    }
  });

  it("applyLook throws when Camera or Style cannot fit", () => {
    expect(applyLook("a paper boat", "push-in", "clean ink lines, flat color, cel look")).toBe(
      "a paper boat. slow push in. clean ink lines, flat color, cel look",
    );
    const room = "boat";
    const cap = `${room}. slow push in`.length;
    expect(() => applyLook(room, "push-in", "clean ink lines, flat color, cel look", cap)).toThrow();
    expect(() => applyLook(room, "push-in", "clean ink lines, flat color, cel look", room.length)).toThrow();
    expect(applyLook("a paper boat. slow push in. clean ink lines, flat color, cel look", "orbit-left", "chunky pixels, limited color")).toBe(
      "a paper boat. orbit left. chunky pixels, limited color",
    );
  });
});

describe("look phrases", () => {
  it("go after the camera move and before the style, and are replaced rather than stacked", () => {
    const once = applyLook("A boat", "push-in", "clean ink lines", 1000, "natural-film");
    expect(once).toBe("A boat. slow push in. 35mm lens, available light, natural skin texture, slight film grain. clean ink lines");
    expect(applyLook(once, "push-in", "clean ink lines", 1000, "street-doc")).toContain("24mm lens");
    expect(applyLook(once, "push-in", "clean ink lines", 1000, "street-doc")).not.toContain("35mm lens");
    expect(applyLook(once, "push-in", "clean ink lines", 1000, null)).toBe("A boat. slow push in. clean ink lines");
    expect(() => applyLook("x".repeat(990), null, null, 1000, "natural-film")).toThrow(/Look/);
  });

  it("a look leaves out its lens when the shot names one, and its handheld feel when the camera holds still", () => {
    const planned = applyLook("Maya smiles. Lens: 85mm.", "push-in", null, 1000, "natural-film");
    expect(planned).toBe("Maya smiles. Lens: 85mm. slow push in. available light, natural skin texture, slight film grain");
    // Applying again strips the shortened look instead of stacking a second one.
    expect(applyLook(planned, "push-in", null, 1000, "natural-film")).toBe(planned);
    const still = applyLook("A quiet street.", "static", null, 1000, "street-doc");
    expect(still).toBe("A quiet street. camera holds still. 24mm lens, practical light, visible film grain");
    expect(applyLook("A quiet street.", "pan-left", null, 1000, "street-doc")).toContain("handheld feel");
  });
});
