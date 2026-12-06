import type { ClipDef, ClipHit } from "./clips.js";
import { add3, qEulerDeg, qMul, qRot, type Quat } from "./quat.js";
import { PERSON_RIG, type Rig } from "./rig.js";
import type { Vec3 } from "./spec.js";

/**
 * Where each hand and foot is over a clip, at the reference size with the figure at the origin facing +z. Used to find when an
 * attack lands, so a moment can start it at the right time and stand the attacker at the right distance.
 */
const TIPS: Record<ClipHit["limb"], { bone: string; tip: Vec3 }> = {
  handL: { bone: "handL", tip: [0, -0.09, 0] }, handR: { bone: "handR", tip: [0, -0.09, 0] },
  footL: { bone: "footL", tip: [0, -0.06, 0.16] }, footR: { bone: "footR", tip: [0, -0.06, 0.16] },
};

/** Hand and foot tips for one pose: clip channels as given, no limits (a clip's own pose is trusted). */
export function limbTips(rig: Rig, bones: Record<string, Vec3>, move: Vec3 = [0, 0, 0]): Record<ClipHit["limb"], Vec3> {
  const world: Record<string, { pos: Vec3; q: Quat }> = {};
  for (const bone of rig.bones) {
    const c = bones[bone.name];
    const q = c ? qEulerDeg(bone.bendSign * c[0], c[1], bone.sideSign * c[2]) : ([0, 0, 0, 1] as Quat);
    if (!bone.parent) world[bone.name] = { pos: add3(bone.offset, move), q };
    else { const p = world[bone.parent]!; world[bone.name] = { pos: add3(p.pos, qRot(p.q, bone.offset)), q: qMul(p.q, q) }; }
  }
  const out = {} as Record<ClipHit["limb"], Vec3>;
  for (const [limb, { bone, tip }] of Object.entries(TIPS) as Array<[ClipHit["limb"], { bone: string; tip: Vec3 }]>) {
    const b = world[bone];
    out[limb] = b ? add3(b.pos, qRot(b.q, tip)) : [0, 0, 0];
  }
  return out;
}

const cache = new WeakMap<ClipDef, ClipHit | null>();
const r3 = (n: number) => Math.round(n * 1000) / 1000;
/** A limb counts as striking when its tip travels at least this far forward during the clip. */
const MIN_GAIN = 0.15;

/**
 * The moment an attack lands: the limb whose tip moves furthest forward, at the time it is furthest forward. Null for clips that
 * do not reach out (a wave, a sit), or when the clip's keys are not loaded yet. Deterministic; cached per clip.
 */
export function measureClip(def: ClipDef, rig: Rig = PERSON_RIG): ClipHit | null {
  if (def.hit) return def.hit;
  if (def.rig !== "person") return null;
  const hit = cache.get(def);
  if (hit !== undefined) return hit;
  const steps = 48;
  let best: { limb: ClipHit["limb"]; t: number; tip: Vec3; gain: number } | null = null;
  const start: Partial<Record<ClipHit["limb"], number>> = {};
  let empty = true;
  for (let i = 0; i <= steps; i += 1) {
    const t = (def.period * i) / steps;
    const pose = def.pose(t);
    if (Object.keys(pose.bones).length) empty = false;
    const tips = limbTips(rig, pose.bones, pose.move ?? [0, 0, 0]);
    for (const limb of Object.keys(TIPS) as Array<ClipHit["limb"]>) {
      const tip = tips[limb];
      if (i === 0) start[limb] = tip[2];
      const gain = tip[2] - start[limb]!;
      if (gain >= MIN_GAIN && (!best || tip[2] > best.tip[2] + 1e-6)) best = { limb, t, tip, gain };
    }
  }
  const out = best ? { impact: r3(best.t), limb: best.limb, reach: r3(best.tip[2]), height: r3(best.tip[1]) } : null;
  if (!empty) cache.set(def, out);
  return out;
}
