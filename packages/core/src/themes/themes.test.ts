import { describe, expect, it } from "vitest";
import { BUILT_IN_THEMES, contrastRatio, failingContrast, parseTheme, RIFF_DARK, themeCss } from "./themes.js";

describe("themes", () => {
  it("ships a dark and a light theme that both pass the contrast bar", () => {
    expect(BUILT_IN_THEMES.map((t) => t.id)).toEqual(["riff-dark", "riff-light"]);
    for (const theme of BUILT_IN_THEMES) expect(failingContrast(theme.tokens), theme.id).toBeNull();
  });

  it("measures contrast", () => {
    expect(contrastRatio("#000", "#fff")).toBeCloseTo(21, 0);
    expect(contrastRatio("#777", "#777")).toBe(1);
  });

  it("reads a theme, filling what it leaves out from the built-in theme of its scheme", () => {
    const theme = parseTheme({ id: "paper", label: "Paper", scheme: "light", tokens: { "--bg": "#FAF7F0" } });
    expect(theme.tokens["--bg"]).toBe("#FAF7F0");
    expect(theme.tokens["--text"]).toBe("#121217");
    expect(themeCss(theme)).toContain("--bg:#FAF7F0;");
    expect(themeCss(theme)).toContain("color-scheme:light;");
    expect(themeCss(RIFF_DARK)).toBe("");
  });

  it("refuses what it cannot trust, and a theme that is hard to read, naming the pair", () => {
    expect(() => parseTheme({ id: "xx", scheme: "dark", tokens: { "--font-sans": "Comic Sans" } })).toThrow(/not a token/);
    expect(() => parseTheme({ id: "xx", scheme: "dark", tokens: { "--bg": "url(javascript:alert(1))" } })).toThrow(/not a valid colour/);
    expect(() => parseTheme({ id: "xx", scheme: "dark", tokens: { "--bg": "#111" ,"--text": "#222" } })).toThrow(/text on the background is/);
    expect(() => parseTheme({ id: "riff-dark", scheme: "dark" })).toThrow(/already used/);
    expect(() => parseTheme({ id: "xx" })).toThrow(/dark or light/);
    expect(() => parseTheme({ id: "xx", scheme: "dark", tokens: { "--chrome": "red; } body { display:none" } })).toThrow(/gradient/);
  });
});
