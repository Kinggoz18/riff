import { afterEach, describe, expect, it, vi } from "vitest";
import { beam } from "./beam";
import { FRAME_MS, IDLE_MS, run, scaleFor, STILL_AT, type Input, type Scene, type Stage } from "./runner";
import { iris } from "./iris";
import { silk } from "./silk";
import { strings } from "./strings";

// A small stand-in for the browser: frames run only when a test steps them, and observers are kept so a test can call them.
function browser({ reduced = false, light = false, ratio = 1 } = {}) {
  const frames = new Map<number, FrameRequestCallback>();
  let nextFrame = 1, clock = 0;
  const listeners = new Map<string, Set<(event: unknown) => void>>();
  const observers: { intersect?: (entries: Array<{ isIntersecting: boolean }>) => void; mutate: Array<() => void>; scheme?: () => void; resize?: () => void; watched: unknown[] } = { mutate: [], watched: [] };
  const doc = {
    hidden: false,
    documentElement: {},
    getElementById: () => ({}),
    addEventListener: (type: string, fn: (event: unknown) => void) => { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type)!.add(fn); },
    removeEventListener: (type: string, fn: (event: unknown) => void) => listeners.get(type)?.delete(fn),
  };
  let scheme = light ? "light" : "dark";
  vi.stubGlobal("document", Object.assign(doc, { body: {} }));
  vi.stubGlobal("navigator", { hardwareConcurrency: 8 });
  vi.stubGlobal("window", { devicePixelRatio: ratio });
  vi.stubGlobal("performance", { now: () => clock });
  vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) => { frames.set(nextFrame, fn); return nextFrame++; });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("reduced-motion") ? reduced : false,
    addEventListener: (_: string, fn: () => void) => { if (query.includes("color-scheme")) observers.scheme = fn; },
    removeEventListener: () => {},
  }));
  vi.stubGlobal("getComputedStyle", () => ({ colorScheme: scheme, getPropertyValue: (name: string) => ({ "--hot": scheme === "light" ? "#C2117A" : "#FF3FA4" } as Record<string, string>)[name] ?? "" }));
  vi.stubGlobal("ResizeObserver", class { constructor(fn: () => void) { observers.resize = fn; } observe(el: unknown) { observers.watched.push(el); } disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { constructor(fn: (entries: Array<{ isIntersecting: boolean }>) => void) { observers.intersect = fn; } observe() {} disconnect() {} });
  vi.stubGlobal("MutationObserver", class { constructor(fn: () => void) { observers.mutate.push(fn); } observe() {} disconnect() {} });
  // Home's canvas sits 100 px in and 50 px down the page, and draws at half its size on the page.
  const page = { left: 100, top: 50, width: 800, height: 500 };
  const canvas = { width: 0, height: 0, dataset: {} as Record<string, string>, getBoundingClientRect: () => ({ ...page }), getContext: () => null } as unknown as HTMLCanvasElement;
  return {
    canvas,
    page,
    /** The page is laid out again: the canvas or the words over it changed size. */
    laidOut: () => observers.resize?.(),
    watched: observers.watched,
    pending: () => frames.size,
    /** Moves time on and runs the frames waiting for it. */
    step(ms: number) { clock += ms; const due = [...frames.values()]; frames.clear(); for (const fn of due) fn(clock); },
    hide(hidden: boolean) { doc.hidden = hidden; for (const fn of listeners.get("visibilitychange") ?? []) fn({}); },
    onScreen(shown: boolean) { observers.intersect?.([{ isIntersecting: shown }]); },
    look(next: "light" | "dark") { scheme = next; observers.scheme?.(); },
    /** Someone moves the pointer, types or scrolls. A pointer event is a mouse in the middle of the page unless `event` says otherwise. */
    touch(type = "pointermove", event: Record<string, unknown> = {}) {
      const full = { type, pointerType: "mouse", clientX: 500, clientY: 300, relatedTarget: document.body, ...event };
      for (const fn of listeners.get(type) ?? []) fn(full);
    },
    /** How many listeners the page has for an event. */
    heard: (type: string) => listeners.get(type)?.size ?? 0,
    /** Runs frames every 1/24 s for `ms`. */
    play(ms: number) { for (let at = 0; at < ms; at += 1000 / 24) this.step(1000 / 24); },
  };
}

function scene() {
  const drawn: number[] = [];
  const inputs: Input[] = [];
  const themes: boolean[] = [];
  const sizes: Stage[] = [];
  const made: Scene = { resize: (stage) => { sizes.push(stage); }, draw: (t, input) => { drawn.push(t); inputs.push(input); }, theme: (p) => { themes.push(p.light); } };
  return { factory: { start: () => made, sharp: false }, made, drawn, inputs, themes, sizes };
}

afterEach(() => { vi.unstubAllGlobals(); });

describe("Home backdrop loop", () => {
  it("draws one still frame and never loops for people who ask for reduced motion, and does not follow the pointer", () => {
    const b = browser({ reduced: true });
    const s = scene();
    const running = run(b.canvas, s.factory);
    expect(running).not.toBeNull();
    expect(s.drawn).toEqual([STILL_AT]);
    expect(s.inputs).toEqual([{ dt: 0, pointer: null }]);
    expect(b.pending()).toBe(0);
    expect(b.heard("pointerout")).toBe(0);
    b.touch("pointermove");
    b.step(1000);
    expect(s.drawn).toEqual([STILL_AT]);
    running!.stop();
  });

  it("tells the scene where a mouse is over the canvas, in canvas pixels, until it leaves the page", () => {
    const b = browser();
    const s = scene();
    const running = run(b.canvas, s.factory)!;
    b.step(50);
    expect(s.inputs.at(-1)!.pointer).toBeNull();
    // The mouse at (500, 300) on the page is (400, 250) on the canvas, which draws at half size.
    b.touch("pointermove", { clientX: 500, clientY: 300 });
    b.step(50);
    expect(s.inputs.at(-1)!.pointer).toEqual({ x: 200, y: 125, touch: false });
    expect(s.inputs.at(-1)!.dt).toBeCloseTo(0.05, 5);
    // Moving between elements on the page is not leaving it; leaving the window is.
    b.touch("pointerout", { relatedTarget: document.body });
    b.step(50);
    expect(s.inputs.at(-1)!.pointer).not.toBeNull();
    b.touch("pointerout", { relatedTarget: null });
    b.step(50);
    expect(s.inputs.at(-1)!.pointer).toBeNull();
    running.stop();
    expect(b.heard("pointermove")).toBe(0);
    expect(b.heard("pointerout")).toBe(0);
  });

  it("follows a finger only while it touches", () => {
    const b = browser();
    const s = scene();
    const running = run(b.canvas, s.factory)!;
    // A finger moving without touching is not a thing; one that touches is followed, gently (the scene is told it is a finger).
    b.touch("pointermove", { pointerType: "touch", clientX: 300, clientY: 150 });
    b.step(50);
    expect(s.inputs.at(-1)!.pointer).toBeNull();
    b.touch("pointerdown", { pointerType: "touch", clientX: 300, clientY: 150 });
    b.step(50);
    expect(s.inputs.at(-1)!.pointer).toEqual({ x: 100, y: 50, touch: true });
    b.touch("pointermove", { pointerType: "touch", clientX: 340, clientY: 190 });
    b.step(50);
    expect(s.inputs.at(-1)!.pointer).toEqual({ x: 120, y: 70, touch: true });
    // Lifting the finger, or the page taking the touch over to scroll, lets it go.
    b.touch("pointercancel", { pointerType: "touch" });
    b.step(50);
    expect(s.inputs.at(-1)!.pointer).toBeNull();
    running.stop();
  });

  it("gives the scene the time between frames, capped so a late frame does not throw the light across the page", () => {
    const b = browser();
    const s = scene();
    const running = run(b.canvas, s.factory)!;
    b.step(1000 / 24);
    b.step(1000 / 24);
    expect(s.inputs.at(-1)!.dt).toBeCloseTo(1 / 24, 5);
    b.step(900);
    expect(s.inputs.at(-1)!.dt).toBe(0.1);
    running.stop();
  });

  it("stops drawing while the tab is hidden or Home is off screen, and goes on where it left off", () => {
    const b = browser();
    const s = scene();
    const running = run(b.canvas, s.factory)!;
    b.step(100);
    b.step(100);
    const before = s.drawn.length;
    expect(before).toBeGreaterThan(1);
    b.hide(true);
    expect(b.pending()).toBe(0);
    b.step(5000);
    expect(s.drawn.length).toBe(before);
    b.hide(false);
    b.step(50);
    expect(s.drawn.length).toBe(before + 1);
    // Time stood still while hidden: the next frame is moments after the last, not five seconds on.
    expect(s.drawn.at(-1)! - s.drawn.at(-2)!).toBeLessThan(0.3);
    b.onScreen(false);
    expect(b.pending()).toBe(0);
    b.onScreen(true);
    expect(b.pending()).toBe(1);
    running.stop();
  });

  it("rests while held (a dialog over Home, typing) and moves again only when every hold is let go", () => {
    const b = browser();
    const s = scene();
    const running = run(b.canvas, s.factory)!;
    running.hold("dialog", true);
    running.hold("typing", true);
    expect(b.pending()).toBe(0);
    running.hold("dialog", false);
    expect(b.pending()).toBe(0);
    running.hold("typing", false);
    expect(b.pending()).toBe(1);
    running.stop();
    expect(b.pending()).toBe(0);
  });

  it("settles to a still frame after a while with no input, and moves again on the next input", () => {
    const b = browser();
    const s = scene();
    const running = run(b.canvas, s.factory)!;
    b.play(IDLE_MS - 1000);
    expect(b.pending()).toBe(1);
    // A moment before it would settle, someone moves the pointer: the full wait starts again.
    b.touch();
    b.play(IDLE_MS - 1000);
    expect(b.pending()).toBe(1);
    // Then nobody does: it slows over a few seconds rather than freezing mid-move, and the loop stops.
    b.play(8000);
    expect(b.pending()).toBe(0);
    expect(b.canvas.dataset.held).toBe("");
    const [before, last] = s.drawn.slice(-2);
    expect(last! - before!).toBeLessThan(0.001);
    const drawn = s.drawn.length;
    b.step(60_000);
    expect(s.drawn.length).toBe(drawn);
    // Any input wakes it, a key or a scroll as much as the pointer; it picks up from the still frame and eases back to speed.
    b.touch("keydown");
    expect(b.pending()).toBe(1);
    expect(b.canvas.dataset.held).toBeUndefined();
    b.play(4000);
    const moving = s.drawn.slice(-2);
    expect(moving[0]).toBeGreaterThanOrEqual(last!);
    expect(moving[1]! - moving[0]!).toBeGreaterThan(0.03);
    running.stop();
  });

  it("takes the new colours when the look changes, without starting again", () => {
    const b = browser();
    const s = scene();
    const running = run(b.canvas, s.factory)!;
    b.look("light");
    expect(s.themes).toEqual([true]);
    running.stop();
  });

  it("tells the scene its size before the first frame, even a size the canvas already had", () => {
    const b = browser();
    // The canvas draws at half its 800 x 500 size on the page: 400 x 250, which it happens to be already.
    Object.assign(b.canvas, { width: 400, height: 250 });
    const s = scene();
    const running = run(b.canvas, s.factory)!;
    expect(s.sizes).toEqual([{ width: 400, height: 250, scale: 0.5, words: { x: 200, y: 125, w: 0, h: 0 } }]);
    expect(s.drawn).toEqual([0]);
    running.stop();
  });

  it("fits the scene to the words it sits behind, and again when they or the screen change, drawing at once so nothing blinks", () => {
    const b = browser();
    const s = scene();
    const text = { left: 300, top: 150, width: 400, height: 200 };
    const column = {};
    const words = { getBoundingClientRect: () => ({ ...text }), parentElement: column } as unknown as Element;
    const running = run(b.canvas, s.factory, words)!;
    expect(b.watched).toEqual([b.canvas, words, column]);
    // Their middle is (500, 250) on the page, so (400, 200) on the canvas, which draws at half size.
    expect(s.sizes).toEqual([{ width: 400, height: 250, scale: 0.5, words: { x: 200, y: 100, w: 200, h: 100 } }]);
    b.laidOut();
    expect(s.sizes).toHaveLength(1);
    // The composer grows under a long prompt.
    text.height = 280;
    const drawn = s.drawn.length;
    b.laidOut();
    expect(s.sizes.at(-1)!.words).toEqual({ x: 200, y: 120, w: 200, h: 140 });
    expect(s.drawn).toHaveLength(drawn + 1);
    expect(s.inputs.at(-1)!.dt).toBe(0);
    // Something added below the composer moves it up, without changing its size.
    text.top = 110;
    b.laidOut();
    expect(s.sizes.at(-1)!.words).toEqual({ x: 200, y: 100, w: 200, h: 140 });
    // A phone turned on its side.
    Object.assign(b.page, { width: 500, height: 800 });
    b.laidOut();
    expect(s.sizes.at(-1)).toMatchObject({ width: 250, height: 400 });
    expect([b.canvas.width, b.canvas.height]).toEqual([250, 400]);
    running.stop();
  });

  it("draws every frame the screen shows only while something moves quickly", () => {
    const b = browser();
    const s = scene();
    let quick = true;
    s.made.quick = () => quick;
    const running = run(b.canvas, s.factory)!;
    const drawnIn = (ms: number) => { const from = s.drawn.length; for (let at = 0; at < ms; at += 1000 / 60) b.step(1000 / 60); return s.drawn.length - from; };
    expect(drawnIn(1000)).toBeGreaterThan(55);
    quick = false;
    expect(drawnIn(1000)).toBeLessThanOrEqual(Math.ceil(1000 / FRAME_MS) + 1);
    running.stop();
  });

  it("does not start without WebGL, so Home shows the still picture instead", () => {
    for (const backdrop of [iris, strings, silk, beam]) {
      const b = browser();
      expect(run(b.canvas, backdrop)).toBeNull();
      expect(b.pending()).toBe(0);
    }
  });
});

describe("how finely a background is drawn", () => {
  it("draws soft light at half the page's resolution or less, whatever the screen", () => {
    expect(scaleFor(false, false, 1360, 840, 2)).toBe(0.5);
    expect(scaleFor(false, true, 390, 790, 3)).toBe(0.35);
  });

  it("draws fine edges at the screen's own resolution where it is affordable, and never more than its budget", () => {
    expect(scaleFor(true, false, 1360, 840, 1)).toBe(1);
    // A phone's sharp screen gets more than a pixel for each of the page's, so edges are clean on it.
    expect(scaleFor(true, true, 390, 790, 3)).toBeGreaterThan(1.5);
    for (const [w, h] of [[1360, 840], [1840, 1020], [2480, 1380], [3760, 2060]] as const) {
      const scale = scaleFor(true, false, w, h, 2);
      if (scale > 0.5) expect(w * h * scale * scale).toBeLessThanOrEqual(2_000_001);
    }
  });
});
