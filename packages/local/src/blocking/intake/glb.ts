/**
 * The small part of glTF 2.0 binary that layout intake needs: the JSON and BIN chunks, accessors, the node tree, and
 * animation sampling. Read only by us at intake, never at render time. Materials, textures, images, UVs and cameras are never read.
 */

export type Mat4 = number[];
export type V3 = [number, number, number];
export type Q4 = [number, number, number, number];

/* eslint-disable @typescript-eslint/no-explicit-any */
export type Gltf = any;

export function parseGlb(buf: Buffer): { json: Gltf; bin: Buffer | null } {
  if (buf.length < 20 || buf.readUInt32LE(0) !== 0x46546c67) throw new Error("not a GLB file");
  if (buf.readUInt32LE(4) !== 2) throw new Error("only glTF 2.0 is supported");
  let off = 12;
  let json: Gltf = null;
  let bin: Buffer | null = null;
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32LE(off);
    const type = buf.readUInt32LE(off + 4);
    const body = buf.subarray(off + 8, off + 8 + len);
    if (type === 0x4e4f534a) json = JSON.parse(body.toString("utf8"));
    else if (type === 0x004e4942) bin = body;
    off += 8 + len;
  }
  if (!json) throw new Error("GLB has no JSON chunk");
  return { json, bin };
}

const COMPONENTS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const SIZES: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const NORM: Record<number, number> = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 };

export function readAccessor(gltf: Gltf, bin: Buffer | null, index: number): number[] {
  const acc = gltf.accessors?.[index];
  if (!acc || acc.sparse) throw new Error("unsupported accessor");
  const view = gltf.bufferViews?.[acc.bufferView];
  if (!view || (view.buffer ?? 0) !== 0 || !bin) throw new Error("accessor data is not in the GLB");
  const n = COMPONENTS[acc.type];
  const size = SIZES[acc.componentType];
  if (!n || !size) throw new Error("unsupported component type");
  const stride = view.byteStride ?? n * size;
  const base = (view.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  const out = new Array<number>(acc.count * n);
  const norm = acc.normalized ? NORM[acc.componentType] : undefined;
  for (let i = 0; i < acc.count; i += 1) {
    for (let c = 0; c < n; c += 1) {
      const at = base + i * stride + c * size;
      let v: number;
      switch (acc.componentType) {
        case 5126: v = bin.readFloatLE(at); break;
        case 5125: v = bin.readUInt32LE(at); break;
        case 5123: v = bin.readUInt16LE(at); break;
        case 5122: v = bin.readInt16LE(at); break;
        case 5121: v = bin.readUInt8(at); break;
        default: v = bin.readInt8(at);
      }
      out[i * n + c] = norm ? Math.max(-1, v / norm) : v;
    }
  }
  return out;
}

/* ---------- matrices (column-major, as glTF) ---------- */

export const ident = (): Mat4 => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

export function mul(a: Mat4, b: Mat4): Mat4 {
  const o = new Array<number>(16).fill(0);
  for (let c = 0; c < 4; c += 1) for (let r = 0; r < 4; r += 1) for (let k = 0; k < 4; k += 1) o[c * 4 + r]! += a[k * 4 + r]! * b[c * 4 + k]!;
  return o;
}

export function compose(t: V3, q: Q4, s: V3): Mat4 {
  const [x, y, z, w] = q;
  const [sx, sy, sz] = s;
  return [
    (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
    2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
    t[0], t[1], t[2], 1,
  ];
}

export function invert(m: Mat4): Mat4 {
  const inv = new Array<number>(16);
  const [a00, a01, a02, a03, a10, a11, a12, a13, a20, a21, a22, a23, a30, a31, a32, a33] = m as [number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number];
  const b00 = a00 * a11 - a01 * a10, b01 = a00 * a12 - a02 * a10, b02 = a00 * a13 - a03 * a10, b03 = a01 * a12 - a02 * a11;
  const b04 = a01 * a13 - a03 * a11, b05 = a02 * a13 - a03 * a12, b06 = a20 * a31 - a21 * a30, b07 = a20 * a32 - a22 * a30;
  const b08 = a20 * a33 - a23 * a30, b09 = a21 * a32 - a22 * a31, b10 = a21 * a33 - a23 * a31, b11 = a22 * a33 - a23 * a32;
  const det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
  if (!det) throw new Error("matrix cannot be inverted");
  const d = 1 / det;
  inv[0] = (a11 * b11 - a12 * b10 + a13 * b09) * d; inv[1] = (a02 * b10 - a01 * b11 - a03 * b09) * d;
  inv[2] = (a31 * b05 - a32 * b04 + a33 * b03) * d; inv[3] = (a22 * b04 - a21 * b05 - a23 * b03) * d;
  inv[4] = (a12 * b08 - a10 * b11 - a13 * b07) * d; inv[5] = (a00 * b11 - a02 * b08 + a03 * b07) * d;
  inv[6] = (a32 * b02 - a30 * b05 - a33 * b01) * d; inv[7] = (a20 * b05 - a22 * b02 + a23 * b01) * d;
  inv[8] = (a10 * b10 - a11 * b08 + a13 * b06) * d; inv[9] = (a01 * b08 - a00 * b10 - a03 * b06) * d;
  inv[10] = (a30 * b04 - a31 * b02 + a33 * b00) * d; inv[11] = (a21 * b02 - a20 * b04 - a23 * b00) * d;
  inv[12] = (a11 * b07 - a10 * b09 - a12 * b06) * d; inv[13] = (a00 * b09 - a01 * b07 + a02 * b06) * d;
  inv[14] = (a31 * b01 - a30 * b03 - a32 * b00) * d; inv[15] = (a20 * b03 - a21 * b01 + a22 * b00) * d;
  return inv;
}

export function apply(m: Mat4, v: V3): V3 {
  return [m[0]! * v[0] + m[4]! * v[1] + m[8]! * v[2] + m[12]!, m[1]! * v[0] + m[5]! * v[1] + m[9]! * v[2] + m[13]!, m[2]! * v[0] + m[6]! * v[1] + m[10]! * v[2] + m[14]!];
}

/** Position and rotation of a matrix with its scale taken out. */
export function decompose(m: Mat4): { pos: V3; q: Q4 } {
  const sx = Math.hypot(m[0]!, m[1]!, m[2]!) || 1;
  const sy = Math.hypot(m[4]!, m[5]!, m[6]!) || 1;
  const sz = Math.hypot(m[8]!, m[9]!, m[10]!) || 1;
  const r00 = m[0]! / sx, r10 = m[1]! / sx, r20 = m[2]! / sx;
  const r01 = m[4]! / sy, r11 = m[5]! / sy, r21 = m[6]! / sy;
  const r02 = m[8]! / sz, r12 = m[9]! / sz, r22 = m[10]! / sz;
  const tr = r00 + r11 + r22;
  let q: Q4;
  if (tr > 0) { const s = Math.sqrt(tr + 1) * 2; q = [(r21 - r12) / s, (r02 - r20) / s, (r10 - r01) / s, 0.25 * s]; }
  else if (r00 > r11 && r00 > r22) { const s = Math.sqrt(1 + r00 - r11 - r22) * 2; q = [0.25 * s, (r01 + r10) / s, (r02 + r20) / s, (r21 - r12) / s]; }
  else if (r11 > r22) { const s = Math.sqrt(1 + r11 - r00 - r22) * 2; q = [(r01 + r10) / s, 0.25 * s, (r12 + r21) / s, (r02 - r20) / s]; }
  else { const s = Math.sqrt(1 + r22 - r00 - r11) * 2; q = [(r02 + r20) / s, (r12 + r21) / s, 0.25 * s, (r10 - r01) / s]; }
  const n = Math.hypot(...q) || 1;
  return { pos: [m[12]!, m[13]!, m[14]!], q: q.map((v) => v / n) as Q4 };
}

/* ---------- node tree ---------- */

export interface Trs { t: V3; r: Q4; s: V3 }

export function restTrs(node: Gltf): Trs {
  if (node.matrix) {
    const m = node.matrix as Mat4;
    const d = decompose(m);
    return { t: d.pos, r: d.q, s: [Math.hypot(m[0]!, m[1]!, m[2]!), Math.hypot(m[4]!, m[5]!, m[6]!), Math.hypot(m[8]!, m[9]!, m[10]!)] };
  }
  return { t: node.translation ?? [0, 0, 0], r: node.rotation ?? [0, 0, 0, 1], s: node.scale ?? [1, 1, 1] };
}

export function parents(gltf: Gltf): number[] {
  const out = new Array<number>(gltf.nodes?.length ?? 0).fill(-1);
  (gltf.nodes ?? []).forEach((n: Gltf, i: number) => { for (const c of n.children ?? []) out[c] = i; });
  return out;
}

/** World matrices of every node, with `overrides` (animated local values) in place of the rest values. */
export function nodeWorlds(gltf: Gltf, parent: readonly number[], overrides?: Map<number, Partial<Trs>>): Mat4[] {
  const n = gltf.nodes?.length ?? 0;
  const out = new Array<Mat4 | undefined>(n);
  const visit = (i: number): Mat4 => {
    const hit = out[i];
    if (hit) return hit;
    const rest = restTrs(gltf.nodes[i]);
    const o = overrides?.get(i);
    const local = compose(o?.t ?? rest.t, o?.r ?? rest.r, o?.s ?? rest.s);
    const m = parent[i]! >= 0 ? mul(visit(parent[i]!), local) : local;
    out[i] = m;
    return m;
  };
  for (let i = 0; i < n; i += 1) visit(i);
  return out as Mat4[];
}

/* ---------- animation ---------- */

interface Channel { node: number; path: "translation" | "rotation" | "scale"; times: number[]; values: number[]; interp: string }
export interface Animation { name: string; duration: number; channels: Channel[] }

export function readAnimations(gltf: Gltf, bin: Buffer | null): Animation[] {
  return (gltf.animations ?? []).map((a: Gltf, i: number) => {
    const channels: Channel[] = [];
    for (const ch of a.channels ?? []) {
      const path = ch.target?.path;
      if (ch.target?.node === undefined || (path !== "translation" && path !== "rotation" && path !== "scale")) continue;
      const sampler = a.samplers[ch.sampler];
      channels.push({ node: ch.target.node, path, times: readAccessor(gltf, bin, sampler.input), values: readAccessor(gltf, bin, sampler.output), interp: sampler.interpolation ?? "LINEAR" });
    }
    const duration = Math.max(0, ...channels.map((c) => c.times[c.times.length - 1] ?? 0));
    return { name: a.name || `clip-${i + 1}`, duration, channels };
  });
}

function slerp(a: number[], b: number[], u: number): Q4 {
  let [bx, by, bz, bw] = b as Q4;
  let d = a[0]! * bx + a[1]! * by + a[2]! * bz + a[3]! * bw;
  if (d < 0) { bx = -bx; by = -by; bz = -bz; bw = -bw; d = -d; }
  let wa = 1 - u;
  let wb = u;
  if (d < 0.9995) { const th = Math.acos(d); const s = Math.sin(th); wa = Math.sin((1 - u) * th) / s; wb = Math.sin(u * th) / s; }
  const q: Q4 = [a[0]! * wa + bx * wb, a[1]! * wa + by * wb, a[2]! * wa + bz * wb, a[3]! * wa + bw * wb];
  const n = Math.hypot(...q) || 1;
  return q.map((v) => v / n) as Q4;
}

/** Local values of every animated node at time `t`. Cubic spline keys use their value points, which is close enough for blocking. */
export function sampleAnimation(anim: Animation, t: number): Map<number, Partial<Trs>> {
  const out = new Map<number, Partial<Trs>>();
  for (const ch of anim.channels) {
    const k = ch.path === "rotation" ? 4 : 3;
    const cubic = ch.interp === "CUBICSPLINE";
    const value = (i: number) => { const base = cubic ? (i * 3 + 1) * k : i * k; return ch.values.slice(base, base + k); };
    const times = ch.times;
    let v: number[];
    if (t <= times[0]!) v = value(0);
    else if (t >= times[times.length - 1]!) v = value(times.length - 1);
    else {
      let i = 0;
      while (i < times.length - 2 && times[i + 1]! < t) i += 1;
      const u = ch.interp === "STEP" ? 0 : (t - times[i]!) / (times[i + 1]! - times[i]! || 1);
      const a = value(i);
      const b = value(i + 1);
      v = ch.path === "rotation" ? slerp(a, b, u) : a.map((x, j) => x + (b[j]! - x) * u);
    }
    const cur = out.get(ch.node) ?? {};
    if (ch.path === "translation") cur.t = v as V3;
    else if (ch.path === "rotation") cur.r = v as Q4;
    else cur.s = v as V3;
    out.set(ch.node, cur);
  }
  return out;
}

/* ---------- static meshes ---------- */

export interface TriMesh { positions: number[]; indices: number[] }

/** Every triangle mesh in the default scene, node transforms baked in. Positions only. */
export function sceneTriangles(gltf: Gltf, bin: Buffer | null): TriMesh {
  const positions: number[] = [];
  const indices: number[] = [];
  const visit = (nodeIndex: number, parentM: Mat4) => {
    const node = gltf.nodes?.[nodeIndex];
    if (!node) return;
    const r = restTrs(node);
    const world = mul(parentM, compose(r.t, r.r, r.s));
    if (node.mesh !== undefined && node.skin === undefined) {
      for (const prim of gltf.meshes?.[node.mesh]?.primitives ?? []) {
        if ((prim.mode ?? 4) !== 4 || prim.attributes?.POSITION === undefined) continue;
        const pos = readAccessor(gltf, bin, prim.attributes.POSITION);
        const start = positions.length / 3;
        for (let i = 0; i < pos.length; i += 3) positions.push(...apply(world, [pos[i]!, pos[i + 1]!, pos[i + 2]!]));
        const idx = prim.indices !== undefined ? readAccessor(gltf, bin, prim.indices) : Array.from({ length: pos.length / 3 }, (_, i) => i);
        for (const i of idx) indices.push(start + i);
      }
    }
    for (const child of node.children ?? []) visit(child, world);
  };
  const scene = gltf.scenes?.[gltf.scene ?? 0];
  for (const root of scene?.nodes ?? []) visit(root, ident());
  if (!positions.length) throw new Error("no triangle mesh");
  return { positions, indices };
}

export function bounds(positions: readonly number[]): { min: V3; max: V3 } {
  const min: V3 = [Infinity, Infinity, Infinity];
  const max: V3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) for (let c = 0; c < 3; c += 1) { min[c] = Math.min(min[c]!, positions[i + c]!); max[c] = Math.max(max[c]!, positions[i + c]!); }
  return { min, max };
}
