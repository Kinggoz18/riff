import type { Vec3 } from "./spec.js";

/**
 * The two built-in skeletons. The model and the person only ever see these bone names, never a pack's, so a pack rig can be
 * baked onto them at intake (section 11.13). Offsets are in metres for the reference size and scale uniformly with the subject.
 *
 * A bone key is [bend, twist, side] in degrees:
 * - bend: forward is positive (an arm raises forward, an elbow or knee bends, the spine leans forward, the head nods down);
 * - twist: turns toward the subject's own left;
 * - side: moves a limb outward, or leans the trunk to the subject's left.
 * `bendSign`/`sideSign` turn those plain meanings into rotations about the bone's x and z axes.
 */
export type RigId = "person" | "four-legged";
/** `ball` is a low-poly sphere for small parts drawn many times, such as joints in a crowd. */
export type PartShape = "capsule" | "sphere" | "box" | "cylinder" | "cone" | "prism" | "ball";
export type Range = readonly [number, number];

export interface RigBone {
  name: string;
  parent: string | null;
  offset: Vec3;
  bendSign: 1 | -1;
  sideSign: 1 | -1;
  limits: readonly [Range, Range, Range];
}
export interface RigPart { bone: string; shape: PartShape; size: Vec3; offset: Vec3; rot?: Vec3 }
export type Limb = "handL" | "handR" | "footL" | "footR";
export interface Rig {
  id: RigId;
  /** Height (person) or [height, length] (four-legged) the offsets are written for. */
  refSize: Vec3;
  bones: readonly RigBone[];
  parts: readonly RigPart[];
  limbs: Partial<Record<Limb, readonly [string, string, string]>>;
  /** Which way a bent elbow or knee points, in the subject's frame, when the limb is straight. */
  poles: Partial<Record<Limb, Vec3>>;
  /** Base walking and running speed at the reference size, metres per second. */
  stride: { walk: number; run: number };
  /** Balls drawn at the joints when the rig uses pack mesh segments, so the cuts between rigid pieces never show. */
  joints?: ReadonlyArray<{ bone: string; size: number }>;
}

const TRUNK = [[-30, 60], [-40, 40], [-30, 30]] as const;
const b = (name: string, parent: string | null, offset: Vec3, limits: readonly [Range, Range, Range], bendSign: 1 | -1 = 1, sideSign: 1 | -1 = 1): RigBone => ({ name, parent, offset, limits, bendSign, sideSign });

function side<T>(make: (s: "L" | "R", x: 1 | -1) => T[]): T[] {
  return [...make("L", 1), ...make("R", -1)];
}

export const PERSON_RIG: Rig = {
  id: "person",
  refSize: [0.5, 1.75, 0.3],
  bones: [
    b("hips", null, [0, 0.95, 0], [[-95, 95], [-90, 90], [-45, 45]], 1, -1),
    b("spine", "hips", [0, 0.1, 0], TRUNK, 1, -1),
    b("chest", "spine", [0, 0.2, 0], TRUNK, 1, -1),
    b("neck", "chest", [0, 0.2, 0], [[-40, 50], [-60, 60], [-30, 30]], 1, -1),
    b("head", "neck", [0, 0.09, 0], [[-40, 50], [-70, 70], [-30, 30]], 1, -1),
    ...side((s, x) => [
      b(`upperArm${s}`, "chest", [0.19 * x, 0.17, 0], [[-60, 180], [-90, 90], [-30, 180]], -1, x),
      b(`lowerArm${s}`, `upperArm${s}`, [0, -0.29, 0], [[0, 150], [-90, 90], [0, 0]], -1, x),
      b(`hand${s}`, `lowerArm${s}`, [0, -0.25, 0], [[-70, 70], [-30, 30], [-60, 60]], -1, x),
      b(`upperLeg${s}`, "hips", [0.1 * x, -0.04, 0], [[-40, 130], [-45, 45], [-20, 70]], -1, x),
      b(`lowerLeg${s}`, `upperLeg${s}`, [0, -0.43, 0], [[0, 150], [0, 0], [0, 0]], 1, x),
      b(`foot${s}`, `lowerLeg${s}`, [0, -0.43, 0], [[-45, 45], [-20, 20], [-20, 20]], 1, x),
    ]),
  ],
  parts: [
    { bone: "hips", shape: "sphere", size: [0.34, 0.2, 0.22], offset: [0, 0.02, 0] },
    { bone: "spine", shape: "sphere", size: [0.3, 0.26, 0.19], offset: [0, 0.1, 0] },
    { bone: "chest", shape: "sphere", size: [0.42, 0.36, 0.24], offset: [0, 0.12, 0] },
    { bone: "neck", shape: "cylinder", size: [0.08, 0.12, 0.08], offset: [0, 0.04, 0] },
    { bone: "head", shape: "sphere", size: [0.19, 0.24, 0.21], offset: [0, 0.11, 0.01] },
    // A small nose shows which way the figure faces; without it a round head reads the same from every side.
    { bone: "head", shape: "sphere", size: [0.04, 0.05, 0.05], offset: [0, 0.1, 0.11] },
    ...side((s) => [
      { bone: `upperArm${s}`, shape: "capsule" as const, size: [0.09, 0.3, 0.09] as Vec3, offset: [0, -0.145, 0] as Vec3 },
      { bone: `lowerArm${s}`, shape: "capsule" as const, size: [0.075, 0.26, 0.075] as Vec3, offset: [0, -0.125, 0] as Vec3 },
      { bone: `hand${s}`, shape: "sphere" as const, size: [0.08, 0.13, 0.05] as Vec3, offset: [0, -0.06, 0] as Vec3 },
      { bone: `upperLeg${s}`, shape: "capsule" as const, size: [0.14, 0.44, 0.14] as Vec3, offset: [0, -0.215, 0] as Vec3 },
      { bone: `lowerLeg${s}`, shape: "capsule" as const, size: [0.11, 0.44, 0.11] as Vec3, offset: [0, -0.215, 0] as Vec3 },
      { bone: `foot${s}`, shape: "box" as const, size: [0.1, 0.06, 0.24] as Vec3, offset: [0, -0.02, 0.06] as Vec3 },
    ]),
  ],
  limbs: { handL: ["upperArmL", "lowerArmL", "handL"], handR: ["upperArmR", "lowerArmR", "handR"], footL: ["upperLegL", "lowerLegL", "footL"], footR: ["upperLegR", "lowerLegR", "footR"] },
  poles: { handL: [0.2, -0.2, -1], handR: [-0.2, -0.2, -1], footL: [0, 0, 1], footR: [0, 0, 1] },
  stride: { walk: 1.4, run: 3.6 },
  joints: [
    { bone: "neck", size: 0.09 },
    ...side((s) => [
      { bone: `upperArm${s}`, size: 0.1 }, { bone: `lowerArm${s}`, size: 0.08 },
      { bone: `upperLeg${s}`, size: 0.14 }, { bone: `lowerLeg${s}`, size: 0.1 }, { bone: `foot${s}`, size: 0.08 },
    ]),
  ],
};

const LEG = [[-80, 80], [-20, 20], [-20, 40]] as const;
const SHIN = [[-120, 120], [0, 0], [0, 0]] as const;

export const FOUR_LEGGED_RIG: Rig = {
  id: "four-legged",
  refSize: [0.35, 0.6, 0.9],
  bones: [
    b("hips", null, [0, 0.42, -0.25], [[-90, 90], [-30, 30], [-90, 90]], 1, -1),
    b("chest", "hips", [0, 0.02, 0.5], [[-30, 30], [-30, 30], [-20, 20]], 1, -1),
    b("neck", "chest", [0, 0.06, 0.08], [[-50, 60], [-60, 60], [-30, 30]], 1, -1),
    b("head", "neck", [0, 0.14, 0.05], [[-40, 40], [-60, 60], [-30, 30]], 1, -1),
    b("tail", "hips", [0, 0.04, -0.06], [[-60, 90], [-60, 60], [-60, 60]], 1, -1),
    ...side((s, x) => [
      b(`frontUpperLeg${s}`, "chest", [0.09 * x, -0.04, 0], LEG, -1, x),
      b(`frontLowerLeg${s}`, `frontUpperLeg${s}`, [0, -0.19, 0], SHIN, -1, x),
      b(`backUpperLeg${s}`, "hips", [0.09 * x, -0.04, 0], LEG, -1, x),
      b(`backLowerLeg${s}`, `backUpperLeg${s}`, [0, -0.19, 0], SHIN, -1, x),
    ]),
  ],
  parts: [
    { bone: "hips", shape: "capsule", size: [0.26, 0.66, 0.26], offset: [0, 0.03, 0.25], rot: [90, 0, 0] },
    { bone: "chest", shape: "sphere", size: [0.27, 0.28, 0.3], offset: [0, 0.01, 0] },
    { bone: "neck", shape: "capsule", size: [0.12, 0.2, 0.12], offset: [0, 0.06, 0.02] },
    { bone: "head", shape: "sphere", size: [0.17, 0.16, 0.22], offset: [0, 0.03, 0.04] },
    { bone: "head", shape: "box", size: [0.08, 0.07, 0.12], offset: [0, 0, 0.16] },
    { bone: "head", shape: "cone", size: [0.05, 0.08, 0.03], offset: [0.055, 0.12, 0.01] },
    { bone: "head", shape: "cone", size: [0.05, 0.08, 0.03], offset: [-0.055, 0.12, 0.01] },
    { bone: "tail", shape: "capsule", size: [0.05, 0.26, 0.05], offset: [0, 0.08, -0.08], rot: [-45, 0, 0] },
    ...side((s) => [
      { bone: `frontUpperLeg${s}`, shape: "capsule" as const, size: [0.08, 0.21, 0.08] as Vec3, offset: [0, -0.095, 0] as Vec3 },
      { bone: `frontLowerLeg${s}`, shape: "capsule" as const, size: [0.06, 0.21, 0.06] as Vec3, offset: [0, -0.095, 0] as Vec3 },
      { bone: `frontLowerLeg${s}`, shape: "sphere" as const, size: [0.07, 0.04, 0.09] as Vec3, offset: [0, -0.19, 0.02] as Vec3 },
      { bone: `backUpperLeg${s}`, shape: "capsule" as const, size: [0.09, 0.21, 0.09] as Vec3, offset: [0, -0.095, 0] as Vec3 },
      { bone: `backLowerLeg${s}`, shape: "capsule" as const, size: [0.06, 0.21, 0.06] as Vec3, offset: [0, -0.095, 0] as Vec3 },
      { bone: `backLowerLeg${s}`, shape: "sphere" as const, size: [0.07, 0.04, 0.09] as Vec3, offset: [0, -0.19, 0.02] as Vec3 },
    ]),
  ],
  limbs: {},
  poles: {},
  stride: { walk: 1.1, run: 4 },
};

export const RIGS: Record<RigId, Rig> = { person: PERSON_RIG, "four-legged": FOUR_LEGGED_RIG };

/** Uniform scale from the subject's box: height for a person; height and length for a four-legged figure. */
export function rigScale(rig: Rig, size: Vec3): number {
  if (rig.id === "person") return size[1] / rig.refSize[1];
  return (size[1] / rig.refSize[1] + size[2] / rig.refSize[2]) / 2;
}

/** Limbs a reach track may move on this rig, plus `head-look`. */
export function reachLimbs(rig: Rig): string[] {
  return [...Object.keys(rig.limbs), "head-look"];
}
