// The arithmetic behind Home's backgrounds, kept apart so it can be tested without a browser: how they answer the pointer (a light goes
// part of the way toward it, dust near it is stirred the way a hand passing through a projector beam stirs it, a thread it crosses is
// plucked), how the iris fits round the page's words, and how bright the light may get before quiet text over it stops reading.

/** A value that follows a moving target as a critically damped spring. */
export type Spring = { x: number; v: number };

export const spring = (x = 0): Spring => ({ x, v: 0 });

/**
 * Moves `s` toward `to` for `dt` seconds as a critically damped spring: it sets off gently, never overshoots, and moves the same way
 * at any frame rate. `time` sets the lag: after `time` seconds it has come about 60% of the way, after twice that over 90%. Its speed
 * is kept in `s.v` (units per second).
 */
export function follow(s: Spring, to: number, dt: number, time: number): number {
  if (!(dt > 0)) return s.x;
  const w = 2 / time, k = w * dt, decay = 1 / (1 + k + 0.48 * k * k + 0.235 * k * k * k);
  const change = s.x - to, pull = (s.v + w * change) * dt;
  s.v = (s.v - w * pull) * decay;
  s.x = to + (change + pull) * decay;
  return s.x;
}

type Point = { x: number; y: number };

/** Where a light aims: its resting aim, turned `pull` of the way toward the pointer (0 leaves it at rest, 1 aims at the pointer). */
export function aimAt(rest: Point, pointer: Point | null, pull: number): Point {
  if (!pointer) return { x: rest.x, y: rest.y };
  return { x: rest.x + (pointer.x - rest.x) * pull, y: rest.y + (pointer.y - rest.y) * pull };
}

export type Mote = { x: number; y: number; vx: number; vy: number };

/**
 * Stirs a mote near a moving pointer (`p.vx`, `p.vy` in pixels a frame): every mote is carried a little along with the pointer and
 * pushed away from it, and motes beside its path also slide back around it, so dust parts in front of the pointer and closes behind
 * it. All of it fades with distance (`radius`); a pointer at rest, or far away, moves nothing. `k` scales the whole push.
 */
export function stir(m: Mote, p: Mote, radius: number, k: number): void {
  const ex = m.x - p.x, ey = m.y - p.y, d2 = ex * ex + ey * ey;
  const near = Math.exp(-d2 / (radius * radius));
  const speed = Math.hypot(p.vx, p.vy);
  if (near < 0.002 || speed < 1e-4) return;
  const d = Math.sqrt(d2) || 1, ux = ex / d, uy = ey / d;
  // How far beside the path the mote is (the sine of its angle off the path), signed by the side it is on.
  const beside = (p.vx * uy - p.vy * ux) / speed;
  const tx = -uy * beside, ty = ux * beside;
  m.vx += (p.vx * 0.35 + (tx * 0.45 + ux * 0.3) * speed) * near * k;
  m.vy += (p.vy * 0.35 + (ty * 0.45 + uy * 0.3) * speed) * near * k;
}

/** Seconds the iris takes to open when Home is first shown. */
export const OPEN_S = 3.6;

/** How open the iris is `t` seconds after it starts, as a share of its size: it sets off and arrives gently, and stays open. */
export function opening(t: number): number {
  const x = Math.min(1, Math.max(0, t) / OPEN_S);
  return Math.min(1, 0.6 + 0.4 * x * x * x * (x * (6 * x - 15) + 10));
}

/**
 * How far the open iris's edge is from its middle, on a stage `w` by `h` around a block of words `textW` by `textH`. It clears the
 * corners of the words, grows with a bigger stage so the blades stay a frame rather than a small ring, and always leaves blades in sight
 * at the stage's corners: at the sides of a wide screen, above and below the words on a phone.
 */
export function irisSize(w: number, h: number, textW: number, textH: number): number {
  const corner = Math.hypot(w, h) / 2, words = Math.hypot(Math.min(textW, w) / 2, Math.min(textH, h) / 2);
  return Math.min(corner * 0.84, Math.max(words * 1.04, corner * 0.6));
}

/** One thread as a string held at both ends: how far each point along it is from where it rests, and how fast it moves. */
export type Thread = { u: Float32Array; v: Float32Array };

export const thread = (points: number): Thread => ({ u: new Float32Array(points), v: new Float32Array(points) });

/** Plucks a thread at `at` (0 to 1 along it) with `push` (distance a second), over a short stretch either side. */
export function pluck(s: Thread, at: number, push: number): void {
  const end = s.u.length - 1, c = at * end;
  for (let k = 1; k < end; k++) s.v[k]! += push * Math.exp(-((k - c) ** 2) / 30);
}

/** The longest step a thread moves in at once (seconds): a wave may cross at most one point a step, or it would grow without end. */
const THREAD_STEP = 0.004;

/**
 * Lets a thread swing for `dt` seconds: a pluck runs along it both ways at `speed` (lengths a second), turns over at its ends and dies
 * away with `damping` (a second). The ends never move.
 */
export function swing(s: Thread, dt: number, speed: number, damping: number): void {
  if (!(dt > 0)) return;
  const { u, v } = s, end = u.length - 1, steps = Math.ceil(dt / THREAD_STEP), q = dt / steps, pull = (end * speed) ** 2;
  for (let i = 0; i < steps; i++) {
    for (let k = 1; k < end; k++) v[k]! += (pull * (u[k - 1]! - 2 * u[k]! + u[k + 1]!) - damping * v[k]!) * q;
    for (let k = 1; k < end; k++) u[k]! += v[k]! * q;
  }
}

/**
 * The lowest contrast the backdrop may leave quiet text at. AA asks 4.5 for body text; the margin covers what the shader estimates
 * rather than knows: the film grain's blend and the knee's last few per cent.
 */
export const TEXT_CONTRAST = 4.7;

type RGB = readonly [number, number, number];
const channel = (v: number) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
/** Relative luminance (WCAG) of a colour given as 0-255 channels. */
export const luminance = ([r, g, b]: RGB) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);

/**
 * How far the light may move the page's background before quiet text on it drops below `TEXT_CONTRAST`: on a dark page, the brightest
 * luminance it may reach; on a light page, the darkest. Read from the theme's own colours, so every theme keeps its text readable.
 */
export function lightLimit(quiet: RGB, background: RGB, light: boolean, contrast = TEXT_CONTRAST): number {
  const text = luminance(quiet), bg = luminance(background);
  const limit = light ? contrast * (text + 0.05) - 0.05 : (text + 0.05) / contrast - 0.05;
  // A theme whose quiet text is already near the line leaves the light no room at all, rather than room past the line.
  return light ? Math.max(0, Math.min(limit, bg)) : Math.min(1, Math.max(limit, bg));
}
