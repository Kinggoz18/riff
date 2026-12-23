import { contrastRatio, RIFF_DARK, RIFF_LIGHT } from "@riff/core";
import { describe, expect, it } from "vitest";
import { aimAt, follow, irisSize, lightLimit, luminance, opening, OPEN_S, pluck, spring, stir, swing, TEXT_CONTRAST, thread } from "./math";

const hex = (value: string) => [1, 3, 5].map((at) => parseInt(value.slice(at, at + 2), 16)) as [number, number, number];
/** The grey whose luminance is `l`, as a hex colour, so contrast can be checked with core's own ratio. */
const greyOf = (l: number) => {
  const c = l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055;
  const v = Math.round(c * 255).toString(16).padStart(2, "0");
  return `#${v}${v}${v}`;
};

describe("Home backgrounds: following the pointer", () => {
  it("eases toward the target without overshooting: about 60% of the way after its time, over 90% after twice that", () => {
    const s = spring(0);
    let peak = 0;
    for (let i = 0; i < 24; i++) peak = Math.max(peak, follow(s, 100, 1 / 24, 1));
    expect(s.x).toBeGreaterThan(55);
    expect(s.x).toBeLessThan(65);
    for (let i = 0; i < 24; i++) peak = Math.max(peak, follow(s, 100, 1 / 24, 1));
    expect(s.x).toBeGreaterThan(90);
    for (let i = 0; i < 240; i++) peak = Math.max(peak, follow(s, 100, 1 / 24, 1));
    expect(peak).toBeLessThanOrEqual(100);
    expect(s.x).toBeCloseTo(100, 3);
    // It sets off gently: the first frame moves only a little of the way.
    const fresh = spring(0);
    expect(follow(fresh, 100, 1 / 24, 1)).toBeLessThan(5);
  });

  it("moves the same way at any frame rate, and not at all without time passing", () => {
    const slow = spring(0), fast = spring(0);
    for (let i = 0; i < 24; i++) follow(slow, 100, 1 / 24, 0.9);
    for (let i = 0; i < 60; i++) follow(fast, 100, 1 / 60, 0.9);
    expect(Math.abs(slow.x - fast.x)).toBeLessThan(2);
    const still = spring(40);
    expect(follow(still, 100, 0, 0.9)).toBe(40);
  });

  it("aims at rest with no pointer, and part of the way toward one", () => {
    const rest = { x: 600, y: 900 };
    expect(aimAt(rest, null, 0.6)).toEqual(rest);
    expect(aimAt(rest, { x: 200, y: 300 }, 0)).toEqual(rest);
    expect(aimAt(rest, { x: 200, y: 300 }, 0.5)).toEqual({ x: 400, y: 600 });
  });
});

describe("Home iris: opening and fitting the page", () => {
  it("opens once, never closing on the way, and stays open", () => {
    let was = opening(0);
    expect(was).toBeGreaterThan(0.4);
    expect(was).toBeLessThan(0.7);
    for (let t = 0; t <= OPEN_S + 1; t += 0.05) { expect(opening(t)).toBeGreaterThanOrEqual(was); was = opening(t); }
    // Gently at both ends: no lurch as it sets off, none as it arrives.
    expect(opening(0.1) - opening(0)).toBeLessThan(0.001);
    expect(opening(OPEN_S) - opening(OPEN_S - 0.1)).toBeLessThan(0.001);
    expect(opening(OPEN_S)).toBe(1);
    expect(opening(600)).toBe(1);
  });

  it("clears the words and leaves blades in sight on every screen", () => {
    // Stage and words, in the page's pixels, as Home lays them out.
    for (const [w, h, textW, textH] of [[390, 790, 358, 380], [844, 330, 760, 300], [768, 970, 736, 290], [940, 700, 760, 290], [1200, 580, 760, 290], [1360, 840, 760, 290], [1840, 1020, 760, 290], [3760, 2060, 760, 290]] as const) {
      const size = irisSize(w, h, textW, textH), corner = Math.hypot(w, h) / 2;
      // The blades reach at least the outer sixth of the way to the corners...
      expect(size).toBeLessThanOrEqual(corner * 0.84);
      // ...and the words' corners are inside the opening, unless the stage has no room beyond them.
      if (corner * 0.84 > Math.hypot(textW, textH) / 2) expect(size).toBeGreaterThan(Math.hypot(textW, textH) / 2);
    }
  });

  it("opens wider for taller words", () => {
    expect(irisSize(1200, 700, 760, 560)).toBeGreaterThan(irisSize(1200, 700, 760, 290));
  });
});

describe("Home strings: a plucked thread", () => {
  const energy = (s: { u: Float32Array; v: Float32Array }) => s.v.reduce((sum, v) => sum + v * v, 0);
  it("starts where it is plucked, runs along the thread and dies away, with its ends held", () => {
    const s = thread(121);
    pluck(s, 0.5, 400);
    expect(s.u.every((u) => u === 0)).toBe(true);
    swing(s, 0.04, 1.4, 1.5);
    expect(Math.abs(s.u[60]!)).toBeGreaterThan(1);
    expect(Math.abs(s.u[10]!)).toBeLessThan(0.01);
    swing(s, 0.3, 1.4, 1.5);
    expect(Math.abs(s.u[10]!)).toBeGreaterThan(0.1);
    const early = energy(s);
    swing(s, 4, 1.4, 1.5);
    expect(energy(s)).toBeLessThan(early * 0.02);
    expect([s.u[0], s.u[120], s.v[0], s.v[120]]).toEqual([0, 0, 0, 0]);
  });

  it("never grows on its own, at the fastest thread and the longest step a frame may take", () => {
    const s = thread(121);
    pluck(s, 0.3, 1000);
    const start = energy(s);
    for (let i = 0; i < 100; i++) swing(s, 0.1, 1.6, 0);
    expect(energy(s)).toBeLessThan(start * 2.1);
    expect(s.u.every(Number.isFinite)).toBe(true);
  });

  it("moves nothing without time passing", () => {
    const s = thread(121);
    pluck(s, 0.5, 400);
    swing(s, 0, 1.4, 1.5);
    expect(s.u.every((u) => u === 0)).toBe(true);
  });
});

describe("Home beam: stirring dust", () => {
  const moving = { x: 0, y: 0, vx: 10, vy: 0 };
  it("leaves dust alone when the pointer rests or is far away", () => {
    const near = { x: 20, y: 5, vx: 0, vy: 0 };
    stir(near, { ...moving, vx: 0 }, 100, 1);
    expect(near).toEqual({ x: 20, y: 5, vx: 0, vy: 0 });
    const far = { x: 900, y: 0, vx: 0, vy: 0 };
    stir(far, moving, 100, 1);
    expect(far.vx).toBe(0);
    expect(far.vy).toBe(0);
  });

  it("pushes dust ahead of the pointer onward, and parts dust beside its path to either side", () => {
    const ahead = { x: 30, y: 0, vx: 0, vy: 0 };
    stir(ahead, moving, 100, 1);
    expect(ahead.vx).toBeGreaterThan(0);
    expect(ahead.vy).toBeCloseTo(0, 9);
    const above = { x: 0, y: -30, vx: 0, vy: 0 }, below = { x: 0, y: 30, vx: 0, vy: 0 };
    stir(above, moving, 100, 1);
    stir(below, moving, 100, 1);
    expect(above.vy).toBeLessThan(0);
    expect(below.vy).toBeGreaterThan(0);
    expect(above.vy).toBeCloseTo(-below.vy, 9);
    expect(above.vx).toBeCloseTo(below.vx, 9);
  });

  it("stirs nearer dust more", () => {
    const close = { x: 10, y: 10, vx: 0, vy: 0 }, away = { x: 60, y: 60, vx: 0, vy: 0 };
    stir(close, moving, 100, 1);
    stir(away, moving, 100, 1);
    expect(Math.hypot(close.vx, close.vy)).toBeGreaterThan(Math.hypot(away.vx, away.vy));
  });
});

describe("Home backgrounds: how bright the light may get", () => {
  it("measures luminance as core's contrast check does", () => {
    for (const theme of [RIFF_DARK, RIFF_LIGHT]) {
      const bg = theme.tokens["--bg"], muted = theme.tokens["--muted"];
      const [hi, lo] = [luminance(hex(bg)), luminance(hex(muted))].sort((a, b) => b - a) as [number, number];
      expect((hi + 0.05) / (lo + 0.05)).toBeCloseTo(contrastRatio(bg, muted), 6);
    }
  });

  it("stops where quiet text still reads above AA, in both built-in looks", () => {
    for (const theme of [RIFF_DARK, RIFF_LIGHT]) {
      const light = theme.scheme === "light";
      const muted = theme.tokens["--muted"], bg = theme.tokens["--bg"];
      const limit = lightLimit(hex(muted), hex(bg), light);
      // There is room to light the page...
      if (light) expect(limit).toBeLessThan(luminance(hex(bg)) - 0.1);
      else expect(limit).toBeGreaterThan(luminance(hex(bg)) * 4);
      // ...and at the limit quiet text keeps the margin over AA.
      const ratio = contrastRatio(muted, greyOf(limit));
      expect(ratio).toBeGreaterThanOrEqual(4.5);
      expect(ratio).toBeCloseTo(TEXT_CONTRAST, 1);
    }
  });

  it("leaves no room at all in a theme whose quiet text is already near the line", () => {
    expect(lightLimit([110, 110, 110], [30, 30, 30], false)).toBeCloseTo(luminance([30, 30, 30]), 9);
    expect(lightLimit([120, 120, 120], [230, 230, 230], true)).toBeCloseTo(luminance([230, 230, 230]), 9);
  });
});
