import { clipFor, type ClipDef, type ClipPose } from "./clips.js";
import { BUILTIN_LIBRARY, STANDABLE, findAsset, libraryFor, type LayoutAsset, type LayoutLibrary } from "./library.js";
import { layoutPackData, type FigureSegment, type PackedMesh } from "./packs.js";
import { resolveMoments, type Flight, type ResolvedScene, type ResolvedSubject } from "./moments.js";
import { sceneLibrary } from "./moves.js";
import { add3, len3, qEulerDeg, qFromTo, qInv, qMul, qRot, qYawDeg, scale3, sub3, unit, dot3, type Quat } from "./quat.js";
import { RIGS, rigScale, type Rig, type PartShape } from "./rig.js";
import { mulberry32, sampleCamera, sampleSubject, shakeOffset, verticalFov } from "./sample.js";
import type { SceneClipKey, SceneHold, SceneReachTarget, SceneSpec, SceneSubject, Vec3 } from "./spec.js";

/**
 * Everything that moves in a layout frame is decided here, in pure maths: which way each subject faces, which clip plays,
 * the model's bone keys and reach targets, crowds and held props. The page and the in-app view only draw rigid clay parts
 * at the transforms this returns, so the same scene and time always give the same picture (section 11.13).
 */

export const CLIP_CROSSFADE_SEC = 0.3;
export const MAX_DRAWN = 64;

const r5 = (n: number) => Math.round(n * 1e5) / 1e5;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const smooth = (u: number) => { const c = clamp(u, 0, 1); return c * c * (3 - 2 * c); };
const ramp = (x: number, a: number, b: number) => smooth((x - a) / (b - a));
/** Smootherstep: starts and ends with no change in speed either, for releases that must not jolt. */
const smoother = (u: number) => { const c = clamp(u, 0, 1); return c * c * c * (c * (6 * c - 15) + 10); };
const lerp = (a: number, b: number, u: number) => a + (b - a) * u;
const lerp3 = (a: Vec3, b: Vec3, u: number): Vec3 => [lerp(a[0], b[0], u), lerp(a[1], b[1], u), lerp(a[2], b[2], u)];
const DEG = 180 / Math.PI;

/* ---------- Paths, speed and facing ---------- */

/** Horizontal distance a subject has travelled along its keys by time `t`. Walk cycles follow this, so feet never slide. */
export function pathLength(subject: SceneSubject, t: number): number {
  let total = 0;
  const keys = subject.keys;
  for (let i = 0; i < keys.length - 1; i += 1) {
    const a = keys[i]!;
    const b = keys[i + 1]!;
    if (t <= a.t) break;
    const u = b.t === a.t ? 1 : clamp((t - a.t) / (b.t - a.t), 0, 1);
    total += Math.hypot(b.pos[0] - a.pos[0], b.pos[2] - a.pos[2]) * u;
  }
  return total;
}

const span = (subject: SceneSubject, durationSec: number) => ({ lo: 0, hi: Math.max(durationSec, subject.keys[subject.keys.length - 1]!.t) });

/** Ground speed in metres per second around `t`, over a short window. */
export function travelSpeed(subject: SceneSubject, t: number, durationSec: number): number {
  const { lo, hi } = span(subject, durationSec);
  const a = clamp(t - 0.1, lo, hi);
  const b = clamp(t + 0.1, lo, hi);
  return b > a ? (pathLength(subject, b) - pathLength(subject, a)) / (b - a) : 0;
}

function headingAt(subject: SceneSubject, t: number, durationSec: number): number | null {
  const { lo, hi } = span(subject, durationSec);
  const p0 = sampleSubject(subject, clamp(t - 0.25, lo, hi)).pos;
  const p1 = sampleSubject(subject, clamp(t + 0.25, lo, hi)).pos;
  const dx = p1[0] - p0[0];
  const dz = p1[2] - p0[2];
  if (Math.hypot(dx, dz) > 0.02) return Math.atan2(dx, dz) * DEG;
  // Standing still: keep the way it last walked, or the way it is about to walk.
  const keys = subject.keys;
  let before: number | null = null;
  let after: number | null = null;
  for (let i = 0; i < keys.length - 1; i += 1) {
    const a = keys[i]!;
    const b = keys[i + 1]!;
    const ddx = b.pos[0] - a.pos[0];
    const ddz = b.pos[2] - a.pos[2];
    if (Math.hypot(ddx, ddz) < 0.01) continue;
    const yaw = Math.atan2(ddx, ddz) * DEG;
    if (b.t <= t) before = yaw;
    else if (after === null) after = yaw;
  }
  return before ?? after;
}

/** Centre and facing of a subject at `t`, with `facing` applied ("keys" uses the yaw on its keys). */
export function sampleRoot(spec: SceneSpec, subject: SceneSubject, t: number): { pos: Vec3; yaw: number } {
  const own = facedRoot(spec, subject, t);
  const aims = (subject as ResolvedSubject).aims;
  if (!aims?.length) return own;
  // Moments turn two figures toward each other through an exchange, easing in and out of their own facing.
  let yaw = own.yaw;
  for (const a of aims) {
    const other = spec.subjects.find((s) => s.id === a.subject);
    if (!other) continue;
    // A bigger turn takes longer: a quarter of a second for a glance, up to 0.6 s to turn right round.
    const turnAt = (tt: number) => {
      const me = facedRoot(spec, subject, tt);
      const o = sampleSubject(other, tt).pos;
      const want = Math.atan2(o[0] - me.pos[0], o[2] - me.pos[2]) * DEG;
      return 0.25 + 0.35 * Math.min(1, Math.abs(((((want - me.yaw) % 360) + 540) % 360) - 180) / 180);
    };
    const w = ramp(t, a.from, a.from + turnAt(a.from)) * (1 - ramp(t, a.to - turnAt(a.to), a.to));
    if (w <= 0) continue;
    const at = sampleSubject(other, t).pos;
    if (Math.hypot(at[0] - own.pos[0], at[2] - own.pos[2]) < 0.01) continue;
    const want = Math.atan2(at[0] - own.pos[0], at[2] - own.pos[2]) * DEG;
    yaw += ((((want - yaw) % 360) + 540) % 360 - 180) * w;
  }
  return { pos: own.pos, yaw: r5(yaw) };
}

function facedRoot(spec: SceneSpec, subject: SceneSubject, t: number): { pos: Vec3; yaw: number } {
  const base = sampleSubject(subject, t);
  const facing = subject.facing ?? "keys";
  if (facing === "travel") return { pos: base.pos, yaw: headingAt(subject, t, spec.durationSec) ?? base.yaw };
  if (typeof facing === "object") {
    const other = spec.subjects.find((s) => s.id === facing.subject);
    if (other) {
      const at = sampleSubject(other, t).pos;
      const dx = at[0] - base.pos[0];
      const dz = at[2] - base.pos[2];
      if (Math.hypot(dx, dz) > 0.01) return { pos: base.pos, yaw: Math.atan2(dx, dz) * DEG };
    }
  }
  // A person walking faces where they go. Keys whose yaw turns ahead of the path (to the next leg, to a target) made a walking
  // figure crab sideways, which reads as sliding. Moving backwards keeps the keys' facing: that is a backpedal, on purpose.
  // Built-in scenes keep their exact old motion.
  // Not while being knocked about (a reaction clip plays) or squaring up to someone (an aim): that movement is not the figure
  // going somewhere, and following it spun a staggering body 124 degrees and back in a third of a second.
  const lib = spec.library ? libraryFor(spec.library) : undefined;
  const passive = (() => { const c = activeClip(subject, t); return c !== "auto" && !!lib && clipFor("person", c, sceneLibrary(spec, lib))?.kind === "reaction"; })();
  const squaring = ((subject as ResolvedSubject).aims ?? []).some((a) => t >= a.from - 0.3 && t <= a.to + 0.3);
  if (!passive && !squaring && spec.library && spec.library !== BUILTIN_LIBRARY.version && subject.asset && findAsset(subject.asset, libraryFor(spec.library))?.rig) {
    const v = travelSpeed(subject, t, spec.durationSec);
    if (v > 0.5) {
      const heading = headingAt(subject, t, spec.durationSec);
      if (heading !== null) {
        const diff = ((((heading - base.yaw) % 360) + 540) % 360) - 180;
        if (Math.abs(diff) < 110) return { pos: base.pos, yaw: r5(base.yaw + diff * ramp(v, 0.5, 1)) };
      }
    }
  }
  return base;
}

/* ---------- Crowds ---------- */

/** Offsets of each drawn copy in a group, in the subject's own frame (x to its left, z ahead), and a phase offset per copy. */
export function groupLayout(subject: SceneSubject): Array<{ offset: Vec3; phase: number }> {
  const g = subject.group;
  if (!g) return [{ offset: [0, 0, 0], phase: 0 }];
  const rnd = mulberry32(g.seed);
  const n = g.count;
  const out: Array<{ offset: Vec3; phase: number }> = [];
  const cols = Math.ceil(Math.sqrt(n));
  const side = g.spacing * Math.sqrt(n);
  for (let i = 0; i < n; i += 1) {
    let offset: Vec3;
    if (g.formation === "line") offset = [(i - (n - 1) / 2) * g.spacing, 0, 0];
    else if (g.formation === "grid") offset = [((i % cols) - (cols - 1) / 2) * g.spacing, 0, -Math.floor(i / cols) * g.spacing];
    else if (g.formation === "ring") {
      const radius = Math.max(g.spacing, (g.spacing * n) / (2 * Math.PI));
      const a = (2 * Math.PI * i) / n;
      offset = [Math.sin(a) * radius, 0, Math.cos(a) * radius];
    } else offset = i === 0 ? [0, 0, 0] : [(rnd() - 0.5) * side, 0, (rnd() - 0.5) * side];
    out.push({ offset: offset.map(r5) as Vec3, phase: i === 0 ? 0 : r5(rnd() * 4) });
  }
  return out;
}

/* ---------- Clips and bone channels ---------- */

type Channels = { bones: Record<string, Vec3>; move: Vec3 | null };

const libraryIsBuiltin = (library: LayoutLibrary) => library.version === BUILTIN_LIBRARY.version;
const STANDING_LEGS = ["upperLegL", "lowerLegL", "footL", "upperLegR", "lowerLegR", "footR"];
/**
 * The pack's standing clip holds the legs in a stride, so a figure standing still looked frozen mid-step. Standing keeps that
 * clip's upper body (breathing, weight) on planted, straight legs. Built-in scenes keep their exact old motion.
 */
function plantedIdle(pose: ClipPose, rig: Rig, idleName: string, clipName: string, library: LayoutLibrary): ClipPose {
  if (rig.id !== "person" || clipName !== idleName || library.version === BUILTIN_LIBRARY.version) return pose;
  const bones = { ...pose.bones };
  for (const b of STANDING_LEGS) delete bones[b];
  return { bones, ...(pose.move ? { move: [0, pose.move[1], 0] as Vec3 } : {}) };
}

function evalClip(def: ClipDef, tau: number, loop: boolean): ClipPose {
  const t = loop ? ((tau % def.period) + def.period) % def.period : clamp(tau, 0, def.period);
  return def.pose(t);
}

/**
 * How the body is moving against the way it faces: 1 straight ahead, -1 straight back. Null when standing or when the facing is
 * not known. A figure knocked back while still facing its attacker moves backwards.
 */
function travelAgainstFacing(subject: SceneSubject, t: number, durationSec: number, facingYaw: number | undefined): number | null {
  if (facingYaw === undefined) return null;
  const { lo, hi } = span(subject, durationSec);
  const p0 = sampleSubject(subject, clamp(t - 0.12, lo, hi)).pos;
  const p1 = sampleSubject(subject, clamp(t + 0.12, lo, hi)).pos;
  const dx = p1[0] - p0[0], dz = p1[2] - p0[2];
  const n = Math.hypot(dx, dz);
  // Under about a quarter of a metre a second the direction is noise (turning on the spot, the last centimetres of a stop), and
  // a flicker between forwards and backwards jumped the legs half a stride in one frame.
  if (n < 0.06) return null;
  const f = (facingYaw * Math.PI) / 180;
  return (dx * Math.sin(f) + dz * Math.cos(f)) / n;
}

function autoChannels(rig: Rig, subject: SceneSubject, durationSec: number, t: number, scale: number, phase: number, library: LayoutLibrary, facingYaw?: number): Channels {
  const names = library.auto?.[rig.id] ?? { idle: "idle", walk: "walk", run: "run" };
  const idleDef = clipFor(rig.id, names.idle, library) ?? clipFor(rig.id, "idle")!;
  const walkDef = clipFor(rig.id, names.walk, library) ?? clipFor(rig.id, "walk")!;
  const runDef = clipFor(rig.id, names.run, library) ?? clipFor(rig.id, "run")!;
  const speed = travelSpeed(subject, t, durationSec);
  const dist = pathLength(subject, t);
  const vWalk = (walkDef.speed ?? rig.stride.walk) * scale;
  const vRun = (runDef.speed ?? rig.stride.run) * scale;
  // Moving backwards (a stagger, a knockback, a step away) the legs backpedal: the walk plays in reverse and never becomes a run.
  // Built-in scenes keep their exact old motion.
  const against = library.version !== BUILTIN_LIBRARY.version ? travelAgainstFacing(subject, t, durationSec, facingYaw) : null;
  const backward = against !== null && against < -0.3;
  const wWalk = ramp(speed, 0.08 * scale, 0.4 * scale);
  const wRun = backward ? 0 : ramp(speed, 0.55 * vRun, 0.75 * vRun);
  const idle = plantedIdle(evalClip(idleDef, t + phase, true), rig, idleDef.name, idleDef.name, library);
  let walk = evalClip(walkDef, (backward ? -dist : dist) / vWalk + phase, true);
  let run = evalClip(runDef, dist / vRun + phase, true);
  let weights: Array<[ClipPose, number]> = [[idle, 1 - wWalk], [walk, wWalk * (1 - wRun)], [run, wWalk * wRun]];
  if (!libraryIsBuiltin(library)) {
    // Gait for pack figures: the blend follows speed over half a second, so slowing to a stop lets the legs settle over a step
    // instead of snapping to standing in a tenth of a second; walk and run share one step count, each aligned so its left foot
    // lands at the same moment, so a blend between them never has the feet fighting. Built-in scenes keep their old motion.
    const g = gaitAt(rig, subject, durationSec, t, scale, library, walkDef, runDef);
    const sw = ramp(g.speed, 0.08 * scale, 0.4 * scale);
    const sr = backward ? 0 : runShare(subject, t, durationSec, vRun, scale);
    const steps = g.steps;
    // Leg swing sized to the speed (see `runSwing`): the pack run is a sprint at any pace, which read as a knee strike every step.
    const rs = runSwing(g.speed, scale);
    // Forward walking only: a backpedal (a stagger, a step away) keeps the clip's bend, and the change eases with the direction.
    const forward = against === null ? 1 : ramp(against, -0.5, 0.2);
    walk = straightenStance(legSwing(smoothGait(walkDef, (steps + footDown(rig, walkDef)) * walkDef.period + phase), WALK_SWING), walkDef, WALK_SWING, levelShare(subject, t, scale) * forward);
    // A running leg stays bent through stance, so only the walk is straightened.
    run = legSwing(smoothGait(runDef, (steps + footDown(rig, runDef)) * runDef.period + phase), rs);
    weights = [[idle, 1 - sw], [walk, sw * (1 - sr)], [run, sw * sr]];
  }
  const bones: Record<string, Vec3> = {};
  const move: Vec3 = [0, 0, 0];
  for (const [pose, w] of weights) {
    if (w <= 0) continue;
    for (const [name, v] of Object.entries(pose.bones)) {
      const cur = bones[name] ?? [0, 0, 0];
      bones[name] = [cur[0] + v[0] * w, cur[1] + v[1] * w, cur[2] + v[2] * w];
    }
    if (pose.move) { move[0] += pose.move[0] * w; move[1] += pose.move[1] * w; move[2] += pose.move[2] * w; }
  }
  return { bones, move };
}

/**
 * A gait clip with its curves lightly smoothed in time (about a tenth of a second): the pack's run whips the knee through the
 * swing at about 12 m/s in a single frame, twice what a sprinting knee does, which read as a snap once a stride. Only gaits are
 * smoothed; strikes and other actions keep their snap.
 */
function smoothGait(def: ClipDef, tau: number): ClipPose {
  const h = 0.025;
  const bones: Record<string, Vec3> = {};
  const move: Vec3 = [0, 0, 0];
  let wsum = 0;
  let moved = false;
  for (const [k, w] of [[-2, 1], [-1, 2], [0, 3], [1, 2], [2, 1]] as const) {
    const pose = evalClip(def, tau + k * h, true);
    wsum += w;
    for (const [name, v] of Object.entries(pose.bones)) {
      const c = bones[name] ?? [0, 0, 0];
      bones[name] = [c[0] + v[0] * w, c[1] + v[1] * w, c[2] + v[2] * w];
    }
    if (pose.move) { moved = true; move[0] += pose.move[0] * w; move[1] += pose.move[1] * w; move[2] += pose.move[2] * w; }
  }
  for (const name of Object.keys(bones)) bones[name] = scale3(bones[name]!, 1 / wsum);
  return moved ? { bones, move: scale3(move, 1 / wsum) } : { bones };
}

const SWING_LEGS = ["upperLegL", "lowerLegL", "upperLegR", "lowerLegR"];
const WALK_SWING = 0.8;
/**
 * How much of the pack's leg swing each gait uses. Measured on steady gaits: 80% of the walk lifts the thigh 38 degrees (was
 * 54; people about 30), and 70% of the run at a jog lifts it 53 degrees with the knee at 90 (was 77 and 60, a knee strike;
 * people about 45 to 55 and 80). A sprint (about 5.5 m/s) gets all of it. Smaller swings than these let the feet slide more.
 */
const RUN_SWING_MIN = 0.7;
const runSwing = (speed: number, scale: number) => clamp(RUN_SWING_MIN + (1 - RUN_SWING_MIN) * (speed - 2 * scale) / (3.5 * scale), RUN_SWING_MIN, 1);
/** The leg swing of a gait pose scaled toward standing: 1 keeps it, 0.6 is 60% of each hip and knee angle. */
function legSwing(pose: ClipPose, k: number): ClipPose {
  if (k >= 0.999) return pose;
  const bones = { ...pose.bones };
  for (const b of SWING_LEGS) { const v = bones[b]; if (v) bones[b] = scale3(v, k); }
  return { ...pose, bones };
}

/**
 * The pack's gait clips are relaxed mocap: each knee keeps some bend through the whole cycle, so the standing leg never
 * straightens. Ground contact then lowers the body onto those bent legs, and a walk reads as a crouch (a model given the
 * layout copies it: a man half-kneeling down a corridor). Each knee's least bend over the cycle, at the swing it is played
 * with, is taken back out of that knee, with half of it out of the thigh so the foot stays under the hip. The standing leg
 * comes out near straight; the swinging leg keeps its lift. The walk only: a running leg stays bent through stance.
 */
const STANCE_SAMPLES = 48;
const stanceCache = new WeakMap<ClipDef, Map<number, { L: number; R: number }>>();
function stanceBend(def: ClipDef, swing: number): { L: number; R: number } {
  let bySwing = stanceCache.get(def);
  if (!bySwing) { bySwing = new Map(); stanceCache.set(def, bySwing); }
  const key = Math.round(swing * 1000);
  const hit = bySwing.get(key);
  if (hit) return hit;
  let L = Infinity;
  let R = Infinity;
  for (let i = 0; i < STANCE_SAMPLES; i += 1) {
    const pose = legSwing(smoothGait(def, (i / STANCE_SAMPLES) * def.period), swing);
    L = Math.min(L, pose.bones.lowerLegL?.[0] ?? 0);
    R = Math.min(R, pose.bones.lowerLegR?.[0] ?? 0);
  }
  const out = { L: Math.max(0, L), R: Math.max(0, R) };
  bySwing.set(key, out);
  return out;
}
/**
 * How much of the stance straightening applies: all of it on level ground, none going up or down a flight, where the standing
 * knee bends deeply to raise or lower the body (a straight leg stepped through the treads).
 */
function levelShare(subject: SceneSubject, t: number, scale: number): number {
  const climb = Math.abs(sampleSubject(subject, t + 0.15).pos[1] - sampleSubject(subject, t - 0.15).pos[1]) / 0.3;
  return 1 - ramp(climb, 0.1 * scale, 0.35 * scale);
}
function straightenStance(pose: ClipPose, def: ClipDef, swing: number, share = 1): ClipPose {
  const raw = stanceBend(def, swing);
  const bend = { L: raw.L * share, R: raw.R * share };
  if (bend.L < 0.5 && bend.R < 0.5) return pose;
  const bones = { ...pose.bones };
  for (const side of ["L", "R"] as const) {
    const k = bend[side];
    const knee = bones[`lowerLeg${side}`];
    const thigh = bones[`upperLeg${side}`];
    if (knee) bones[`lowerLeg${side}`] = [knee[0] - k, knee[1], knee[2]];
    if (thigh) bones[`upperLeg${side}`] = [thigh[0] - k / 2, thigh[1], thigh[2]];
  }
  return { ...pose, bones };
}

/** Speed over half a second around `t` (more weight near it): what the legs respond to, so they ease in and out of a gait. */
function settledSpeed(subject: SceneSubject, t: number, durationSec: number): number {
  let sum = 0;
  let w = 0;
  for (const [dt, k] of [[-0.24, 1], [-0.12, 2], [0, 3], [0.12, 2], [0.24, 1]] as const) { sum += travelSpeed(subject, t + dt, durationSec) * k; w += k; }
  return sum / w;
}

/**
 * How much of the gait is run rather than walk. The run and walk poses differ a lot (crouched with high knees, against upright),
 * so the mix follows speed over most of a second and a wide band of speeds: braking hard from a run once swapped it in one frame.
 * The band starts where people break into a run (about 2 m/s), not at a share of the run clip's own pace: the pack's run is a
 * jog at 2.1 m/s, so its run began mixing in at 0.94 m/s and a brisk 1.4 m/s walk was half run, a crouch with high knees.
 */
const RUN_FROM = 1.8;
const RUN_FULL = 2.6;
function runShare(subject: SceneSubject, t: number, durationSec: number, vRun: number, scale: number): number {
  let sum = 0;
  let w = 0;
  for (const [dt, k] of [[-0.4, 1], [-0.2, 2], [0, 3], [0.2, 2], [0.4, 1]] as const) { sum += travelSpeed(subject, t + dt, durationSec) * k; w += k; }
  return ramp(sum / w, Math.max(0.45 * vRun, RUN_FROM * scale), Math.max(0.85 * vRun, RUN_FULL * scale));
}

const GAIT_STEP = 1 / 96;
const gaitCache = new WeakMap<SceneSubject, Map<string, Float64Array>>();

/**
 * Steps taken by `t`, as cycles of a gait that is walk, run or a blend of both: the distance covered divided by the stride the
 * blend has at each instant, summed along the path. Both clips read the same count, so they stay in step through a blend.
 */
function gaitAt(rig: Rig, subject: SceneSubject, durationSec: number, t: number, scale: number, library: LayoutLibrary, walkDef: ClipDef, runDef: ClipDef): { steps: number; speed: number } {
  const key = `${library.version}|${scale}|${walkDef.name}|${runDef.name}`;
  let byKey = gaitCache.get(subject);
  if (!byKey) { byKey = new Map(); gaitCache.set(subject, byKey); }
  let steps = byKey.get(key);
  const hi = Math.max(durationSec, subject.keys[subject.keys.length - 1]!.t);
  if (!steps) {
    const n = Math.ceil(hi / GAIT_STEP) + 1;
    steps = new Float64Array(n + 1);
    const vRun = (runDef.speed ?? rig.stride.run) * scale;
    const strideWalk = (walkDef.speed ?? rig.stride.walk) * scale * walkDef.period;
    const strideRun = vRun * runDef.period;
    for (let i = 1; i <= n; i += 1) {
      const tt = (i - 0.5) * GAIT_STEP;
      let d = pathLength(subject, i * GAIT_STEP) - pathLength(subject, (i - 1) * GAIT_STEP);
      // Backpedalling counts steps backwards, so the legs play the walk in reverse and simply stop when the body stops. Choosing
      // forwards or backwards per frame instead flipped the step count when a slow backwards walk came to a halt.
      // A figure that faces where it goes never walks backwards.
      if (d > 1e-6 && subject.facing !== "travel") {
        const a = sampleSubject(subject, (i - 1) * GAIT_STEP).pos, b = sampleSubject(subject, i * GAIT_STEP).pos;
        const f = (sampleSubject(subject, tt).yaw * Math.PI) / 180;
        if (((b[0] - a[0]) * Math.sin(f) + (b[2] - a[2]) * Math.cos(f)) / d < -0.3) d = -d;
      }
      const wr = runShare(subject, tt, durationSec, vRun, scale);
      // A smaller swing covers less ground each step, so the legs take more of them: the stride shrinks with the swing.
      const sp = settledSpeed(subject, tt, durationSec);
      steps[i] = steps[i - 1]! + d / (strideWalk * WALK_SWING * (1 - wr) + strideRun * runSwing(sp, scale) * wr);
    }
    byKey.set(key, steps);
  }
  const x = clamp(t, 0, hi) / GAIT_STEP;
  const i = Math.min(steps.length - 2, Math.floor(x));
  return { steps: steps[i]! + (steps[i + 1]! - steps[i]!) * (x - i), speed: settledSpeed(subject, t, durationSec) };
}

const footDownCache = new WeakMap<ClipDef, number>();
/** Where in its cycle (0 to 1) a looping gait clip puts its left foot down, found as the lowest point of that foot. */
function footDown(rig: Rig, def: ClipDef): number {
  const hit = footDownCache.get(def);
  if (hit !== undefined) return hit;
  let best = 0;
  let low = Infinity;
  for (let i = 0; i < 48; i += 1) {
    const pose = def.pose((def.period * i) / 48);
    const local: Record<string, Quat> = {};
    for (const bone of rig.bones) { const c = pose.bones[bone.name]; if (c) local[bone.name] = qEulerDeg(bone.bendSign * c[0], c[1], bone.sideSign * c[2]); }
    const y = forward(rig, 1, [0, 0, 0], qYawDeg(0), local, pose.move ?? [0, 0, 0]).footL?.pos[1] ?? 0;
    if (y < low) { low = y; best = i / 48; }
  }
  // Whole steps land on the left foot: step n plays the clip at its own landing time.
  const out = best;
  footDownCache.set(def, out);
  return out;
}

function entryPose(rig: Rig, subject: SceneSubject, entry: SceneClipKey, t: number, scale: number, phase: number, library: LayoutLibrary): ClipPose {
  // `auto` hands the figure back to its own standing, walking and running.
  if (entry.clip === "auto") return { bones: {} };
  const def = clipFor(rig.id, entry.clip, library);
  if (!def) return { bones: {} };
  // A walk or run the draft names, at its natural pace, is the figure's own gait: matched to its speed, smoothed, and with the
  // standing leg straightened (see `straightenStance`). Played raw, the pack's walk kept both knees bent and read as a crouch.
  if (def.locomotion && entry.speed === undefined && !libraryIsBuiltin(library)) return { bones: {} };
  const loop = entry.loop ?? def.loop;
  let tau = (t - entry.t) * (entry.speed ?? 1);
  if (def.locomotion && entry.speed === undefined) tau = (pathLength(subject, t) - pathLength(subject, entry.t)) / ((def.speed ?? rig.stride[def.locomotion]) * scale);
  let pose = plantedIdle(evalClip(def, tau + (loop ? phase : 0), loop), rig, library.auto?.[rig.id]?.idle ?? "idle", def.name, library);
  if (libraryIsBuiltin(library)) return pose;
  // The pack's falls travel back first and drop after (they were made airborne). Held to the floor that glided, so the travel
  // follows the drop: slow at first, most of it as the body goes down, the same place at the end.
  if (TOPPLES.has(def.name) && !loop && pose.move) {
    const a = evalClip(def, 0, false).move ?? [0, 0, 0];
    const b = evalClip(def, def.period, false).move ?? [0, 0, 0];
    const u = clamp(tau / def.period, 0, 1);
    const e = u * u * (3 - 2 * u) * u;
    pose = { ...pose, move: [a[0] + (b[0] - a[0]) * e, pose.move[1], a[2] + (b[2] - a[2]) * e] };
  }
  const carry = carried(rig, subject, entry, phase, library, 0);
  if (!carry) return pose;
  const m = pose.move ?? [0, 0, 0];
  return { ...pose, move: [m[0] + carry[0], m[1], m[2] + carry[2]] };
}

const TOPPLES = new Set(["fall", "knocked-back"]);

/** Travel smaller than this (metres at reference size) is a clip's own sway, not somewhere the body went. */
const CARRY_MIN = 0.15;

/**
 * Where the clips before this one left the body, in the figure's own frame. A fall, a roll or a dodge travels; the clip after it
 * (lying, getting up) starts from its own centre, so without this the body slid back across the floor to where the fall began.
 * Only a clip that has played to its end carries; `auto` hands the figure back to its keys.
 */
function carried(rig: Rig, subject: SceneSubject, entry: SceneClipKey, phase: number, library: LayoutLibrary, depth: number): Vec3 | null {
  const clips = subject.clips ?? [];
  const i = clips.indexOf(entry);
  if (i <= 0 || depth > 4) return null;
  const prev = clips[i - 1]!;
  if (prev.clip === "auto") return null;
  const a = clipFor(rig.id, prev.clip, library);
  const b = clipFor(rig.id, entry.clip, library);
  if (!a || !b || a.locomotion || b.locomotion) return null;
  const aLoop = prev.loop ?? a.loop;
  const played = (entry.t - prev.t) * (prev.speed ?? 1);
  if (!aLoop && played < a.period - 0.05) return null;
  const end = evalClip(a, aLoop ? played + phase : a.period, aLoop).move ?? [0, 0, 0];
  const start = evalClip(b, (entry.loop ?? b.loop) ? phase : 0, entry.loop ?? b.loop).move ?? [0, 0, 0];
  const before = carried(rig, subject, prev, phase, library, depth + 1) ?? [0, 0, 0];
  const out: Vec3 = [end[0] + before[0] - start[0], 0, end[2] + before[2] - start[2]];
  return Math.hypot(out[0], out[2]) >= CARRY_MIN ? out : null;
}

/** A clip only overrides the bones it moves; the rest (often the legs) keep walking or standing from the automatic layer. */
function over(base: Channels, pose: ClipPose): Channels {
  return { bones: { ...base.bones, ...pose.bones }, move: pose.move ?? base.move };
}

function blend(a: Channels, b: Channels, u: number): Channels {
  if (u >= 1) return b;
  if (u <= 0) return a;
  const bones: Record<string, Vec3> = {};
  for (const name of new Set([...Object.keys(a.bones), ...Object.keys(b.bones)])) bones[name] = lerp3(a.bones[name] ?? [0, 0, 0], b.bones[name] ?? [0, 0, 0], u);
  return { bones, move: lerp3(a.move ?? [0, 0, 0], b.move ?? [0, 0, 0], u) };
}

export function clipChannels(rig: Rig, subject: SceneSubject, durationSec: number, t: number, scale: number, phase = 0, library: LayoutLibrary = BUILTIN_LIBRARY, facingYaw?: number): Channels {
  const base = autoChannels(rig, subject, durationSec, t, scale, phase, library, facingYaw);
  const clips = subject.clips ?? [];
  let i = -1;
  for (let k = 0; k < clips.length; k += 1) if (clips[k]!.t <= t) i = k;
  if (i < 0) return base;
  const cur = over(base, entryPose(rig, subject, clips[i]!, t, scale, phase, library));
  if (library.version !== BUILTIN_LIBRARY.version) return inertial(rig, subject, durationSec, t, scale, phase, library, clips, i, cur, facingYaw);
  const u = smooth((t - clips[i]!.t) / CLIP_CROSSFADE_SEC);
  if (u >= 1) return cur;
  const prev = i > 0 ? over(base, entryPose(rig, subject, clips[i - 1]!, t, scale, phase, library)) : base;
  return blend(prev, cur, u);
}

/** How long the old pose's difference takes to fade after a clip change, and its decay (critically damped, no overshoot). */
export const INERTIA_SEC = 0.5;

/**
 * Inertial blending: the new clip plays at full strength from its first frame, and the difference from where the body was
 * fades away smoothly. Snappy starts (a punch, a flinch) stay snappy, and nothing plays half-and-half with the clip before it.
 */
function inertial(rig: Rig, subject: SceneSubject, durationSec: number, t: number, scale: number, phase: number, library: LayoutLibrary, clips: readonly SceneClipKey[], i: number, cur: Channels, facingYaw?: number): Channels {
  const sw = clips[i]!.t;
  const tau = t - sw;
  // A clip from the first frame (seated, lying) is how the shot opens, not something the body moves into.
  if (tau >= INERTIA_SEC || sw <= 1e-3) return cur;
  // Inertialization: at the switch, the difference between where the body was and where the new clip starts, and how fast that
  // difference was changing, both fade out together (a critically damped spring). The old movement carries on for a moment and
  // settles, instead of freezing the instant the new clip begins.
  const at = (tt: number, k: number): Channels => {
    const base = autoChannels(rig, subject, durationSec, tt, scale, phase, library, facingYaw);
    return k >= 0 ? over(base, entryPose(rig, subject, clips[k]!, tt, scale, phase, library)) : base;
  };
  const h = 1 / 60;
  const prev0 = at(sw, i - 1), prev1 = at(sw - h, i - 1);
  const cur0 = at(sw, i), cur1 = at(sw + h, i);
  const w = 14;
  const fade = (x0: number, v0: number, limit: number) => {
    const v = clamp(v0, -limit, limit);
    return (x0 + (v + w * x0) * tau) * Math.exp(-w * tau);
  };
  const bones: Record<string, Vec3> = {};
  for (const name of new Set([...Object.keys(cur.bones), ...Object.keys(prev0.bones), ...Object.keys(cur0.bones)])) {
    const c = cur.bones[name] ?? [0, 0, 0];
    const p0 = prev0.bones[name] ?? [0, 0, 0], p1 = prev1.bones[name] ?? [0, 0, 0];
    const q0 = cur0.bones[name] ?? [0, 0, 0], q1 = cur1.bones[name] ?? [0, 0, 0];
    bones[name] = [0, 1, 2].map((k) => c[k]! + fade(p0[k]! - q0[k]!, (p0[k]! - p1[k]!) / h - (q1[k]! - q0[k]!) / h, 600)) as Vec3;
  }
  const pm0 = prev0.move ?? [0, 0, 0], pm1 = prev1.move ?? [0, 0, 0];
  const qm0 = cur0.move ?? [0, 0, 0], qm1 = cur1.move ?? [0, 0, 0];
  const cm = cur.move ?? [0, 0, 0];
  return { bones, move: [0, 1, 2].map((k) => cm[k]! + fade(pm0[k]! - qm0[k]!, (pm0[k]! - pm1[k]!) / h - (qm1[k]! - qm0[k]!) / h, 3)) as Vec3 };
}

/** A blow's push on the body over time: a quick snap that peaks near 75 ms, swings back a little and settles (underdamped spring). */
const JOLT_W = 18;
const JOLT_Z = 0.45;
const joltRaw = (tau: number) => (tau <= 0 ? 0 : Math.exp(-JOLT_Z * JOLT_W * tau) * Math.sin(JOLT_W * Math.sqrt(1 - JOLT_Z * JOLT_Z) * tau));
const JOLT_PEAK = Math.max(...Array.from({ length: 200 }, (_, i) => joltRaw(i / 1000)));
export const joltCurve = (tau: number) => joltRaw(tau) / JOLT_PEAK;

function keyed<K extends { t: number }>(keys: readonly K[], t: number): { a: K; b: K; u: number } {
  const first = keys[0]!;
  const last = keys[keys.length - 1]!;
  if (t <= first.t) return { a: first, b: first, u: 0 };
  if (t >= last.t) return { a: last, b: last, u: 0 };
  for (let i = 0; i < keys.length - 1; i += 1) {
    const a = keys[i]!;
    const b = keys[i + 1]!;
    if (t >= a.t && t <= b.t) return { a, b, u: smooth(b.t === a.t ? 0 : (t - a.t) / (b.t - a.t)) };
  }
  return { a: last, b: last, u: 0 };
}

/* ---------- Skeleton ---------- */

export interface BoneWorld { pos: Vec3; q: Quat }
export type Skeleton = Record<string, BoneWorld>;

function forward(rig: Rig, scale: number, origin: Vec3, rootQ: Quat, local: Record<string, Quat>, move: Vec3): Skeleton {
  const out: Skeleton = {};
  for (const bone of rig.bones) {
    const q = local[bone.name] ?? [0, 0, 0, 1];
    const off = scale3(bone.offset, scale);
    if (!bone.parent) {
      out[bone.name] = { pos: add3(origin, qRot(rootQ, add3(off, move))), q: qMul(rootQ, q) };
    } else {
      const p = out[bone.parent]!;
      out[bone.name] = { pos: add3(p.pos, qRot(p.q, off)), q: qMul(p.q, q) };
    }
  }
  return out;
}

function boxPoint(spec: SceneSpec, target: SceneReachTarget, t: number): Vec3 {
  if (Array.isArray(target)) return target;
  const other = spec.subjects.find((s) => s.id === target.subject);
  if (!other) return [0, 0, 0];
  const c = sampleSubject(other, t).pos;
  const h = other.size[1];
  const dy = target.part === "head" ? h * 0.42 : target.part === "hips" ? 0 : target.part === "feet" ? -h * 0.47 : h * 0.2;
  return [c[0], c[1] + dy, c[2]];
}

function reachAt(spec: SceneSpec, keys: readonly { t: number; to: SceneReachTarget; w?: number }[], t: number): { to: Vec3; w: number } {
  const { a, b, u } = keyed(keys, t);
  return { to: lerp3(boxPoint(spec, a.to, t), boxPoint(spec, b.to, t), u), w: lerp(a.w ?? 1, b.w ?? 1, u) };
}

/** Two-bone solve: moves the upper and lower bone so the end joint lands on `target`, bending toward the current elbow or knee. */
function solveLimb(rig: Rig, scale: number, origin: Vec3, rootQ: Quat, local: Record<string, Quat>, move: Vec3, chain: readonly [string, string, string], poleHint: Vec3, target: Vec3, fixedPole = false): void {
  const [upper, lower, end] = chain;
  let sk = forward(rig, scale, origin, rootQ, local, move);
  const A = sk[upper]!.pos;
  const B = sk[lower]!.pos;
  const C = sk[end]!.pos;
  const l1 = len3(sub3(B, A));
  const l2 = len3(sub3(C, B));
  const toT = sub3(target, A);
  const d = clamp(len3(toT), Math.abs(l1 - l2) + 1e-3, l1 + l2 - 1e-3);
  const dir = unit(toT);
  const bend = sub3(B, A);
  // A planted leg always bends its knee toward the body's front. Following the current knee flipped it backwards whenever the
  // hip passed over the foot and the leg was nearly straight.
  let pole = fixedPole ? sub3(qRot(rootQ, poleHint), scale3(dir, dot3(qRot(rootQ, poleHint), dir))) : sub3(bend, scale3(dir, dot3(bend, dir)));
  if (len3(pole) < 1e-3 * scale) pole = sub3(qRot(rootQ, poleHint), scale3(dir, dot3(qRot(rootQ, poleHint), dir)));
  pole = unit(pole);
  const cosA = clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1);
  const sinA = Math.sqrt(1 - cosA * cosA);
  const B2 = add3(A, add3(scale3(dir, cosA * l1), scale3(pole, sinA * l1)));
  const C2 = add3(A, scale3(dir, d));
  const parentQ = (name: string) => { const p = rig.bones.find((x) => x.name === name)!.parent; return p ? sk[p]!.q : rootQ; };
  const upperWorld = qMul(qFromTo(unit(sub3(B, A)), unit(sub3(B2, A))), sk[upper]!.q);
  local[upper] = qMul(qInv(parentQ(upper)), upperWorld);
  sk = forward(rig, scale, origin, rootQ, local, move);
  const lowerWorld = qMul(qFromTo(unit(sub3(sk[end]!.pos, sk[lower]!.pos)), unit(sub3(C2, sk[lower]!.pos))), sk[lower]!.q);
  local[lower] = qMul(qInv(sk[upper]!.q), lowerWorld);
}

export interface RigPose { skeleton: Skeleton; origin: Vec3; rootQ: Quat; scale: number }

/** Poses one figure at `t`: clips, then the model's bone keys, head-look, then hand and foot reach. */
export function poseFigure(spec: SceneSpec, subject: SceneSubject, rig: Rig, t: number, root: { pos: Vec3; yaw: number }, phase = 0, library: LayoutLibrary = libraryFor(spec.library), opts: { lockFeet?: boolean } = {}): RigPose {
  const scale = rigScale(rig, subject.size);
  const origin: Vec3 = [root.pos[0], root.pos[1] - subject.size[1] / 2, root.pos[2]];
  const rootQ = qYawDeg(root.yaw);
  const ch = clipChannels(rig, subject, spec.durationSec, t, scale, phase, library, root.yaw);
  const channels: Record<string, Vec3> = { ...ch.bones };
  // Limits stop the model's keys from breaking a joint. A clip's own pose may sit past them and is kept.
  const fromClip: Record<string, Vec3> = ch.bones;
  const move: Vec3 = ch.move ? scale3(ch.move, scale) : [0, 0, 0];
  for (const track of subject.bones ?? []) {
    const { a, b, u } = keyed(track.keys, t);
    const rot = lerp3(a.rot, b.rot, u);
    const cur = channels[track.bone] ?? [0, 0, 0];
    channels[track.bone] = [cur[0] + rot[0], cur[1] + rot[1], cur[2] + rot[2]];
    if (track.bone === "hips" && (a.move || b.move)) {
      const mv = lerp3(a.move ?? [0, 0, 0], b.move ?? [0, 0, 0], u);
      move[0] += mv[0]; move[1] += mv[1]; move[2] += mv[2];
    }
  }
  const R = subject as ResolvedSubject;
  // The body answers a blow: trunk and head snap along it and settle, head a beat behind, arms thrown out.
  for (const j of R.jolts ?? []) {
    const tau = t - j.t;
    if (tau < 0 || tau > 1.2) continue;
    const local = qRot(qInv(rootQ), j.dir);
    const a = joltCurve(tau) * j.force;
    const lag = joltCurve(tau - 0.05) * j.force;
    const top = j.part === "head" ? 1.6 : j.part === "hips" || j.part === "feet" ? 0.6 : 1;
    const addTo = (bone: string, bend: number, side: number) => { const cur = channels[bone] ?? [0, 0, 0]; channels[bone] = [cur[0] + bend, cur[1], cur[2] + side]; };
    addTo("spine", 12 * a * local[2], 8 * a * local[0]);
    addTo("chest", 20 * a * local[2], 12 * a * local[0]);
    addTo("neck", 10 * lag * top * local[2], 8 * lag * top * local[0]);
    addTo("head", 16 * lag * top * local[2], 10 * lag * top * local[0]);
    if (j.part === "hips" || j.part === "feet") addTo("hips", -10 * a * local[2], 0);
    for (const arm of ["upperArmL", "upperArmR"]) addTo(arm, 0, 14 * Math.abs(a));
  }
  // Lean into turns and speed changes, like a body keeping its balance. Built-in scenes keep their exact old motion.
  if (library.version !== BUILTIN_LIBRARY.version && subject.keys.length > 1) {
    const y0 = sampleRoot(spec, subject, t - 0.15).yaw;
    const y1 = sampleRoot(spec, subject, t + 0.15).yaw;
    const turn = ((((y1 - y0) % 360) + 540) % 360 - 180) / 0.3;
    const v = travelSpeed(subject, t, spec.durationSec) / scale;
    const acc = (travelSpeed(subject, t + 0.15, spec.durationSec) - travelSpeed(subject, t - 0.15, spec.durationSec)) / 0.3 / scale;
    const bank = clamp(turn * v * 0.02, -12, 12);
    const pitch = clamp(acc * 2.5, -8, 10);
    if (Math.abs(bank) > 0.05 || Math.abs(pitch) > 0.05) {
      for (const [bone, share] of [["spine", 0.4], ["chest", 0.6]] as const) {
        const cur = channels[bone] ?? [0, 0, 0];
        channels[bone] = [cur[0] + pitch * share, cur[1], cur[2] + bank * share];
      }
    }
  }
  if (rig.id === "person" && !libraryIsBuiltin(library)) alive(channels, spec, R, t, phase);
  const look = subject.reach?.find((r) => r.limb === "head-look");
  if (look) {
    const { to, w } = reachAt(spec, look.keys, t);
    const neck = rig.bones.find((x) => x.name === "neck");
    if (neck && w > 0) {
      const sk = forward(rig, scale, origin, rootQ, {}, move);
      const rel = qRot(qInv(rootQ), sub3(to, sk.neck!.pos));
      const yaw = Math.atan2(rel[0], rel[2]) * DEG;
      const pitch = -Math.atan2(rel[1], Math.hypot(rel[0], rel[2])) * DEG;
      for (const [name, share] of [["neck", 0.4], ["head", 0.6]] as const) {
        const cur = channels[name] ?? [0, 0, 0];
        channels[name] = [cur[0] + pitch * share * w, cur[1] + yaw * share * w, cur[2]];
      }
    }
  }
  const local: Record<string, Quat> = {};
  for (const bone of rig.bones) {
    const c = channels[bone.name];
    if (!c) continue;
    const base = fromClip[bone.name] ?? [0, 0, 0];
    const lim = (i: 0 | 1 | 2) => clamp(c[i], Math.min(bone.limits[i][0], base[i]), Math.max(bone.limits[i][1], base[i]));
    local[bone.name] = qEulerDeg(bone.bendSign * lim(0), lim(1), bone.sideSign * lim(2));
  }
  const reaching = new Set<string>();
  const reachAll = () => {
    for (const track of subject.reach ?? []) {
      const chain = rig.limbs[track.limb as keyof Rig["limbs"]];
      if (!chain) continue;
      const { to, w } = reachAt(spec, track.keys, t);
      if (w <= 0.001) continue;
      reaching.add(track.limb);
      const sk = forward(rig, scale, origin, rootQ, local, move);
      const now = sk[chain[2]]!.pos;
      const goal = lerp3(now, to, clamp(w, 0, 1));
      // Just out of reach: shift the weight toward it, as a body leans into a punch or a grab, before bending the limb.
      const root = sk[chain[0]]!.pos;
      const length = len3(sub3(sk[chain[1]]!.pos, root)) + len3(sub3(now, sk[chain[1]]!.pos));
      const over = len3(sub3(goal, root)) - length * 0.97;
      if (over > 0) {
        const flatDir = unit([goal[0] - root[0], 0, goal[2] - root[2]]);
        const shift = qRot(qInv(rootQ), scale3(flatDir, Math.min(over, 0.3 * scale)));
        move[0] += shift[0]; move[2] += shift[2];
      }
      solveLimb(rig, scale, origin, rootQ, local, move, chain, rig.poles[track.limb as keyof Rig["poles"]] ?? [0, 0, 1], goal);
    }
  };
  reachAll();
  const skeleton = forward(rig, scale, origin, rootQ, local, move);
  // Ground contact: no part of the body sinks under the floor, and a body lying, sitting or crawling on the floor rests on it
  // instead of floating where its keys left it. A jump keeps its height. Built-in scenes keep their exact old motion.
  if (rig.id === "person" && !libraryIsBuiltin(library)) {
    // The floor under each joint is the ground or the top of a step, a platform or a box the body is standing on.
    const lowest = Math.min(...Object.values(skeleton).map((b) => b.pos[1] - floorAt(spec, subject, b.pos, t, scale, library))) - GROUND_MARGIN * scale;
    // Over stairs or a landing the feet follow the steps both ways, so a body keyed straight from the top to the bottom walks
    // down them instead of gliding on a slope. A jump keeps its height.
    const clip = activeClip(subject, t);
    const onSteps = !AIRBORNE.has(clip) && floorAt(spec, subject, [skeleton.hips!.pos[0], skeleton.hips!.pos[1], skeleton.hips!.pos[2]], t, scale, library) > 0.05;
    // Going down onto the floor (a fall starting) eases in over a fifth of a second instead of dropping the body in one frame.
    const settle = ramp(t - activeClipStart(subject, t), 0, 0.2);
    // Walking or running, a foot is on the floor: the gait clips bend the legs without lowering the hips, which left the whole
    // body floating up to 45 cm off the ground mid-stride. The hips come down until the lowest foot touches, as foot-placement
    // IK does in games. A jump keeps its height.
    // On its feet (standing, walking, running, fighting), a figure stands on the floor: the hips follow a smooth blend of the two
    // feet's heights, not whichever foot is lowest (switching feet in one frame jolted the body at every step). The gait clips
    // bend the legs without lowering the hips, which left bodies floating mid-stride, and doing this only while moving made the
    // body pop up 14 cm in one frame as a run came to a stop. Seated, airborne and floor poses keep their own height; moving
    // between those and standing eases over a quarter of a second.
    // A foot reaching for something (a kick) is not one the body stands on.
    const above = (f: "footL" | "footR") => reaching.has(f) ? Infinity : skeleton[f]!.pos[1] - floorAt(spec, subject, skeleton[f]!.pos, t, scale, library) - GROUND_MARGIN * scale;
    const k = 0.03 * scale;
    let fa = above("footL"), fb = above("footR");
    if (!Number.isFinite(fa) && !Number.isFinite(fb)) { fa = 0; fb = 0; } else if (!Number.isFinite(fa)) fa = fb + 1; else if (!Number.isFinite(fb)) fb = fa + 1;
    const fm = Math.min(fa, fb);
    const soft = fm - k * Math.log(Math.exp(-(fa - fm) / k) + Math.exp(-(fb - fm) / k));
    const standing = (name: string) => !AIRBORNE.has(name) && !SEATED_POSES.has(name) && !GROUND_POSES.has(name);
    // The floor under each foot already knows about steps, so stairs use the same rule: holding the body by its single lowest
    // point on the stairs and by both feet off them jumped the hips 17 cm where the flight ends.
    const g = standingWeight(subject, t, standing);
    const own = lowest < 0 || (onSteps && g < 1) ? -lowest : GROUND_POSES.has(clip) ? -lowest * settle : 0;
    // Lowered onto the feet as much as standing asks for; only ever pushed up when something would go below the floor.
    const settled = own * (1 - g) + -soft * g;
    const dy = Math.max(settled, lowest < 0 ? -lowest : -Infinity);
    // Solid props: a pillar, a wall or a box pushes the body back out of itself instead of letting it pass through.
    let sk = skeleton;
    let moved = Math.abs(dy) > 1e-4;
    origin[1] += dy;
    if (moved) sk = forward(rig, scale, origin, rootQ, local, move);
    for (let pass = 0; pass < 4; pass += 1) {
      const push = propPush(spec, subject, rig, sk, t, BODY_RADIUS * scale);
      if (!push) break;
      origin[0] += push[0]; origin[2] += push[2];
      sk = forward(rig, scale, origin, rootQ, local, move);
      moved = true;
    }
    // Settling the body moved every limb with it; reaches are aimed again so a fist or a kick still lands where it was aimed.
    if (moved && reaching.size) { reachAll(); sk = forward(rig, scale, origin, rootQ, local, move); }
    // An arm that ends up in a post or a wall stops against it: the hand is put just outside and the arm bends to it, instead of
    // the whole body being shoved aside (or the arm passing through).
    for (const hand of ["handL", "handR"] as const) {
      const chain = rig.limbs[hand];
      if (!chain || reaching.has(hand)) continue;
      // The hand alone decides, and the elbow keeps its own bend, so the correction grows from nothing as the hand meets the
      // surface instead of switching the arm to another shape on the first frame.
      const worst = pointOut(spec, subject, sk[chain[2]]!.pos, t, BODY_RADIUS * scale);
      if (!worst) continue;
      // A soft stop: the hand is let a few centimetres into the margin and eased out, so it slows against the surface over a
      // few frames instead of stopping dead in one.
      const depth = len3(worst);
      const soft = depth * smooth(depth / (0.08 * scale));
      solveLimb(rig, scale, origin, rootQ, local, move, chain, rig.poles[hand] ?? [0, 0, 1], add3(sk[chain[2]]!.pos, scale3(worst, soft / Math.max(1e-6, depth))));
      sk = forward(rig, scale, origin, rootQ, local, move);
      moved = true;
    }
    // Feet that carry weight stay where they landed (see `footLocks`): the leg bends to hold the foot on its spot.
    if (opts.lockFeet !== false && !subject.group && phase === 0) {
      const locks = footLocks(spec, subject, rig, library);
      let locked = false;
      for (const foot of ["footL", "footR"] as const) {
        const chain = rig.limbs[foot];
        if (!chain || subject.reach?.some((r) => r.limb === foot && reachAt(spec, r.keys, t).w > 0.01)) continue;
        // Held fully while the foot is down; let go after it lifts, over at most half the time before that foot lands again, so a
        // short sprint contact is not spent half-released.
        const list = locks[foot];
        const k = list.findIndex((l, j) => t >= l.t0 && t <= l.t1 + Math.min(LOCK_OUT, ((list[j + 1]?.t0 ?? Infinity) - l.t1) / 2));
        if (k < 0) continue;
        const lock = list[k]!;
        const out = Math.min(LOCK_OUT, ((list[k + 1]?.t0 ?? Infinity) - lock.t1) / 2);
        const w = t <= lock.t1 ? 1 : 1 - smoother((t - lock.t1) / Math.max(1e-3, out));
        if (w <= 0.001) continue;
        const now = sk[chain[2]]!.pos;
        solveLimb(rig, scale, origin, rootQ, local, move, chain, rig.poles[foot] ?? [0, 0, 1], lerp3(now, lock.pos, w), true);
        locked = true;
      }
      if (locked) { sk = forward(rig, scale, origin, rootQ, local, move); moved = true; }
    }
    if (moved) return { skeleton: sk, origin, rootQ, scale };
  }
  return { skeleton, origin, rootQ, scale };
}

/** When and where each foot of a figure carries weight, for checks and tests (`spec` resolved, as posing uses it). */
export function footContacts(spec: SceneSpec, subject: SceneSubject, library: LayoutLibrary = libraryFor(spec.library)): Record<"footL" | "footR", Array<{ t0: number; t1: number; pos: Vec3 }>> {
  return footLocks(spec, subject, RIGS.person, library);
}

/** The shortest time a foot takes to leave one spot and land on another. */
const MIN_STEP = 0.15;

/** How long a foot takes to come off its spot once it lifts (the heel peels up). A landing foot stops dead, with no ease in. */
const LOCK_OUT = 0.22;
const LOCK_FPS = 48;
const lockCache = new WeakMap<SceneSpec, Map<string, Record<"footL" | "footR", FootLock[]>>>();
interface FootLock { t0: number; t1: number; pos: Vec3 }

/**
 * When each foot carries weight, and where: worked out once per figure from its own motion. A foot is down while it is within a
 * few centimetres of the lowest it gets above the floor under it and nearly still; it is held where it landed until it lifts,
 * or until the body has carried on more than a fifth of a metre past it (then the step is over). Clips and blends can then
 * move the body however they like without the feet skating.
 */
function footLocks(spec: SceneSpec, subject: SceneSubject, rig: Rig, library: LayoutLibrary): Record<"footL" | "footR", FootLock[]> {
  let bySpec = lockCache.get(spec);
  if (!bySpec) { bySpec = new Map(); lockCache.set(spec, bySpec); }
  const hit = bySpec.get(subject.id);
  if (hit) return hit;
  const scale = rigScale(rig, subject.size);
  const n = Math.round(spec.durationSec * LOCK_FPS);
  const dt = 1 / LOCK_FPS;
  const feet: Record<"footL" | "footR", Array<{ p: Vec3; h: number; hip: Vec3; leg: number }>> = { footL: [], footR: [] };
  for (let i = 0; i <= n; i += 1) {
    const t = i * dt;
    const clip = activeClip(subject, t);
    const sk = poseFigure(spec, subject, rig, t, sampleRoot(spec, subject, t), 0, library, { lockFeet: false }).skeleton;
    for (const f of ["footL", "footR"] as const) {
      const p = sk[f]!.pos;
      // Clips that leave the floor on purpose never lock.
      const [upper, lower] = f === "footL" ? ["upperLegL", "lowerLegL"] : ["upperLegR", "lowerLegR"];
      const hip = sk[upper]!.pos, knee = sk[lower]!.pos;
      feet[f].push({ p, h: AIRBORNE.has(clip) ? Infinity : p[1] - floorAt(spec, subject, p, t, scale, library), hip, leg: len3(sub3(knee, hip)) + len3(sub3(p, knee)) });
    }
  }
  const out: Record<"footL" | "footR", FootLock[]> = { footL: [], footR: [] };
  for (const f of ["footL", "footR"] as const) {
    const xs = feet[f];
    const heights = xs.map((x) => x.h).filter(Number.isFinite).sort((a, b) => a - b);
    if (!heights.length) continue;
    const base = heights[Math.floor(heights.length * 0.05)]!;
    // Down is about height only: the pack's run touches down for a few hundredths of a second while its foot still sweeps fast,
    // so a speed test never saw it as planted. A foot stays down until it lifts, or until the hips have gone further from it than
    // a leg can reach (then the step is over and it comes off).
    const down = (i: number) => xs[i]!.h < base + 0.035 * scale;
    const reach = 0.55 * scale;
    let i = 0;
    while (i <= n) {
      if (!down(i)) { i += 1; continue; }
      const start = i;
      const pos: Vec3 = [xs[i]!.p[0], xs[i]!.p[1], xs[i]!.p[2]];
      let end = i;
      while (end + 1 <= n && down(end + 1) && Math.hypot(xs[end + 1]!.hip[0] - pos[0], xs[end + 1]!.hip[2] - pos[2]) < reach) end += 1;
      // Held where it landed on the ground, at the height it settles to once flat: the landing frame is the heel strike, with
      // the ankle a few centimetres up, and holding it there shortened the standing leg, so its knee bent mid-stance and both
      // knees dipped together at every step change.
      // Measured above the floor, and only over the floor it landed on: on a flight the unlocked foot drifts over another tread.
      let settle = xs[start]!.h;
      const floorAtStart = xs[start]!.p[1] - xs[start]!.h;
      for (let k = start; k <= end; k += 1) if (Math.abs(xs[k]!.p[1] - xs[k]!.h - floorAtStart) < 0.01) settle = Math.min(settle, xs[k]!.h);
      // On level ground only: a foot landing on a step, a platform or a box keeps its landing height (the stair tests hold it
      // to the treads), and never below the foot's usual lowest height over the shot.
      if (Math.abs(floorAtStart) < 0.01) pos[1] -= xs[start]!.h - Math.max(settle, Math.min(base, xs[start]!.h));
      if (end > start) out[f].push({ t0: start * dt, t1: end * dt, pos });
      i = end + 1;
    }
    // A foot cannot leave one spot and land on another in a few hundredths of a second. Contacts close together are one
    // contact when the foot barely moved; otherwise the next one starts late enough for a real step.
    const tidy: FootLock[] = [];
    for (const c of out[f]) {
      const prev = tidy[tidy.length - 1];
      if (prev && c.t0 - prev.t1 < MIN_STEP) {
        if (Math.hypot(c.pos[0] - prev.pos[0], c.pos[2] - prev.pos[2]) < 0.12 * scale) { prev.t1 = c.t1; continue; }
        const t0 = prev.t1 + MIN_STEP;
        if (t0 >= c.t1 - dt) continue;
        tidy.push({ ...c, t0 });
        continue;
      }
      tidy.push({ ...c });
    }
    out[f] = tidy;
  }
  bySpec.set(subject.id, out);
  return out;
}

function bodyMiddle(skeleton: Skeleton): Vec3 {
  const all = Object.values(skeleton);
  const n = Math.max(1, all.length);
  return [all.reduce((a, b) => a + b.pos[0], 0) / n, 0, all.reduce((a, b) => a + b.pos[2], 0) / n];
}

/** The smallest move on the ground that takes one point out of every solid prop it is inside (null when outside them all). */
function pointOut(spec: SceneSpec, self: SceneSubject, p: Vec3, t: number, margin: number): Vec3 | null {
  let best: Vec3 | null = null;
  for (const prop of spec.subjects) {
    if (prop.id === self.id || prop.asset || prop.shape === "plane" || prop.shape === "capsule" || prop.hold) continue;
    const at = sampleSubject(prop, t);
    if (p[1] > at.pos[1] + prop.size[1] / 2 + margin) continue;
    const yaw = (at.yaw * Math.PI) / 180;
    const cos = Math.cos(yaw), sin = Math.sin(yaw);
    const dx = p[0] - at.pos[0], dz = p[2] - at.pos[2];
    let out: Vec3 | null = null;
    if (prop.shape === "box") {
      const lx = dx * cos - dz * sin, lz = dx * sin + dz * cos;
      const hx = prop.size[0] / 2 + margin, hz = prop.size[2] / 2 + margin;
      if (Math.abs(lx) < hx && Math.abs(lz) < hz) {
        const px = hx - Math.abs(lx), pz = hz - Math.abs(lz);
        const [ox, oz] = px < pz ? [Math.sign(lx || 1) * px, 0] : [0, Math.sign(lz || 1) * pz];
        out = [ox * cos + oz * sin, 0, -ox * sin + oz * cos];
      }
    } else {
      const r = Math.max(prop.size[0], prop.size[2]) / 2 + margin;
      const d = Math.hypot(dx, dz);
      if (d < r) out = d > 1e-4 ? [(dx / d) * (r - d), 0, (dz / d) * (r - d)] : [r, 0, 0];
    }
    if (out && (!best || len3(out) > len3(best))) best = out;
  }
  return best;
}

const ARM_BONES = new Set(["lowerArmL", "handL", "lowerArmR", "handR"]);

/** How far a body part reaches out from the joint inside it, for keeping clear of props (metres at reference size). */
const BODY_RADIUS = 0.1;

/**
 * The smallest move on the ground that takes every joint out of every solid prop (a cylinder, a box or a sphere that is not a
 * figure, a flat plane or the ground). Null when nothing is inside one.
 */
function propPush(spec: SceneSpec, self: SceneSubject, rig: Rig, skeleton: Skeleton, t: number, margin: number): Vec3 | null {
  const feet = Math.min(skeleton.footL?.pos[1] ?? Infinity, skeleton.footR?.pos[1] ?? Infinity, ...Object.values(skeleton).map((b) => b.pos[1]));
  let best: Vec3 | null = null;
  let bestLen = 0;
  for (const prop of spec.subjects) {
    if (prop.id === self.id || prop.asset || prop.shape === "plane" || prop.shape === "capsule") continue;
    if ((self as ResolvedSubject).holds?.length || prop.hold) continue;
    const at = sampleSubject(prop, t);
    const top = at.pos[1] + prop.size[1] / 2;
    // Something the body stands on (a step, a platform) holds it up; it does not push it aside.
    if (top <= feet + STEP_UP * (margin / BODY_RADIUS)) continue;
    const yaw = (at.yaw * Math.PI) / 180;
    const cos = Math.cos(yaw), sin = Math.sin(yaw);
    // Each joint, and the point of each bone nearest the prop, so a shin across a pillar counts even with both ends clear.
    const points: Vec3[] = [];
    for (const b of rig.bones) {
      // Forearms and hands are left out: a flung arm meeting a post stops against it (see below), it does not shove the whole
      // body aside (that moved a falling body 45 cm in one frame). Shoulders and upper arms belong to the trunk.
      if (ARM_BONES.has(b.name)) continue;
      const end = skeleton[b.name]?.pos;
      if (!end) continue;
      points.push(end);
      const start = b.parent ? skeleton[b.parent]?.pos : undefined;
      if (!start) continue;
      const sx = end[0] - start[0], sz = end[2] - start[2];
      const l2 = sx * sx + sz * sz;
      const u = l2 > 1e-8 ? Math.min(1, Math.max(0, ((at.pos[0] - start[0]) * sx + (at.pos[2] - start[2]) * sz) / l2)) : 0;
      points.push([start[0] + sx * u, start[1] + (end[1] - start[1]) * u, start[2] + sz * u]);
    }
    for (const point of points) {
      if (point[1] > top + margin) continue;
      const dx = point[0] - at.pos[0], dz = point[2] - at.pos[2];
      let out: Vec3 | null = null;
      if (prop.shape === "box") {
        // Into the box's own frame, out through the nearest side, and back.
        const lx = dx * cos - dz * sin, lz = dx * sin + dz * cos;
        const hx = prop.size[0] / 2 + margin, hz = prop.size[2] / 2 + margin;
        if (Math.abs(lx) < hx && Math.abs(lz) < hz) {
          const px = hx - Math.abs(lx), pz = hz - Math.abs(lz);
          const [ox, oz] = px < pz ? [Math.sign(lx || 1) * px, 0] : [0, Math.sign(lz || 1) * pz];
          out = [ox * cos + oz * sin, 0, -ox * sin + oz * cos];
        }
      } else {
        // A round prop: the whole body moves straight away from its centre (through the body's middle), as far as the joint needs.
        const r = Math.max(prop.size[0], prop.size[2]) / 2 + margin;
        if (Math.hypot(dx, dz) < r) {
          const mid = bodyMiddle(skeleton);
          const ux0 = mid[0] - at.pos[0], uz0 = mid[2] - at.pos[2];
          const ul = Math.hypot(ux0, uz0);
          const [ux, uz] = ul > 1e-4 ? [ux0 / ul, uz0 / ul] : [1, 0];
          const along = dx * ux + dz * uz;
          const need = -along + Math.sqrt(Math.max(0, along * along - (dx * dx + dz * dz - r * r)));
          out = [ux * need, 0, uz * need];
        }
      }
      if (out) { const l = Math.hypot(out[0], out[2]); if (l > bestLen) { best = out; bestLen = l; } }
    }
  }
  return best;
}

/** Poses that sit on something (a chair, a car seat): the feet are not what holds the body up. */
const SEATED_POSES = new Set(["seated", "seated-talk", "sit", "drive", "stand-up"]);

/** How much the figure is standing on its feet at `t` (0 to 1), easing over a quarter of a second when its pose changes kind. */
function standingWeight(subject: SceneSubject, t: number, standing: (clip: string) => boolean): number {
  const clips = subject.clips ?? [];
  let i = -1;
  for (let k = 0; k < clips.length; k += 1) if (clips[k]!.t <= t) i = k;
  const now = i < 0 ? true : standing(clips[i]!.clip === "auto" ? "auto" : clips[i]!.clip);
  if (i < 0) return 1;
  const before = i === 0 ? true : standing(clips[i - 1]!.clip);
  if (now === before) return now ? 1 : 0;
  const u = ramp(t - clips[i]!.t, 0, 0.25);
  return now ? u : 1 - u;
}

/** Clips that leave the floor on purpose. */
const AIRBORNE = new Set(["jump", "long-jump", "leap", "jump-start", "airborne", "land", "climb-up"]);

/** The highest a surface can be under a joint and still count as floor for it (a stair step), at reference size. */
const STEP_UP = 0.3;

/**
 * The floor under a point: the ground, or the top of a solid block or post below it (a stair step, a landing, a platform, a
 * crate someone stands on). Tops more than a step above the point are walls, not floor.
 */
function floorAt(spec: SceneSpec, self: SceneSubject, p: Vec3, t: number, scale: number, library: LayoutLibrary): number {
  let floor = 0;
  for (const s of spec.subjects) {
    if (s.id === self.id || s.hold || s.group) continue;
    if (s.asset && STANDABLE.has(s.asset)) { floor = Math.max(floor, partsFloor(s, findAsset(s.asset, library), sampleSubject(s, t), p, scale)); continue; }
    if (s.asset || (s.shape !== "box" && s.shape !== "cylinder")) continue;
    if ((s as ResolvedSubject).flights?.length) continue;
    const at = sampleSubject(s, t);
    const top = at.pos[1] + s.size[1] / 2;
    if (top <= floor || top > p[1] + STEP_UP * scale) continue;
    const dx = p[0] - at.pos[0], dz = p[2] - at.pos[2];
    let inside: boolean;
    if (s.shape === "box") {
      const yaw = (at.yaw * Math.PI) / 180;
      const lx = dx * Math.cos(yaw) - dz * Math.sin(yaw), lz = dx * Math.sin(yaw) + dz * Math.cos(yaw);
      inside = Math.abs(lx) <= s.size[0] / 2 && Math.abs(lz) <= s.size[2] / 2;
    } else inside = Math.hypot(dx, dz) <= Math.max(s.size[0], s.size[2]) / 2;
    if (inside) floor = top;
  }
  return floor;
}

/** The top of the stair step or landing under a point, or 0 when the point is beside it or more than a step below its top. */
function partsFloor(s: SceneSubject, asset: LayoutAsset | undefined, at: { pos: Vec3; yaw: number }, p: Vec3, scale: number): number {
  if (!asset?.parts) return 0;
  const yaw = (at.yaw * Math.PI) / 180;
  const dx = p[0] - at.pos[0], dz = p[2] - at.pos[2];
  const lx = dx * Math.cos(yaw) - dz * Math.sin(yaw), lz = dx * Math.sin(yaw) + dz * Math.cos(yaw);
  let floor = 0;
  for (const part of asset.parts) {
    if (part.shape !== "box" || part.rot) continue;
    const cx = part.offset[0] * s.size[0], cz = part.offset[2] * s.size[2];
    if (Math.abs(lx - cx) > (part.size[0] * s.size[0]) / 2 || Math.abs(lz - cz) > (part.size[2] * s.size[2]) / 2) continue;
    const top = at.pos[1] + (part.offset[1] + part.size[1] / 2) * s.size[1];
    if (top > floor && top <= p[1] + STEP_UP * scale) floor = top;
  }
  return floor;
}

/**
 * A body is never still. Standing, it breathes and its weight drifts from foot to foot; after a fight (a blow given or taken)
 * the breathing is heavy and the chest hunches over it, easing off over a few seconds. Added on top of whatever plays, small
 * enough never to read as a gesture. Each figure has its own rhythm, so a crowd does not breathe in step.
 */
function alive(channels: Record<string, Vec3>, spec: SceneSpec, subject: ResolvedSubject, t: number, phase: number): void {
  let seed = phase * 7.31;
  for (let i = 0; i < subject.id.length; i += 1) seed = (seed * 31 + subject.id.charCodeAt(i)) % 997;
  const off = (seed / 997) * Math.PI * 2;
  let last = -Infinity;
  for (const j of subject.jolts ?? []) if (j.t <= t) last = Math.max(last, j.t);
  for (const a of subject.aims ?? []) if (a.to <= t + 0.5 && a.from <= t) last = Math.max(last, Math.min(a.to, t));
  const effort = last > -Infinity ? Math.exp(-Math.max(0, t - last) / 3.5) * (1 - Math.exp(-Math.max(0, t - last) / 0.4)) : 0;
  const still = travelSpeed(subject, t, spec.durationSec) < 0.3 ? 1 : 0.35;
  const rate = 0.28 + 0.75 * effort;
  const breath = Math.sin(2 * Math.PI * rate * t + off);
  const sway = Math.sin(2 * Math.PI * 0.17 * t + off * 1.7);
  const add = (bone: string, bend: number, twist: number, side: number) => { const c = channels[bone] ?? [0, 0, 0]; channels[bone] = [c[0] + bend, c[1] + twist, c[2] + side]; };
  add("chest", (1.2 + 3.5 * effort) * breath + 4 * effort, 0, 0);
  add("spine", 2 * effort, 0, 1.4 * sway * still);
  add("hips", 0, 0, -2 * sway * still);
  add("neck", -0.6 * breath - 2 * effort, 0, 0);
  add("head", 0, 2.5 * Math.sin(2 * Math.PI * 0.11 * t + off * 2.3) * still, 0.8 * sway * still);
  for (const arm of ["upperArmL", "upperArmR"]) add(arm, 0, 0, (0.8 + 2.5 * effort) * breath);
}

/**
 * Poses that keep their lowest point on the floor. A fall goes down, never up: the pack's fall clip throws the hips higher than
 * standing, which read as the body flying, so it is held to the floor all the way down.
 */
const GROUND_POSES = new Set(["lying", "lie", "collapse", "crawl", "seated-floor", "sit-floor", "push-ups", "sit-ups", "get-up-lying", "fall", "knocked-back"]);
/** How far a joint sits above the surface of the part around it (metres at reference size): the body's thickness. */
const GROUND_MARGIN = 0.05;

function activeClipStart(subject: SceneSubject, t: number): number {
  let start = -Infinity;
  for (const c of subject.clips ?? []) if (c.t <= t) start = c.t;
  return start;
}

function activeClip(subject: SceneSubject, t: number): string {
  let name = "auto";
  for (const c of subject.clips ?? []) if (c.t <= t) name = c.clip;
  return name;
}

/* ---------- Drawables: what the page builds once and moves every frame ---------- */

/** `mesh` parts name a pack mesh in `DrawConfig.meshes`; their size scales the mesh's own numbers. */
export interface DrawPart { shape: PartShape | "plane" | "mesh"; size: Vec3; mesh?: string }
/** `see` below 1 draws it see-through: a car with someone inside, so the person in the seat is in the picture. */
export interface Drawable { color: string; blob: number; parts: DrawPart[]; see?: number }
export interface DrawConfig { width: number; height: number; drawables: Drawable[]; meshes?: Record<string, PackedMesh> }

/** Part sizes in the part's own frame, from sizes given in the subject's frame, for parts turned in steps of 90 degrees. */
function localSize(size: Vec3, rot: Vec3 | undefined): Vec3 {
  if (!rot) return size;
  const q = qEulerDeg(rot[0], rot[1], rot[2]);
  const axes: Vec3[] = [qRot(q, [1, 0, 0]), qRot(q, [0, 1, 0]), qRot(q, [0, 0, 1])];
  return axes.map((a) => Math.abs(a[0]) * size[0] + Math.abs(a[1]) * size[1] + Math.abs(a[2]) * size[2]) as Vec3;
}

function assetOf(subject: SceneSubject, library: LayoutLibrary): LayoutAsset | undefined {
  return subject.asset ? findAsset(subject.asset, library) : undefined;
}

/** Mesh segments for a rig when the library draws it with them and the data is loaded; else the built-in shapes. */
function segmentsFor(rigId: Rig["id"], library: LayoutLibrary): readonly FigureSegment[] | null {
  if (!library.figures?.includes(rigId)) return null;
  const data = layoutPackData();
  const segs = data?.figures?.[rigId];
  return segs && segs.every((s) => data!.meshes[s.mesh]) ? segs : null;
}

function meshFor(asset: LayoutAsset | undefined): string | null {
  return asset?.mesh && layoutPackData()?.meshes[asset.mesh] ? asset.mesh : null;
}

function partsFor(subject: SceneSubject, asset: LayoutAsset | undefined, library: LayoutLibrary): DrawPart[] {
  if (asset?.rig) {
    const rig = RIGS[asset.rig];
    const scale = rigScale(rig, subject.size);
    const segs = segmentsFor(rig.id, library);
    if (segs) return [
      ...segs.map((g) => ({ shape: "mesh" as const, mesh: g.mesh, size: [r5(scale), r5(scale), r5(scale)] as Vec3 })),
      ...(rig.joints ?? []).map((j) => ({ shape: "ball" as const, size: [r5(j.size * scale), r5(j.size * scale), r5(j.size * scale)] as Vec3 })),
    ];
    return rig.parts.map((p) => ({ shape: p.shape, size: scale3(p.size, scale).map(r5) as Vec3 }));
  }
  const mesh = meshFor(asset);
  if (mesh) return [{ shape: "mesh", mesh, size: subject.size }];
  if (asset?.parts) return asset.parts.map((p) => ({ shape: p.shape, size: localSize([p.size[0] * subject.size[0], p.size[1] * subject.size[1], p.size[2] * subject.size[2]], p.rot).map(r5) as Vec3 }));
  return [{ shape: subject.shape, size: subject.size }];
}

/**
 * How a person is drawn in the layout clip. `figure` is the jointed body (today's drawing). `pin` is a limbless capsule at the
 * person's height with a mark on the side it faces, for models that copy a body's stiffness and act better from words.
 * Chosen per model by its playbook; every model draws figures until a test says otherwise.
 */
export type StandIn = "figure" | "pin";
export const STAND_INS: readonly StandIn[] = ["figure", "pin"];

/** The pin: a body capsule, then a small block on its front at chest height. */
function pinParts(subject: SceneSubject): DrawPart[] {
  const h = subject.size[1];
  const w = r5(h * 0.25);
  return [{ shape: "capsule", size: [w, r5(h), w] }, { shape: "box", size: [r5(w * 0.4), r5(w * 0.3), r5(w * 0.4)] }];
}

function pinPose(out: number[], subject: SceneSubject, centre: Vec3, q: Quat): void {
  const h = subject.size[1];
  const w = h * 0.25;
  pushPart(out, centre, q);
  pushPart(out, add3(centre, qRot(q, [0, h * 0.2, w * 0.55])), q);
}

/** The parts to build for a scene, in draw order: each subject, then each copy in its group. */
export function sceneDrawConfig(spec: SceneSpec, width: number, height: number, library: LayoutLibrary = libraryFor(spec.library), standIn: StandIn = "figure"): DrawConfig {
  const drawables: Drawable[] = [];
  const meshes: Record<string, PackedMesh> = {};
  const all = layoutPackData()?.meshes;
  for (const subject of spec.subjects) {
    const asset = assetOf(subject, library);
    const figure = partsFor(subject, asset, library);
    const parts = !asset?.rig || standIn === "figure" ? figure : pinParts(subject);
    for (const p of parts) if (p.mesh && all?.[p.mesh]) meshes[p.mesh] = all[p.mesh]!;
    // Stairs and landings are built on the floor; a round shadow under them only reads as a dark stain.
    const blob = asset && STANDABLE.has(asset.id) ? 0.01 : r5(Math.max(subject.size[0], subject.size[2]) * 0.7);
    const see = !libraryIsBuiltin(library) && carries(spec, subject, asset, library) ? 0.35 : undefined;
    for (let i = 0; i < (subject.group?.count ?? 1); i += 1) drawables.push({ color: subject.color, blob, parts, ...(see ? { see } : {}) });
  }
  // Only the meshes this scene uses cross into the page, in a fixed order.
  const used = Object.keys(meshes).sort();
  return used.length ? { width, height, drawables, meshes: Object.fromEntries(used.map((k) => [k, meshes[k]!])) } : { width, height, drawables };
}

/** A vehicle with a figure sitting inside its box at some point: a driver, a passenger. */
function carries(spec: SceneSpec, vehicle: SceneSubject, asset: LayoutAsset | undefined, library: LayoutLibrary): boolean {
  if (asset?.kind !== "vehicle") return false;
  const n = 12;
  return spec.subjects.some((s) => s !== vehicle && !!assetOf(s, library)?.rig && Array.from({ length: n + 1 }, (_, i) => (spec.durationSec * i) / n).some((t) => {
    const v = sampleSubject(vehicle, t);
    const p = sampleSubject(s, t).pos;
    const yaw = (v.yaw * Math.PI) / 180;
    const dx = p[0] - v.pos[0], dz = p[2] - v.pos[2];
    const lx = dx * Math.cos(yaw) - dz * Math.sin(yaw), lz = dx * Math.sin(yaw) + dz * Math.cos(yaw);
    return Math.abs(lx) < vehicle.size[0] / 2 && Math.abs(lz) < vehicle.size[2] / 2 && p[1] - s.size[1] / 2 < v.pos[1] + vehicle.size[1] / 2;
  }));
}

export interface FramePose {
  fov: number;
  pos: Vec3;
  target: Vec3;
  shakePos: Vec3;
  shakeRot: Vec3;
  /** Per drawable: parts as flat [x, y, z, qx, qy, qz, qw] runs, and the blob shadow's ground point. */
  drawables: Array<{ parts: number[]; blob: [number, number] }>;
}

function pushPart(out: number[], p: Vec3, q: Quat): void {
  out.push(r5(p[0]), r5(p[1]), r5(p[2]), r5(q[0]), r5(q[1]), r5(q[2]), r5(q[3]));
}

function propParts(asset: LayoutAsset | undefined, subject: SceneSubject, centre: Vec3, q: Quat): number[] {
  const out: number[] = [];
  if (!asset?.parts || meshFor(asset)) { pushPart(out, centre, q); return out; }
  for (const p of asset.parts) {
    const off: Vec3 = [p.offset[0] * subject.size[0], p.offset[1] * subject.size[1], p.offset[2] * subject.size[2]];
    pushPart(out, add3(centre, qRot(q, off)), p.rot ? qMul(q, qEulerDeg(p.rot[0], p.rot[1], p.rot[2])) : q);
  }
  return out;
}

function activeHold(subject: SceneSubject, t: number): SceneHold | undefined {
  const holds = (subject as ResolvedSubject).holds ?? (subject.hold ? [subject.hold] : []);
  return holds.find((h) => (h.from === undefined || t >= h.from) && (h.to === undefined || t <= h.to));
}

const flightStarts = new WeakMap<Flight, Vec3>();

/** Where a hand's palm is: what a held prop's grip sits on. */
function palmOf(hand: { pos: Vec3; q: Quat }, scale: number): Vec3 {
  return add3(hand.pos, qRot(hand.q, [0, -0.07 * scale, 0]));
}

/** Every transform the picture at `t` needs. The renderer and the in-app view both call this, so they cannot drift. */
export function sampleFramePose(input: SceneSpec, t: number, aspect: number, baseLibrary: LayoutLibrary = libraryFor(input.library), standIn: StandIn = "figure"): FramePose {
  const spec: ResolvedScene = resolveMoments(input, baseLibrary);
  const library = sceneLibrary(spec, baseLibrary);
  const cam = sampleCamera(spec, t);
  const shake = spec.camera.shake ? shakeOffset(spec.camera.shake, t) : { pos: [0, 0, 0] as Vec3, rot: [0, 0, 0] as Vec3 };
  // A big hit nudges the camera for a moment, as if the operator felt it.
  for (const j of spec.cameraJolts ?? []) {
    const tau = t - j.t;
    if (tau < 0 || tau > 0.6) continue;
    const a = j.force * Math.exp(-tau / 0.12);
    shake.pos = [shake.pos[0] + 0.03 * a * Math.sin(90 * tau), shake.pos[1] + 0.04 * a * Math.cos(70 * tau), shake.pos[2]];
    shake.rot = [shake.rot[0] + 1.2 * a * Math.sin(80 * tau), shake.rot[1] + 0.8 * a * Math.cos(60 * tau), shake.rot[2] + 0.6 * a * Math.sin(50 * tau)];
  }
  const hands = new Map<string, { skeleton: Skeleton; scale: number }>();
  const perSubject = new Map<string, Array<{ parts: number[]; blob: [number, number] }>>();
  // Figures first, so a held prop can follow the hand that holds it.
  const carried = (s: ResolvedSubject) => Number(!!(s.hold || s.holds?.length || s.flights?.length));
  const order = [...spec.subjects].sort((a, b) => carried(a) - carried(b));
  for (const subject of order) {
    const asset = assetOf(subject, library);
    const root = sampleRoot(spec, subject, t);
    const rootQ = qYawDeg(root.yaw);
    const list: Array<{ parts: number[]; blob: [number, number] }> = [];
    const flight = (subject as ResolvedSubject).flights?.find((f) => t >= f.t0 && t <= f.t1);
    if (flight) {
      let from = flightStarts.get(flight);
      if (!from) {
        if ("point" in flight.from) from = flight.from.point;
        else {
          const holder = spec.subjects.find((x) => x.id === (flight.from as { subject: string }).subject);
          const rigId = holder?.asset ? findAsset(holder.asset, library)?.rig : undefined;
          if (holder && rigId) {
            const pose = poseFigure(spec, holder, RIGS[rigId], flight.t0, sampleRoot(spec, holder, flight.t0), 0, library);
            from = palmOf(pose.skeleton[flight.from.hand]!, pose.scale);
          } else from = flight.to;
        }
        flightStarts.set(flight, from);
      }
      const u = clamp((t - flight.t0) / Math.max(1e-3, flight.t1 - flight.t0), 0, 1);
      const height = flight.arc + 0.12 * Math.hypot(flight.to[0] - from[0], flight.to[2] - from[2]);
      const centre: Vec3 = [lerp(from[0], flight.to[0], u), lerp(from[1], flight.to[1], u) + 4 * height * u * (1 - u), lerp(from[2], flight.to[2], u)];
      const q = qMul(rootQ, qEulerDeg(360 * flight.spin * u, 0, 0));
      list.push({ parts: propParts(asset, subject, centre, q), blob: [r5(centre[0]), r5(centre[2])] });
      perSubject.set(subject.id, list);
      continue;
    }
    const held = activeHold(subject, t);
    if (held) {
      const holder = hands.get(held.subject);
      const hand = holder?.skeleton[held.hand];
      if (hand) {
        const grip = asset?.grip ?? [0, 0, 0];
        const palm = palmOf(hand, holder!.scale);
        const centre = sub3(palm, qRot(hand.q, [grip[0] * subject.size[0], grip[1] * subject.size[1], grip[2] * subject.size[2]]));
        list.push({ parts: propParts(asset, subject, centre, hand.q), blob: [r5(centre[0]), r5(centre[2])] });
        perSubject.set(subject.id, list);
        continue;
      }
    }
    for (const copy of groupLayout(subject)) {
      const centre = add3(root.pos, qRot(rootQ, copy.offset));
      let blobAt: [number, number] | null = null;
      let parts: number[];
      if (asset?.rig && standIn === "pin") {
        parts = [];
        pinPose(parts, subject, centre, rootQ);
      } else if (asset?.rig) {
        const rig = RIGS[asset.rig];
        const pose = poseFigure(spec, subject, rig, t, { pos: centre, yaw: root.yaw }, copy.phase, library);
        if (list.length === 0) hands.set(subject.id, { skeleton: pose.skeleton, scale: pose.scale });
        // The shadow sits under the body, which a fall or a roll carries away from where its keys are.
        if (!libraryIsBuiltin(library)) { const hips = pose.skeleton.hips?.pos; if (hips) blobAt = [hips[0], hips[2]]; }
        parts = [];
        const segs = segmentsFor(rig.id, library);
        if (segs) {
          for (const g of segs) { const bone = pose.skeleton[g.bone]!; pushPart(parts, bone.pos, bone.q); }
          for (const j of rig.joints ?? []) { const bone = pose.skeleton[j.bone]!; pushPart(parts, bone.pos, bone.q); }
        }
        else for (const p of rig.parts) {
          const bone = pose.skeleton[p.bone]!;
          pushPart(parts, add3(bone.pos, qRot(bone.q, scale3(p.offset, pose.scale))), p.rot ? qMul(bone.q, qEulerDeg(p.rot[0], p.rot[1], p.rot[2])) : bone.q);
        }
      } else {
        parts = propParts(asset, subject, centre, rootQ);
      }
      list.push({ parts, blob: [r5(blobAt?.[0] ?? centre[0]), r5(blobAt?.[1] ?? centre[2])] });
    }
    perSubject.set(subject.id, list);
  }
  return {
    fov: verticalFov(cam.lens, aspect),
    pos: cam.pos,
    target: cam.target,
    shakePos: shake.pos,
    shakeRot: shake.rot,
    drawables: spec.subjects.flatMap((s) => perSubject.get(s.id) ?? []),
  };
}
