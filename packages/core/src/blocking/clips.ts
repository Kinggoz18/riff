import type { LayoutLibrary } from "./library.js";
import type { RigId } from "./rig.js";
import type { Vec3 } from "./spec.js";

/**
 * Built-in clips, written by us as plain functions of time. Each returns [bend, twist, side] in degrees per bone (the meanings in
 * rig.ts) and an optional hips `move` in metres at the reference size. Same time in, same pose out.
 * Loop clips repeat every `period` seconds. One-shot clips play over `period` and then hold their last pose.
 */
export interface ClipPose { bones: Record<string, Vec3>; move?: Vec3 }
export interface ClipDef {
  name: string;
  rig: RigId;
  period: number;
  loop: boolean;
  /** Walking and running clips: the travel speed the stride was written for, at the reference size. */
  locomotion?: "walk" | "run";
  /** Travel speed the stride matches, metres per second at the reference size. The rig's stride when left out. */
  speed?: number;
  /** Short plain verb for the prompt words ("walks", "waves"). */
  verb: string;
  /** What the clip is for, so moments can pick a strike, a reaction or a block. */
  kind?: ClipKind;
  /** Measured contact for attacks (measure.ts); pack clips carry it from intake. */
  hit?: ClipHit;
  pose: (t: number) => ClipPose;
}

export const CLIP_KINDS = ["attack", "ranged", "reaction", "defend", "gesture", "work", "pose", "locomotion"] as const;
export type ClipKind = (typeof CLIP_KINDS)[number];
/** When an attack lands (seconds into the clip), with which limb, how far ahead of the figure's centre and how high (reference size). */
export interface ClipHit { impact: number; limb: "handL" | "handR" | "footL" | "footR"; reach: number; height: number }

const TAU = Math.PI * 2;
const clamp01 = (u: number) => Math.min(1, Math.max(0, u));
/** 0 before a, 1 after b, smooth between. */
const ramp = (t: number, a: number, c: number) => { const u = clamp01((t - a) / (c - a)); return u * u * (3 - 2 * u); };
/** Up from 0 to 1 between a and b, held, then back to 0 between c and d. */
const env = (t: number, a: number, b: number, c: number, d: number) => ramp(t, a, b) * (1 - ramp(t, c, d));
const v = (bend = 0, twist = 0, side = 0): Vec3 => [bend, twist, side];
const pos = (x: number) => Math.max(0, x);

function both(bones: Record<string, Vec3>, base: string, l: Vec3, r: Vec3 = l): void {
  bones[`${base}L`] = l;
  bones[`${base}R`] = r;
}

const person = (name: string, period: number, loop: boolean, verb: string, pose: (t: number) => ClipPose, locomotion?: "walk" | "run"): ClipDef => ({ name, rig: "person", period, loop, verb, pose, ...(locomotion ? { locomotion } : {}) });
const animal = (name: string, period: number, loop: boolean, verb: string, pose: (t: number) => ClipPose, locomotion?: "walk" | "run"): ClipDef => ({ name, rig: "four-legged", period, loop, verb, pose, ...(locomotion ? { locomotion } : {}) });

const PERSON_CLIPS: ClipDef[] = [
  person("idle", 4, true, "stands", (t) => {
    const p = (t / 4) * TAU;
    const bones: Record<string, Vec3> = { chest: v(2 + 1.5 * Math.sin(p)), head: v(2 * Math.sin(p + 1)) };
    both(bones, "upperArm", v(0, 0, 6)); both(bones, "lowerArm", v(8));
    return { bones };
  }),
  person("walk", 1.05, true, "walks", (t) => {
    const p = (t / 1.05) * TAU;
    const s = Math.sin(p);
    const bones: Record<string, Vec3> = {
      upperLegL: v(25 * s), upperLegR: v(-25 * s),
      lowerLegL: v(6 + 40 * pos(Math.cos(p))), lowerLegR: v(6 + 40 * pos(-Math.cos(p))),
      upperArmL: v(-22 * s, 0, 5), upperArmR: v(22 * s, 0, 5),
      chest: v(3, 6 * s), hips: v(0, -6 * s),
    };
    both(bones, "lowerArm", v(15));
    return { bones, move: [0, -0.03 * s * s, 0] };
  }, "walk"),
  person("run", 0.7, true, "runs", (t) => {
    const p = (t / 0.7) * TAU;
    const s = Math.sin(p);
    const bones: Record<string, Vec3> = {
      upperLegL: v(45 * s + 10), upperLegR: v(-45 * s + 10),
      lowerLegL: v(20 + 80 * pos(Math.cos(p))), lowerLegR: v(20 + 80 * pos(-Math.cos(p))),
      upperArmL: v(-40 * s, 0, 8), upperArmR: v(40 * s, 0, 8),
      spine: v(10), chest: v(4, 10 * s), hips: v(0, -8 * s),
    };
    both(bones, "lowerArm", v(85));
    return { bones, move: [0, 0.02 - 0.06 * s * s, 0] };
  }, "run"),
  person("jump", 1, false, "jumps", (t) => {
    const crouch = env(t, 0, 0.25, 0.3, 0.38) + env(t, 0.7, 0.78, 0.85, 1);
    const air = env(t, 0.3, 0.4, 0.6, 0.72);
    const lift = t > 0.3 && t < 0.72 ? Math.sin((Math.PI * (t - 0.3)) / 0.42) : 0;
    const bones: Record<string, Vec3> = { spine: v(20 * crouch) };
    both(bones, "upperLeg", v(70 * crouch + 10 * air)); both(bones, "lowerLeg", v(110 * crouch + 20 * air));
    both(bones, "upperArm", v(-40 * crouch + 150 * air, 0, 10)); both(bones, "lowerArm", v(20));
    return { bones, move: [0, -0.3 * crouch + 0.45 * lift, 0] };
  }),
  person("sit", 0.8, false, "sits down", (t) => {
    const w = ramp(t, 0, 0.8);
    const bones: Record<string, Vec3> = { spine: v(5 * w) };
    both(bones, "upperLeg", v(90 * w)); both(bones, "lowerLeg", v(90 * w));
    both(bones, "upperArm", v(15 * w)); both(bones, "lowerArm", v(35 * w));
    return { bones, move: [0, -0.47 * w, -0.05 * w] };
  }),
  person("crouch", 0.5, false, "crouches", (t) => {
    const w = ramp(t, 0, 0.5);
    const bones: Record<string, Vec3> = { spine: v(25 * w), chest: v(10 * w) };
    both(bones, "upperLeg", v(100 * w, 0, 10 * w)); both(bones, "lowerLeg", v(125 * w));
    both(bones, "upperArm", v(30 * w)); both(bones, "lowerArm", v(40 * w));
    return { bones, move: [0, -0.55 * w, 0] };
  }),
  person("lie", 1, false, "lies down", (t) => {
    const w = ramp(t, 0, 1);
    const bones: Record<string, Vec3> = { hips: v(-90 * w) };
    both(bones, "upperArm", v(0, 0, 12 * w));
    return { bones, move: [0, -0.83 * w, 0] };
  }),
  person("fall", 0.9, false, "falls", (t) => {
    const u = clamp01(t / 0.9);
    const w = u * u;
    const flail = Math.sin(u * Math.PI);
    const bones: Record<string, Vec3> = { hips: v(-90 * w), head: v(20 * flail) };
    both(bones, "upperArm", v(40 * flail, 0, 20 + 50 * flail)); both(bones, "lowerArm", v(30 * flail));
    both(bones, "upperLeg", v(30 * flail));
    return { bones, move: [0, -0.83 * w, 0] };
  }),
  person("wave", 1.2, true, "waves", (t) => {
    const p = (t / 1.2) * TAU;
    return { bones: { upperArmR: v(10, 0, 140 + 15 * Math.sin(p)), lowerArmR: v(40), upperArmL: v(0, 0, 6), head: v(-4) } };
  }),
  person("point", 0.5, false, "points", (t) => {
    const w = ramp(t, 0, 0.5);
    return { bones: { upperArmR: v(85 * w, 0, 5 * w), lowerArmR: v(5 * w), chest: v(0, -8 * w) } };
  }),
  person("talk", 2.4, true, "talks", (t) => {
    const p = (t / 2.4) * TAU;
    return { bones: {
      upperArmL: v(20 + 8 * Math.sin(p + 1), 0, 10), upperArmR: v(20 + 8 * Math.sin(p + 2.5), 0, 10),
      lowerArmL: v(70 + 15 * Math.sin(p)), lowerArmR: v(70 + 15 * Math.sin(p + 1.7)),
      head: v(4 * Math.sin(2 * p), 6 * Math.sin(p)),
    } };
  }),
  person("punch", 0.6, false, "punches", (t) => {
    const strike = env(t, 0.12, 0.25, 0.32, 0.5);
    const bones: Record<string, Vec3> = { chest: v(5, 20 * strike), upperArmL: v(40, 0, 10), lowerArmL: v(120), upperArmR: v(40 + 45 * strike, 0, 10), lowerArmR: v(120 - 115 * strike) };
    both(bones, "upperLeg", v(10)); both(bones, "lowerLeg", v(15));
    return { bones, move: [0, -0.03, 0] };
  }),
  person("kick", 0.8, false, "kicks", (t) => {
    const lift = env(t, 0.05, 0.35, 0.4, 0.8);
    const snap = env(t, 0.05, 0.2, 0.25, 0.35);
    return { bones: { upperLegR: v(90 * lift), lowerLegR: v(90 * snap + 10 * lift), spine: v(-15 * lift), upperArmL: v(0, 0, 30 * lift), upperArmR: v(0, 0, 30 * lift) } };
  }),
  person("swing", 0.9, false, "swings", (t) => {
    const wind = env(t, 0, 0.3, 0.35, 0.5);
    const hit = env(t, 0.35, 0.5, 0.6, 0.9);
    const bones: Record<string, Vec3> = { spine: v(25 * hit - 5 * wind) };
    both(bones, "upperArm", v(160 * wind + 40 * hit, 0, 5)); both(bones, "lowerArm", v(60 * wind + 10 * hit));
    return { bones };
  }),
  person("throw", 0.8, false, "throws", (t) => {
    const back = env(t, 0, 0.25, 0.3, 0.45);
    const fwd = env(t, 0.3, 0.45, 0.55, 0.8);
    return { bones: { chest: v(10 * fwd, -25 * back + 25 * fwd), upperArmR: v(-40 * back + 120 * fwd, 0, 70 * back + 20 * fwd), lowerArmR: v(90 * back + 10 * fwd), upperArmL: v(30 * back, 0, 20) } };
  }),
  person("cheer", 0.8, true, "cheers", (t) => {
    const p = (t / 0.8) * TAU;
    const bones: Record<string, Vec3> = {};
    both(bones, "upperArm", v(10, 0, 160 + 10 * Math.sin(p))); both(bones, "lowerArm", v(20));
    return { bones, move: [0, 0.04 * Math.abs(Math.sin(p)), 0] };
  }),
  person("clap", 0.5, true, "claps", (t) => {
    const p = (t / 0.5) * TAU;
    const bones: Record<string, Vec3> = {};
    both(bones, "upperArm", v(55, 0, -15 + 10 * Math.sin(p))); both(bones, "lowerArm", v(70), v(70));
    return { bones };
  }),
  person("bow", 1.6, false, "bows", (t) => {
    const w = env(t, 0, 0.5, 1.1, 1.6);
    return { bones: { hips: v(20 * w), spine: v(20 * w), chest: v(10 * w), head: v(10 * w) } };
  }),
  person("dance", 1, true, "dances", (t) => {
    const p = t * TAU;
    const s = Math.sin(p);
    const bones: Record<string, Vec3> = { hips: v(0, 0, 10 * s), chest: v(0, 15 * s, -8 * s) };
    both(bones, "upperArm", v(60 + 30 * s, 0, 30), v(60 - 30 * s, 0, 30)); both(bones, "lowerArm", v(70));
    both(bones, "upperLeg", v(15 + 15 * s), v(15 - 15 * s)); both(bones, "lowerLeg", v(20 + 15 * s), v(20 - 15 * s));
    return { bones, move: [0, -0.05 * Math.abs(s), 0] };
  }),
  person("carry", 0.4, false, "carries something", (t) => {
    const w = ramp(t, 0, 0.4);
    const bones: Record<string, Vec3> = {};
    both(bones, "upperArm", v(50 * w, 0, 5)); both(bones, "lowerArm", v(60 * w));
    return { bones };
  }),
];

const ANIMAL_CLIPS: ClipDef[] = [
  animal("idle", 3, true, "stands", (t) => {
    const p = (t / 3) * TAU;
    return { bones: { tail: v(-20, 20 * Math.sin(3 * p)), head: v(5 * Math.sin(p)), neck: v(-10) } };
  }),
  animal("walk", 0.8, true, "walks", (t) => {
    const p = (t / 0.8) * TAU;
    const s = Math.sin(p);
    const c = Math.cos(p);
    return { bones: {
      frontUpperLegL: v(25 * s), backUpperLegR: v(25 * s), frontUpperLegR: v(-25 * s), backUpperLegL: v(-25 * s),
      frontLowerLegL: v(-30 * pos(c)), backLowerLegR: v(30 * pos(c)), frontLowerLegR: v(-30 * pos(-c)), backLowerLegL: v(30 * pos(-c)),
      head: v(4 * s), neck: v(-10), tail: v(-15, 10 * s),
    }, move: [0, -0.01 * s * s, 0] };
  }, "walk"),
  animal("run", 0.45, true, "runs", (t) => {
    const p = (t / 0.45) * TAU;
    const s = Math.sin(p);
    const c = Math.cos(p);
    return { bones: {
      frontUpperLegL: v(45 * s), frontUpperLegR: v(40 * Math.sin(p + 0.4)), backUpperLegL: v(-45 * s), backUpperLegR: v(-40 * Math.sin(p + 0.4)),
      frontLowerLegL: v(-50 * pos(c)), frontLowerLegR: v(-50 * pos(Math.cos(p + 0.4))), backLowerLegL: v(50 * pos(-c)), backLowerLegR: v(50 * pos(-Math.cos(p + 0.4))),
      chest: v(6 * s), neck: v(10), tail: v(-40),
    }, move: [0, 0.03 * Math.abs(s), 0] };
  }, "run"),
  animal("sit", 0.8, false, "sits", (t) => {
    const w = ramp(t, 0, 0.8);
    const bones: Record<string, Vec3> = { hips: v(-35 * w), neck: v(10 * w), tail: v(60 * w) };
    both(bones, "backUpperLeg", v(80 * w)); both(bones, "backLowerLeg", v(-120 * w)); both(bones, "frontUpperLeg", v(30 * w));
    return { bones, move: [0, -0.18 * w, 0] };
  }),
  animal("lie", 1, false, "lies down", (t) => {
    const w = ramp(t, 0, 1);
    const bones: Record<string, Vec3> = { neck: v(20 * w), tail: v(50 * w) };
    both(bones, "frontUpperLeg", v(80 * w)); both(bones, "frontLowerLeg", v(-10 * w));
    both(bones, "backUpperLeg", v(70 * w)); both(bones, "backLowerLeg", v(-110 * w));
    return { bones, move: [0, -0.3 * w, 0] };
  }),
];

const BUILTIN_KINDS: Record<string, ClipKind> = { punch: "attack", kick: "attack", swing: "attack", throw: "attack", fall: "reaction", wave: "gesture", point: "gesture", talk: "gesture", clap: "gesture", cheer: "gesture", bow: "gesture", sit: "pose", crouch: "pose", lie: "pose", carry: "work", walk: "locomotion", run: "locomotion" };
for (const c of PERSON_CLIPS) { const k = BUILTIN_KINDS[c.name]; if (k) c.kind = k; }

export const BUILTIN_CLIPS: Record<RigId, readonly ClipDef[]> = { person: PERSON_CLIPS, "four-legged": ANIMAL_CLIPS };

/** A library's own clip under a name wins over the built-in one, so a pack can play a better wave under "wave". */
export function clipFor(rig: RigId, name: string, library?: LayoutLibrary): ClipDef | undefined {
  return library?.clips?.find((c) => c.rig === rig && c.name === name) ?? BUILTIN_CLIPS[rig].find((c) => c.name === name);
}

export function clipNames(rig: RigId, library?: LayoutLibrary): string[] {
  const names = BUILTIN_CLIPS[rig].map((c) => c.name);
  for (const c of library?.clips ?? []) if (c.rig === rig && !names.includes(c.name)) names.push(c.name);
  return names;
}
