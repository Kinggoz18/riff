import { describe, expect, it } from "vitest";
import { finishIsOn, parseFinish, resolveFinish } from "./finish.js";

describe("finish options", () => {
  it("off runs nothing, natural runs the five steps", () => {
    expect(resolveFinish(undefined)).toEqual({ loudness: false, colourMatch: false, grade: false, grain: false, deflicker: false });
    expect(Object.values(resolveFinish({ mode: "natural" })).every(Boolean)).toBe(true);
  });

  it("a step set by hand wins over the mode", () => {
    expect(resolveFinish({ mode: "natural", steps: { grain: false } })).toMatchObject({ loudness: true, grain: false });
    expect(resolveFinish({ mode: "off", steps: { loudness: true } })).toMatchObject({ loudness: true, grade: false });
  });

  it("parses a body, drops an empty finish, and refuses nonsense", () => {
    expect(parseFinish(undefined)).toBeUndefined();
    expect(parseFinish({ mode: "off" })).toBeUndefined();
    expect(parseFinish({ mode: "natural" })).toEqual({ mode: "natural" });
    expect(parseFinish({ mode: "off", steps: { loudness: true } })).toEqual({ mode: "off", steps: { loudness: true } });
    expect(() => parseFinish({ mode: "loud" })).toThrow();
    expect(() => parseFinish({ mode: "natural", steps: { grain: "yes" } })).toThrow();
    expect(() => parseFinish("natural")).toThrow();
    expect(finishIsOn({ mode: "natural" })).toBe(true);
  });
});

import { defaultFinish } from "./finish.js";

describe("default finish for realism", () => {
  it("starts photoreal projects at Natural and leaves everything else Off", () => {
    expect(defaultFinish(true, undefined)).toEqual({ mode: "natural" });
    expect(defaultFinish(false, undefined)).toBeUndefined();
    expect(defaultFinish(true, { mode: "off" })).toEqual({ mode: "off" });
  });
});
