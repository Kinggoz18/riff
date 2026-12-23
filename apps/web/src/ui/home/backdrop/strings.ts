import { build } from "./gl";
import { pluck, swing, thread } from "./math";
import type { Backdrop, Input, Palette, SceneFactory, Stage } from "./runner";

// A ribbon of threads across the page, turning slowly in space, from the theme's pink through peach to its green. Each thread is a real
// string held at both ends (`swing`): the pointer plucks the ones it crosses, harder the faster it goes, and the pluck runs along them
// and dies away, brightening the thread as it goes. Left alone, a soft strum crosses the ribbon now and then.
//
// The threads are drawn as thin strips of triangles with soft edges, in the page's own pixels, so they are the same fine line on every
// screen. On a tall screen the ribbon is given fewer threads and a steeper path, so it still reads as one ribbon passing the words rather than
// lines all over them. Behind the words the threads are faint, plucked or not, and on a dark page threads that cross never add up to more
// than the brighter of them, so quiet text keeps its contrast.
const THREADS = 44, THREADS_LITE = 28, POINTS = 121;
/** Floats to a corner of a strip: where it is, how far across the strip, how wide the strip and its thread are, and its colour. */
const CORNER = 9;

const VERTEX = `attribute vec2 p;attribute vec3 e;attribute vec4 c;uniform vec2 r;varying vec3 w;varying vec4 v;
void main(){w=e;v=c;gl_Position=vec4(p.x/r.x*2.-1.,1.-p.y/r.y*2.,0.,1.);}`;
// The thread is a crisp line with a soft glow about it. On a dark page it is light, which adds; on a light one it is ink, which covers.
const FRAGMENT = `varying vec3 w;varying vec4 v;uniform float lt;
void main(){float d=abs(w.x)*w.y,q=d/w.y;float a=v.a*(clamp(w.z+.5-d,0.,1.)+exp(-q*q*5.)*(1.-q*q)*mix(.2,.12,lt));gl_FragColor=vec4(v.rgb*a,a*mix(.6,1.,lt));}`;

/** How quickly a pluck crosses a thread (lengths a second: the lowest thread, then what the highest adds) and dies away (a second). */
const SPEED = 1.1, SPEED_UP = 0.5, DAMPING = 1.5;
/** Seconds between strums nobody asked for, and how many threads one crosses in a second. */
const STRUM_EVERY = 8, STRUM_RATE = 60;
/** How long a plucked thread stays bright (seconds). */
const GLOW_S = 1.1;
/** The brightness below which a thread has stopped swinging, by less than the eye can see. */
const AT_REST = 0.0005;

const start: SceneFactory = (canvas, palette, { lite }) => {
  const g = build(canvas, VERTEX, FRAGMENT);
  if (!g) return null;
  const { gl, u } = g, count = lite ? THREADS_LITE : THREADS;
  let look: Palette = palette, stage: Stage = { width: 1, height: 1, scale: 1, words: { x: 0, y: 0, w: 0, h: 0 } };
  const threads = Array.from({ length: count }, () => ({ ...thread(POINTS), y: new Float32Array(POINTS), near: new Float32Array(POINTS), glow: 0 }));
  // One strip for all of them, two corners a point, joined by doubling the first and last corner of each thread.
  const corners = new Float32Array(count * (POINTS * 2 + 2) * CORNER);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, corners.byteLength, gl.DYNAMIC_DRAW);
  for (const [name, size, at] of [["p", 2, 0], ["e", 3, 2], ["c", 4, 5]] as const) {
    const where = g.at(name);
    gl.enableVertexAttribArray(where);
    gl.vertexAttribPointer(where, size, gl.FLOAT, false, CORNER * 4, at * 4);
  }
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  const brighter = gl.getExtension("EXT_blend_minmax")?.MAX_EXT ?? gl.FUNC_ADD;
  gl.clearColor(0, 0, 0, 0);
  let was: { x: number; y: number } | null = null, strumAt = 1.2, strum = -1, strums = 0;
  const strike = (i: number, at: number, push: number) => { pluck(threads[i]!, at, push); threads[i]!.glow = Math.min(1, threads[i]!.glow + Math.abs(push) / (stage.height * 1.2)); };
  // Where each thread rests: a ribbon seen from the side, turning about its own length as it crosses, so threads pass in front of others.
  const rest = (t: number) => {
    const { width: w, height: h } = stage, tall = Math.max(0, Math.min(1, (h / w - 0.8) / 1.2)), wide = h * (0.34 - 0.16 * tall), rise = 0.3 + 0.3 * tall;
    for (let i = 0; i < count; i++) {
      const s = i / (count - 1), { y, near } = threads[i]!;
      for (let k = 0; k < POINTS; k++) {
        const x = k / (POINTS - 1), a = 1.15 + x * 3.3 + 0.35 * Math.sin(t * 0.13 + x * 1.6) + t * 0.05 + (s - 0.5) * 2.3;
        y[k] = h * (0.6 + 0.12 * tall - rise * x + 0.055 * Math.sin(t * 0.17 + x * 3.1) + 0.03 * Math.sin(t * 0.11 + x * 6)) + wide * (1 + 0.3 * Math.cos(x * 5.2 + t * 0.09)) * Math.sin(a);
        near[k] = 0.5 + 0.5 * Math.cos(a);
      }
    }
  };
  return {
    resize(next) {
      // A thread that is swinging keeps swinging, as far for the new size as it did for the old.
      const f = next.height / stage.height;
      if (f !== 1) for (const { u: far, v } of threads) for (let k = 0; k < POINTS; k++) { far[k]! *= f; v[k]! *= f; }
      stage = next; was = null;
      g.size(next.width, next.height);
    },
    draw(t: number, { dt, pointer }: Input) {
      const { width: w, height: h, scale, words } = stage;
      rest(t);
      if (pointer && was && dt > 0) {
        const at = Math.max(0.01, Math.min(0.99, pointer.x / w)), k = Math.round(at * (POINTS - 1)), push = Math.max(-1.6, Math.min(1.6, ((pointer.y - was.y) / dt / h) * 0.9)) * h * (pointer.touch ? 0.7 : 1);
        for (let i = 0; i < count; i++) { const y = threads[i]!.y[k]! + threads[i]!.u[k]!; if ((was.y - y) * (pointer.y - y) < 0) strike(i, at, push); }
      }
      was = pointer ? { x: pointer.x, y: pointer.y } : null;
      if (t > strumAt && dt > 0) { strumAt = t + STRUM_EVERY; strum = 0; strums++; }
      if (strum >= 0) {
        const to = Math.min(count, strum + dt * STRUM_RATE);
        for (let i = Math.floor(strum); i < Math.floor(to); i++) strike(i, 0.2 + 0.5 * Math.abs(Math.sin(strums * 2.4)), h * 0.26);
        strum = to >= count ? -1 : to;
      }
      const { hot, peach, volt, light } = look, fade = Math.exp(-dt / GLOW_S), side = words.w / 2 + 20 * scale, behind = light ? 0.12 : 0.18;
      let n = 0;
      const corner = (x: number, y: number, e: number, half: number, core: number, r: number, gr: number, b: number, a: number) => {
        corners[n++] = x; corners[n++] = y + e * half; corners[n++] = e; corners[n++] = half; corners[n++] = core; corners[n++] = r; corners[n++] = gr; corners[n++] = b; corners[n++] = a;
      };
      threads.forEach((s, i) => {
        // A thread nobody has plucked for a while is at rest: nothing to work out until it is plucked again.
        if (s.glow > AT_REST) { swing(s, dt, SPEED + (SPEED_UP * i) / count, DAMPING); s.glow *= fade; }
        else if (s.glow) { s.u.fill(0); s.v.fill(0); s.glow = 0; }
        const lean = (i / (count - 1) - 0.5) * 0.35;
        for (let k = 0; k < POINTS; k++) {
          const x = (k / (POINTS - 1)) * w, y = s.y[k]! + s.u[k]!, near = s.near[k]!;
          const f = Math.min(1, Math.max(0, (k / (POINTS - 1)) * 1.05 + lean)), first = f < 0.55, m = first ? f / 0.55 : (f - 0.55) / 0.45, from = first ? hot : peach, to = first ? peach : volt;
          // Full beside the words and well above or below them, faint behind them.
          const clear = Math.min(1, Math.max(0, (Math.abs(x - words.x) - side) / (side * 0.4), (Math.abs(y - words.y) - words.h * 0.55) / (h * 0.16)));
          const a = Math.min(1, (0.12 + 0.6 * near ** 2.2 + 0.7 * s.glow) * (behind + (1 - behind) * clear)) * (light ? 0.85 : 0.95);
          const core = (0.35 + 0.4 * near + 0.25 * s.glow) * scale, half = core + (2.5 + 5 * near) * scale;
          const r = (from[0] + (to[0] - from[0]) * m) / 255, gr = (from[1] + (to[1] - from[1]) * m) / 255, b = (from[2] + (to[2] - from[2]) * m) / 255;
          if (k === 0) corner(x, y, -1, half, core, r, gr, b, 0);
          corner(x, y, -1, half, core, r, gr, b, a);
          corner(x, y, 1, half, core, r, gr, b, a);
          if (k === POINTS - 1) corner(x, y, 1, half, core, r, gr, b, 0);
        }
      });
      gl.uniform1f(u("lt"), light ? 1 : 0);
      gl.blendEquation(light ? gl.FUNC_ADD : brighter);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, corners);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, n / CORNER);
    },
    theme(p) { look = p; },
    // Fine lines show every missed frame as a step, plucked or drifting, so they are drawn as often as the screen can show.
    quick: () => true,
    dispose: g.dispose,
  };
};

/** Fine lines: drawn at the screen's own resolution. */
export const strings: Backdrop = { start, sharp: true };
