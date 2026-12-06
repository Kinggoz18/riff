import type { SceneCameraKey, SceneShake, SceneSpec, SceneSubject, Vec3 } from "./spec.js";

/**
 * Pure sampling of a scene at a time. The renderer and the tests use these same functions,
 * so what the preview shows and what the layout clip shows come from one place.
 */

const lerp = (a: number, b: number, u: number) => a + (b - a) * u;
const lerp3 = (a: Vec3, b: Vec3, u: number): Vec3 => [lerp(a[0], b[0], u), lerp(a[1], b[1], u), lerp(a[2], b[2], u)];

export function easeU(ease: "linear" | "smooth", u: number): number {
  const c = Math.min(1, Math.max(0, u));
  return ease === "smooth" ? c * c * (3 - 2 * c) : c;
}

/** The two keys around `t` and how far between them. Holds the first key before it and the last key after it. */
function segment<K extends { t: number }>(keys: readonly K[], t: number): { a: K; b: K; u: number } {
  const first = keys[0]!;
  const last = keys[keys.length - 1]!;
  if (t <= first.t) return { a: first, b: first, u: 0 };
  if (t >= last.t) return { a: last, b: last, u: 0 };
  for (let i = 0; i < keys.length - 1; i += 1) {
    const a = keys[i]!;
    const b = keys[i + 1]!;
    if (t >= a.t && t <= b.t) return { a, b, u: b.t === a.t ? 0 : (t - a.t) / (b.t - a.t) };
  }
  return { a: last, b: last, u: 0 };
}

export function sampleSubject(subject: SceneSubject, t: number): { pos: Vec3; yaw: number } {
  const { a, b, u } = segment(subject.keys, t);
  // Facing turns the short way round. Marks written as 270 and -123 (the same side of the circle, two conventions) turned 393
  // degrees through every direction in between, a spin in a few frames.
  const turn = ((((b.yaw - a.yaw) % 360) + 540) % 360) - 180;
  return { pos: lerp3(a.pos, b.pos, u), yaw: a.yaw + turn * u };
}

export interface CameraSample { pos: Vec3; target: Vec3; lens: number }

function targetAt(spec: SceneSpec, key: SceneCameraKey, t: number): Vec3 {
  if (Array.isArray(key.target)) return key.target;
  const id = (key.target as { subject: string }).subject;
  const subject = spec.subjects.find((s) => s.id === id);
  if (!subject) return [0, 0, 0];
  const at = sampleSubject(subject, t).pos;
  // Aim at the middle of the stand-in, not its feet.
  return [at[0], at[1] + subject.size[1] / 2, at[2]];
}

/** Bump when a change to the renderer or its look would change the frames for the same spec. Frozen in payloads. */
/** 4: a person may be drawn as a pin (`StandIn`); figures draw exactly as in 3. */
/** 5: walking figures stand upright (the standing leg straightens) and a brisk walk no longer blends into a run. */
export const LAYOUT_RENDERER_VERSION = 5;

/** Width and height of a frame from its aspect ratio such as "16:9". Null when it does not parse. */
export function aspectValue(aspect: string): number | null {
  const m = /^(\d+):(\d+)$/.exec(aspect);
  if (!m) return null;
  const w = Number(m[1]);
  const h = Number(m[2]);
  return w > 0 && h > 0 ? w / h : null;
}

/**
 * Vertical field of view in degrees for a lens in millimetres. The 36 mm sensor side fits the longer picture side,
 * as in common 3D tools, so a 35 mm lens frames the same way here as in the model's idea of a 35 mm lens.
 */
export function verticalFov(lens: number, aspect: number): number {
  const half = aspect >= 1 ? Math.atan(Math.tan(Math.atan(18 / lens)) / aspect) : Math.atan(18 / lens);
  return (2 * half * 180) / Math.PI;
}

/** The camera before any hand-held shake. A cut makes it jump to the next key instead of gliding there. */
export function sampleCamera(spec: SceneSpec, t: number): CameraSample {
  let { a, b, u } = segment(spec.camera.keys, t);
  const cut = spec.cuts.find((c) => c > a.t && c <= b.t);
  if (cut !== undefined) {
    if (t < cut) { b = a; u = 0; } else { a = b; u = 0; }
  }
  const e = easeU(spec.camera.ease, u);
  return {
    pos: lerp3(a.pos, b.pos, e),
    target: lerp3(targetAt(spec, a, t), targetAt(spec, b, t), e),
    lens: lerp(a.lens ?? spec.camera.lens, b.lens ?? spec.camera.lens, e),
  };
}

/** Small seeded generator. The same seed always gives the same stream. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SHAKE_POS_MAX = 0.05; // metres at full strength
const SHAKE_ROT_MAX = 1.2; // degrees at full strength
const WEIGHTS = [0.5, 0.3, 0.2] as const;

/** Hand-held wobble: a few slow sine waves per axis with seeded rates and phases. Never random at render time. */
export function shakeOffset(shake: SceneShake, t: number): { pos: Vec3; rot: Vec3 } {
  if (shake.amount <= 0) return { pos: [0, 0, 0], rot: [0, 0, 0] };
  const rnd = mulberry32(shake.seed);
  const channel = (max: number): number => {
    let sum = 0;
    for (const w of WEIGHTS) sum += w * Math.sin(2 * Math.PI * (0.6 + rnd() * 2.2) * t + rnd() * 2 * Math.PI);
    return sum * max * shake.amount;
  };
  const pos: Vec3 = [channel(SHAKE_POS_MAX), channel(SHAKE_POS_MAX), channel(SHAKE_POS_MAX)];
  const rot: Vec3 = [channel(SHAKE_ROT_MAX), channel(SHAKE_ROT_MAX), channel(SHAKE_ROT_MAX * 0.5)];
  return { pos, rot };
}
