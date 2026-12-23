import { describe, expect, it } from "vitest";
import { DEFAULT_HOME_BACKDROP, HOME_BACKDROPS, isHomeBackdrop, parseHomeBackdrop } from "./home-backdrop.js";

describe("the background behind Home", () => {
  it("reads the one saved, and the default when nothing usable is saved", () => {
    for (const { id } of HOME_BACKDROPS) expect(parseHomeBackdrop(id)).toBe(id);
    for (const raw of [null, undefined, "", "lava", 3, { id: "silk" }]) {
      expect(isHomeBackdrop(raw)).toBe(false);
      expect(parseHomeBackdrop(raw)).toBe(DEFAULT_HOME_BACKDROP);
    }
  });

  it("names each once, with words for whoever chooses", () => {
    expect(new Set(HOME_BACKDROPS.map((one) => one.id)).size).toBe(HOME_BACKDROPS.length);
    expect(HOME_BACKDROPS.every((one) => one.label && one.blurb.endsWith("."))).toBe(true);
  });
});
