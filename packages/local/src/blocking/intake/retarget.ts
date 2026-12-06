import { layoutQuat as Q, PERSON_RIG, type Rig, type Vec3 } from "@riff/core";
import { decompose, invert, nodeWorlds, parents, readAccessor, sampleAnimation, type Animation, type Gltf, type Mat4, type Q4, type TriMesh } from "./glb.js";

/**
 * Puts a pack skeleton's motion onto the built-in person rig, at intake. The pack's bone names never leave this file.
 *
 * Each mapped bone keeps the world-space turn it makes away from the pack's bind pose. The built-in bone's rest direction is
 * first turned onto the pack bone's rest direction (`C`), so a T-pose pack arm and the built-in hanging arm end up pointing the
 * same way in every frame. The local result is stored as the rig's own [bend, twist, side] degrees, so pack clips layer and
 * clamp exactly like built-in ones. Hips movement is scaled from the pack's leg length to the rig's.
 */

/** Built-in bone → pack bone name, or null when the pack has no such bone (it then follows its parent). */
export interface RigMap { bones: Record<string, string | null>; tips?: Record<string, string> }

type Quat = [number, number, number, number];
const qPack = (q: Q4): Quat => [q[0], q[1], q[2], q[3]];

/** Rotation whose rows are the given orthonormal axes: it maps those axes onto x, y and z. */
function quatFromRows(r0: Vec3, r1: Vec3, r2: Vec3): Quat {
  const m: Mat4 = [r0[0], r1[0], r2[0], 0, r0[1], r1[1], r2[1], 0, r0[2], r1[2], r2[2], 0, 0, 0, 0, 1];
  return qPack(decompose(m).q);
}

export interface PackRig {
  rig: Rig;
  map: RigMap;
  node: Map<string, number>;
  parent: number[];
  bind: Map<number, { pos: Vec3; q: Quat }>;
  /** Pack frame → rig frame (x to the figure's left, y up, z ahead). */
  P: Quat;
  /** Pack units → rig metres. */
  k: number;
  /** Per built-in bone, the turn from its rest direction onto the pack bone's. */
  C: Map<string, Quat>;
}

const firstChild = (rig: Rig, bone: string) => rig.bones.find((b) => b.parent === bone);
/** Rest directions for bones with no child to point at. */
const TIP_DIRS: Record<string, Vec3> = { handL: [0, -1, 0], handR: [0, -1, 0], footL: Q.unit([0, -0.05, 0.18]), footR: Q.unit([0, -0.05, 0.18]), head: [0, 1, 0] };

export function packRig(gltf: Gltf, bin: Buffer | null, map: RigMap, rig: Rig = PERSON_RIG): PackRig {
  const skin = gltf.skins?.[0];
  if (!skin) throw new Error("the file has no skeleton");
  const ibm = readAccessor(gltf, bin, skin.inverseBindMatrices);
  const node = new Map<string, number>();
  (gltf.nodes as Gltf[]).forEach((n, i) => { if (n.name && !node.has(n.name)) node.set(n.name, i); });
  const bind = new Map<number, { pos: Vec3; q: Quat }>();
  (skin.joints as number[]).forEach((j, i) => { const d = decompose(invert(ibm.slice(i * 16, i * 16 + 16))); bind.set(j, { pos: d.pos, q: qPack(d.q) }); });
  for (const [bone, name] of Object.entries(map.bones)) if (name && !bind.has(node.get(name) ?? -1)) throw new Error(`bone "${name}" for ${bone} is not in the skeleton`);
  const at = (name: string) => bind.get(node.get(name)!)!.pos;
  const B = map.bones;
  const left = Q.sub3(at(B.upperArmL!), at(B.upperArmR!));
  const feet = Q.scale3(Q.add3(at(B.footL!), at(B.footR!)), 0.5);
  const up = Q.unit(Q.sub3(at(B.head!), feet));
  const l = Q.unit(Q.sub3(left, Q.scale3(up, Q.dot3(left, up))));
  const P = quatFromRows(l, up, Q.cross(l, up));
  const hipsRest = rig.bones.find((b) => b.name === "hips")!.offset[1];
  const ankle = hipsRest + rig.bones.filter((b) => /^(upperLeg|lowerLeg|foot)L$/.test(b.name)).reduce((n, b) => n + b.offset[1], 0);
  const k = (hipsRest - ankle) / Q.dot3(Q.sub3(at(B.hips!), feet), up);
  const C = new Map<string, Quat>();
  const inherited = (bone: string | null): Quat => { let cur = bone; while (cur) { const c = C.get(cur); if (c) return c; cur = rig.bones.find((b) => b.name === cur)?.parent ?? null; } return [0, 0, 0, 1]; };
  for (const bone of rig.bones) {
    const name = B[bone.name];
    if (!name) continue;
    const child = firstChild(rig, bone.name);
    const tipName = map.tips?.[bone.name];
    let ours: Vec3 | undefined;
    let target: string | undefined;
    if (tipName) { ours = TIP_DIRS[bone.name] ?? (child ? Q.unit(child.offset) : [0, -1, 0]); target = tipName; }
    else {
      const next = child ? nextMapped(rig, map, child.name) : undefined;
      if (next) { ours = Q.unit(offsetTo(rig, bone.name, next.bone)); target = next.name; }
    }
    if (!target || !ours) { C.set(bone.name, inherited(bone.parent)); continue; }
    if (!node.has(target)) throw new Error(`tip "${target}" for ${bone.name} is not in the skeleton`);
    C.set(bone.name, Q.qFromTo(ours, Q.unit(Q.qRot(P, Q.sub3(at(target), at(name))))));
  }
  return { rig, map, node, parent: parents(gltf), bind, P, k, C };
}

/** The nearest bone at or below `bone` along first children that the pack has. */
function nextMapped(rig: Rig, map: RigMap, bone: string): { bone: string; name: string } | undefined {
  let cur: string | undefined = bone;
  while (cur) {
    const name = map.bones[cur];
    if (name) return { bone: cur, name };
    cur = firstChild(rig, cur)?.name;
  }
  return undefined;
}

/** Rest offset from one built-in bone down to a descendant. */
function offsetTo(rig: Rig, from: string, to: string): Vec3 {
  let v: Vec3 = [0, 0, 0];
  let cur: string | null = to;
  while (cur && cur !== from) {
    const b = rig.bones.find((x) => x.name === cur)!;
    v = Q.add3(v, b.offset);
    cur = b.parent;
  }
  return v;
}

/** Pack vector into the rig frame and metres. */
const toRig = (r: PackRig, v: Vec3): Vec3 => Q.scale3(Q.qRot(r.P, v), r.k);

export interface BakedFrame { bones: Record<string, Vec3>; move: Vec3; feet: [Vec3, Vec3] }

/** One frame of an animation as built-in channels. */
export function bakeFrame(r: PackRig, gltf: Gltf, anim: Animation, t: number): BakedFrame {
  const worlds = nodeWorlds(gltf, r.parent, sampleAnimation(anim, t));
  const world = new Map<string, Quat>();
  const bones: Record<string, Vec3> = {};
  const Pinv = Q.qInv(r.P);
  for (const bone of r.rig.bones) {
    const name = r.map.bones[bone.name];
    const parentQ: Quat = bone.parent ? world.get(bone.parent)! : [0, 0, 0, 1];
    if (!name) { world.set(bone.name, parentQ); continue; }
    const j = r.node.get(name)!;
    const anim_q = qPack(decompose(worlds[j]!).q);
    const D = Q.qMul(anim_q, Q.qInv(r.bind.get(j)!.q));
    const Dr = Q.qMul(Q.qMul(r.P, D), Pinv);
    const Wq = Q.qNorm(Q.qMul(Dr, r.C.get(bone.name)!));
    world.set(bone.name, Wq);
    const e = Q.qToEulerDeg(Q.qMul(Q.qInv(parentQ), Wq));
    bones[bone.name] = [e[0] * bone.bendSign, e[1], e[2] * bone.sideSign];
  }
  const hips = r.node.get(r.map.bones.hips!)!;
  const move = toRig(r, Q.sub3(decompose(worlds[hips]!).pos, r.bind.get(hips)!.pos));
  const foot = (n: string): Vec3 => toRig(r, decompose(worlds[r.node.get(n)!]!).pos);
  return { bones, move, feet: [foot(r.map.bones.footL!), foot(r.map.bones.footR!)] };
}

export interface BakedClip { period: number; fps: number; frames: number; bones: Record<string, Int16Array>; move?: Int16Array; speed?: number }

const MOVE_KEEP = 0.05;
const BONE_KEEP = 3;
const LOWER = /^(hips|upperLeg|lowerLeg|foot)/;

/**
 * Whether a clip should drive a bone. Upper-body bones count once they leave rest by a few degrees. Legs and hips in a clip
 * that does not travel count only when they really move or bend, so a wave or a phone call keeps the figure's own walk.
 */
function keepBone(bone: string, ch: readonly Vec3[], locomotion: boolean, upper: boolean): boolean {
  if (upper && LOWER.test(bone)) return false;
  const peak = Math.max(...ch.map((v) => Math.max(Math.abs(v[0]), Math.abs(v[1]), Math.abs(v[2]))));
  if (locomotion || !LOWER.test(bone)) return peak >= BONE_KEEP;
  const range = Math.max(...[0, 1, 2].map((c) => Math.max(...ch.map((v) => v[c]!)) - Math.min(...ch.map((v) => v[c]!))));
  return range >= 10 || peak >= 20;
}

/**
 * Samples a whole animation at `fps`. Loops sample [0, period) and wrap; one-shots include the last frame and hold it.
 * Bones that never move more than a few degrees from the rig's rest are left out, so the clip only overrides what it moves
 * (a wave keeps the legs walking). Locomotion clips measure their own ground speed from the planted foot.
 */
export function bakeClip(r: PackRig, gltf: Gltf, anim: Animation, opts: { loop: boolean; fps?: number; locomotion?: boolean; /** Arms, trunk and head only: the legs stay with the figure. */ upper?: boolean }): BakedClip {
  const fps = opts.fps ?? 20;
  const period = Math.max(1 / fps, anim.duration);
  const frames = Math.max(1, opts.loop ? Math.round(period * fps) : Math.round(period * fps) + 1);
  const samples = Array.from({ length: frames }, (_, i) => bakeFrame(r, gltf, anim, Math.min(anim.duration, (i * period) / (opts.loop ? frames : Math.max(1, frames - 1)))));
  const bones: Record<string, Int16Array> = {};
  for (const bone of r.rig.bones) {
    if (!r.map.bones[bone.name]) continue;
    const ch = samples.map((s) => s.bones[bone.name]!);
    for (let i = 1; i < ch.length; i += 1) for (let c = 0; c < 3; c += 1) {
      while (ch[i]![c]! - ch[i - 1]![c]! > 180) ch[i]![c]! -= 360;
      while (ch[i]![c]! - ch[i - 1]![c]! < -180) ch[i]![c]! += 360;
    }
    if (!keepBone(bone.name, ch, !!opts.locomotion, !!opts.upper)) continue;
    const out = new Int16Array(frames * 3);
    ch.forEach((v, i) => { for (let c = 0; c < 3; c += 1) out[i * 3 + c] = Math.max(-32767, Math.min(32767, Math.round(v[c]! * 10))); });
    bones[bone.name] = out;
  }
  // Played back at `fps`, so the clip's period is its frame count at that rate (within a frame of the source length).
  const result: BakedClip = { period: Math.round(((opts.loop ? frames : Math.max(1, frames - 1)) / fps) * 1000) / 1000, fps, frames, bones };
  if (!opts.upper && samples.some((s) => Math.hypot(...s.move) > (opts.locomotion ? 0.02 : MOVE_KEEP))) {
    const move = new Int16Array(frames * 3);
    samples.forEach((s, i) => { for (let c = 0; c < 3; c += 1) move[i * 3 + c] = Math.max(-1000, Math.min(1000, Math.round(s.move[c]! * 1000))); });
    result.move = move;
  }
  if (opts.locomotion) result.speed = Math.round(stanceSpeed(samples, fps) * 100) / 100;
  return result;
}

/** Ground speed of an in-place walk or run: the planted (lower) foot slides back at the speed the figure would travel. */
export function stanceSpeed(samples: readonly BakedFrame[], fps: number): number {
  const v: number[] = [];
  for (let i = 0; i < samples.length; i += 1) {
    const a = samples[(i - 1 + samples.length) % samples.length]!;
    const b = samples[(i + 1) % samples.length]!;
    const f = samples[i]!.feet[0][1] <= samples[i]!.feet[1][1] ? 0 : 1;
    v.push(-(b.feet[f][2] - a.feet[f][2]) * fps / 2);
  }
  v.sort((x, y) => x - y);
  return Math.max(0.1, v[Math.floor(v.length / 2)]!);
}

/**
 * Splits the pack's skinned body into one rigid piece per built-in bone: each triangle goes to the bone that most of its weight
 * follows, in that bone's rest frame, stretched along the bone to the rig's length. Drawn at the bone's transform, the pieces
 * move like a jointed artist's dummy.
 */
export function figureSegments(r: PackRig, gltf: Gltf, bin: Buffer | null): Array<{ bone: string; mesh: TriMesh }> {
  const canonical = new Map<number, string>();
  for (const [bone, name] of Object.entries(r.map.bones)) if (name) canonical.set(r.node.get(name)!, bone);
  const owner = (j: number): string => {
    let cur = j;
    while (cur >= 0) { const c = canonical.get(cur); if (c) return c; cur = r.parent[cur]!; }
    return "hips";
  };
  const skin = gltf.skins[0];
  const jointOwner = (skin.joints as number[]).map(owner);
  const byBone = new Map<string, TriMesh>();
  (gltf.nodes as Gltf[]).forEach((n) => {
    if (n.mesh === undefined || n.skin === undefined) return;
    for (const prim of gltf.meshes[n.mesh].primitives) {
      const a = prim.attributes;
      if (a.POSITION === undefined || a.JOINTS_0 === undefined || a.WEIGHTS_0 === undefined) continue;
      const pos = readAccessor(gltf, bin, a.POSITION);
      const joints = readAccessor(gltf, bin, a.JOINTS_0);
      const weights = readAccessor(gltf, bin, a.WEIGHTS_0);
      const idx = prim.indices !== undefined ? readAccessor(gltf, bin, prim.indices) : Array.from({ length: pos.length / 3 }, (_, i) => i);
      for (let t = 0; t < idx.length; t += 3) {
        const score = new Map<string, number>();
        for (let c = 0; c < 3; c += 1) for (let w = 0; w < 4; w += 1) {
          const v = idx[t + c]!;
          const bone = jointOwner[joints[v * 4 + w]!] ?? "hips";
          score.set(bone, (score.get(bone) ?? 0) + weights[v * 4 + w]!);
        }
        const bone = [...score.entries()].sort((x, y) => y[1] - x[1])[0]![0];
        const mesh = byBone.get(bone) ?? { positions: [], indices: [] };
        for (let c = 0; c < 3; c += 1) {
          const v = idx[t + c]!;
          mesh.indices.push(mesh.positions.length / 3);
          mesh.positions.push(...toBone(r, bone, [pos[v * 3]!, pos[v * 3 + 1]!, pos[v * 3 + 2]!]));
        }
        byBone.set(bone, mesh);
      }
    }
  });
  return r.rig.bones.filter((b) => byBone.has(b.name)).map((b) => ({ bone: b.name, mesh: byBone.get(b.name)! }));
}

function toBone(r: PackRig, bone: string, v: Vec3): Vec3 {
  const name = r.map.bones[bone]!;
  const rel = toRig(r, Q.sub3(v, r.bind.get(r.node.get(name)!)!.pos));
  const local = Q.qRot(Q.qInv(r.C.get(bone)!), rel);
  // Limbs and trunk stretch to the rig's bone length so the pieces meet at its joints. The hips piece keeps its shape.
  const child = firstChild(r.rig, bone);
  const next = bone !== "hips" && child ? nextMapped(r.rig, r.map, child.name) : undefined;
  if (!next) return local;
  const theirs = Q.len3(toRig(r, Q.sub3(r.bind.get(r.node.get(next.name)!)!.pos, r.bind.get(r.node.get(name)!)!.pos)));
  const ours = Q.len3(offsetTo(r.rig, bone, next.bone));
  const k = Math.min(1.6, Math.max(0.6, ours / theirs));
  return [local[0], local[1] * k, local[2]];
}
