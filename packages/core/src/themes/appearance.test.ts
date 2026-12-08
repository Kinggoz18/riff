import { describe, expect, it } from "vitest";
import { appearanceChoice, appearanceOf, isAppearance, systemThemeCss, SYSTEM_THEME, DEFAULT_APPEARANCE_CHOICE } from "./appearance.js";
import { RIFF_DARK, RIFF_LIGHT, themeCss } from "./themes.js";

describe("appearance", () => {
  it("reads System, Light and Dark from the one saved theme value, and a theme of the person's own as none of them", () => {
    expect(appearanceOf(null)).toBe("dark");
    expect(DEFAULT_APPEARANCE_CHOICE).toBe(RIFF_DARK.id);
    expect(appearanceOf(SYSTEM_THEME)).toBe("system");
    expect(appearanceOf(RIFF_LIGHT.id)).toBe("light");
    expect(appearanceOf(RIFF_DARK.id)).toBe("dark");
    expect(appearanceOf("my-sunset")).toBeNull();
    for (const look of ["system", "light", "dark"] as const) expect(appearanceOf(appearanceChoice(look))).toBe(look);
    expect(isAppearance("light")).toBe(true);
    expect(isAppearance("riff-light")).toBe(false);
  });

  it("follows the device in CSS alone: dark by default, light inside prefers-color-scheme, so nothing flashes", () => {
    const css = systemThemeCss(RIFF_LIGHT, RIFF_DARK);
    expect(css.startsWith("@media (prefers-color-scheme: light){:root{")).toBe(true);
    expect(css).toContain(`--bg:${RIFF_LIGHT.tokens["--bg"]};`);
    expect(css).toContain("color-scheme:light;");
    // The wordmark turns dark ink inside the same rule, so System gets it too.
    expect(css).toContain("--wordmark-silver:none;--wordmark-ink:inline;");
    expect(themeCss(RIFF_LIGHT)).toContain("--wordmark-ink:inline;");
    expect(themeCss(RIFF_DARK)).toBe("");
    expect(css).not.toContain("<script");
    // A dark theme other than the default is drawn first, outside the media query.
    const custom = { ...RIFF_DARK, id: "deep", tokens: { ...RIFF_DARK.tokens, "--bg": "#000000" } };
    expect(systemThemeCss(RIFF_LIGHT, custom).startsWith(themeCss(custom))).toBe(true);
  });
});
