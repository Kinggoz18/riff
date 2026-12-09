// The loop behind Home's moving background. It draws at most 24 frames a second (film's own rate; the motion is slow enough that
// more would only cost power), at a lowered resolution, and only while nothing holds it: it stops while Home is off screen, the tab
// is hidden, or a caller holds it (a dialog over Home, typing in the composer). When nobody has touched the page for a while it
// slows to a still frame and stops, and the next input starts it again, so a Home left open costs nothing. People who ask for
// reduced motion get one still frame. A scene draws over Home's own CSS gradient, which stays the first frame: the canvas fades in, so nothing pops.
// The scene also hears where the pointer is (a mouse over the page, or a finger on it) so the light can answer it. The canvas never
// takes the pointer: the runner listens on the document as events pass, passively, so clicks, taps, typing and scrolling are untouched.

type RGB = [number, number, number];
/** The theme's colours, and whether the look is light (from `color-scheme`, which is right under System too). */
export type Palette = { hot: RGB; volt: RGB; amber: RGB; peach: RGB; text: RGB; muted: RGB; bg: RGB; light: boolean };
export type Quality = { scale: number; lite: boolean };
/** Where the pointer is over the canvas, in canvas pixels from its top left, and whether it is a finger rather than a mouse or pen. */
export type Pointer = { x: number; y: number; touch: boolean };
export type Input = {
  /** Seconds on the clock since the last frame drawn; 0 on the first frame after a start, a resume, or a redraw of the same moment. */
  dt: number;
  /** Null when no mouse is over the page and no finger is on it, and always for reduced motion. */
  pointer: Pointer | null;
};
export type Scene = {
  /** Called when the canvas is (re)sized, in canvas pixels. */
  resize(width: number, height: number): void;
  /** Draws the frame at `t` seconds (scene time, which slows to a stop as the motion settles). */
  draw(t: number, input: Input): void;
  /** The look changed (Settings, or the device under System): take the new colours. */
  theme(palette: Palette): void;
  dispose?(): void;
};
export type SceneFactory = (canvas: HTMLCanvasElement, palette: Palette, quality: Quality) => Scene | null;
export type Running = { stop(): void; hold(reason: string, on: boolean): void };

export const FRAME_MS = 1000 / 24;
/** The moment a still frame shows, for reduced motion: the dust is spread out and the haze is mid-drift. */
export const STILL_AT = 12;
/** How long the page goes without input before the motion settles to a still frame. */
export const IDLE_MS = 30_000;
/** How quickly the motion slows to a stop, or picks up again (seconds; it is near still after about four of these). */
const EASE_S = 0.8;
/** Input that wakes the motion, heard on the document as it passes (scroll and focus do not bubble). */
const INPUT = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart", "scroll", "focusin"] as const;
/** Where the pointer is: a mouse moving over the page, a finger touching it, and either one leaving. */
const POINTER = ["pointermove", "pointerdown", "pointerup", "pointercancel", "pointerout"] as const;
/** The longest step the scene is given between two frames, so a late frame does not throw the light across the page. */
const MAX_DT = 0.1;

function rgb(value: string, fallback: RGB): RGB {
  const hex = value.trim().match(/^#([0-9a-f]{6})$/i)?.[1];
  if (!hex) return fallback;
  return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];
}

/** The theme's colours: every colour a scene draws is one of these tokens, so each look and theme carries over with no code. */
export function readPalette(el: Element): Palette {
  const css = getComputedStyle(el);
  const light = getComputedStyle(document.documentElement).colorScheme.trim() === "light";
  const token = (name: string, fallback: RGB) => rgb(css.getPropertyValue(name), fallback);
  return {
    hot: token("--hot", [255, 63, 164]), volt: token("--volt", [124, 255, 58]), amber: token("--amber", [255, 176, 32]), peach: token("--peach", [245, 154, 74]),
    text: token("--text", [242, 242, 245]), muted: token("--muted", [154, 154, 168]), bg: token("--bg", [10, 10, 12]), light,
  };
}

/**
 * Calls `changed` when the look may have changed: the device switches light and dark (under System the theme follows it in CSS),
 * or the person picks a look in Settings (the theme's <style id="riff-theme"> is rewritten).
 */
function watchTheme(changed: () => void): () => void {
  const scheme = matchMedia("(prefers-color-scheme: light)");
  scheme.addEventListener("change", changed);
  const sheet = new MutationObserver(changed);
  const style = document.getElementById("riff-theme");
  if (style) sheet.observe(style, { childList: true, characterData: true, subtree: true });
  sheet.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "style", "class"] });
  return () => { scheme.removeEventListener("change", changed); sheet.disconnect(); };
}

/** Phones and machines with few cores draw less. The canvas never draws above half the page's CSS resolution, whatever the screen's pixel ratio. */
export function readQuality(): Quality {
  const narrow = matchMedia("(max-width: 640px)").matches;
  const cores = navigator.hardwareConcurrency || 4;
  const lite = narrow || cores <= 4;
  return { scale: lite ? 0.35 : 0.5, lite };
}

/** Starts the scene on the canvas. Null when it cannot start (no WebGL): the caller then shows the still fallback. */
export function run(canvas: HTMLCanvasElement, factory: SceneFactory): Running | null {
  const quality = readQuality();
  const scene = factory(canvas, readPalette(canvas), quality);
  if (!scene) return null;
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  // Everything that stops the loop is a hold, the hidden tab included: by the time the page hears it was hidden, `document.hidden`
  // already says so, so it cannot tell whether the loop was running from the document itself.
  const holds = new Set<string>(document.hidden ? ["hidden"] : []);
  // Scene time moves only while frames are drawn, at `rate` (1 is full speed, 0 is still), so a held loop picks up where it left
  // off and settling is a slowing of time, not a jump. `prev` is the last frame drawn, 0 right after a start or a resume.
  let frame = 0, prev = performance.now(), time = 0, rate = 1, target = 1, lastInput = performance.now();
  const free = () => holds.size === 0 && !still;
  // The pointer, as the last event left it (page coordinates), and where the canvas is on the page, read again only after the
  // pointer, the page or the canvas moved, at most once a frame and never inside an event.
  let spot: { x: number; y: number; touch: boolean } | null = null, box: { left: number; top: number; width: number; height: number } | null = null;
  const pointer = (): Pointer | null => {
    if (!spot) return null;
    box ??= canvas.getBoundingClientRect();
    if (!box.width || !box.height) return null;
    return { x: (spot.x - box.left) * (canvas.width / box.width), y: (spot.y - box.top) * (canvas.height / box.height), touch: spot.touch };
  };
  const input = (dt: number): Input => ({ dt: Math.min(MAX_DT, dt), pointer: still ? null : pointer() });
  const tick = (at: number) => {
    frame = 0;
    const dt = prev ? at - prev : FRAME_MS;
    if (dt >= FRAME_MS - 1) {
      const seconds = prev ? dt / 1000 : 0;
      prev = at;
      if (target === 1 && at - lastInput >= IDLE_MS) target = 0;
      rate += (target - rate) * Math.min(1, seconds / EASE_S);
      time += seconds * rate;
      scene.draw(time, input(seconds));
      // Settled: the frame on screen is the still frame, and the loop stops until the next input.
      if (target === 0 && rate < 0.01) { rate = 0; hold("idle", true); return; }
    }
    schedule();
  };
  const schedule = () => { if (!frame && free()) frame = requestAnimationFrame(tick); };
  const pause = () => { if (frame) { cancelAnimationFrame(frame); frame = 0; } };
  const hold = (reason: string, on: boolean) => {
    const was = free();
    if (on) holds.add(reason); else holds.delete(reason);
    if (was && !free()) pause();
    else if (!was && free()) { prev = 0; schedule(); }
    mark();
  };
  // `data-held` while the loop rests, so the page's own moving layers (the grain) rest with it.
  const mark = () => { if (free() || still) delete canvas.dataset.held; else canvas.dataset.held = ""; };
  const wake = () => {
    lastInput = performance.now();
    box = null;
    if (target === 1) return;
    target = 1;
    hold("idle", false);
  };
  for (const type of INPUT) document.addEventListener(type, wake, { capture: true, passive: true });
  // A mouse is followed while it is over the page; a finger while it touches (scrolling takes the touch over and ends it).
  const track = (event: Event) => {
    const e = event as PointerEvent;
    const touch = e.pointerType === "touch";
    if (e.type === "pointerup" || e.type === "pointercancel") { if (touch) spot = null; return; }
    if (e.type === "pointerout") { if (!e.relatedTarget) spot = null; return; }
    if (e.type === "pointermove" && touch && !spot) return;
    spot = { x: e.clientX, y: e.clientY, touch };
  };
  if (!still) for (const type of POINTER) document.addEventListener(type, track, { capture: true, passive: true });
  // The scene is always told its first size, even one that happens to match a new canvas's default.
  let sized = false;
  const size = () => {
    const box = canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(box.width * quality.scale)), h = Math.max(1, Math.round(box.height * quality.scale));
    if (!sized || canvas.width !== w || canvas.height !== h) { sized = true; canvas.width = w; canvas.height = h; scene.resize(w, h); }
  };
  const redraw = () => scene.draw(still ? STILL_AT : time, input(0));
  const resized = new ResizeObserver(() => { box = null; size(); if (!frame) redraw(); });
  resized.observe(canvas);
  const seen = new IntersectionObserver(([entry]) => hold("offscreen", !entry?.isIntersecting));
  seen.observe(canvas);
  const visibility = () => hold("hidden", document.hidden);
  document.addEventListener("visibilitychange", visibility);
  const unwatch = watchTheme(() => { scene.theme(readPalette(canvas)); if (!frame) redraw(); });
  size();
  redraw();
  canvas.dataset.ready = "";
  mark();
  schedule();
  return {
    hold,
    stop() {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      resized.disconnect();
      seen.disconnect();
      document.removeEventListener("visibilitychange", visibility);
      for (const type of INPUT) document.removeEventListener(type, wake, { capture: true });
      for (const type of POINTER) document.removeEventListener(type, track, { capture: true });
      unwatch();
      scene.dispose?.();
    },
  };
}
