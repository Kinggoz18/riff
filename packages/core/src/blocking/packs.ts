import type { ClipDef, ClipHit, ClipKind, ClipPose } from "./clips.js";
import type { RigId } from "./rig.js";
import type { SceneShape, Vec3 } from "./spec.js";

/**
 * Library packs: figures, props and clips converted from CC0 model packs at intake (scripts/layout-intake.mjs), never at render.
 *
 * Two halves, so that checking a scene never waits on a download:
 * - the catalogue (`packs-catalogue.ts`, generated): ids, names, sizes and clip names. Small, compiled in, always there.
 * - the data (`/layout/<file>` in the app's public folder): mesh triangles and clip keys, packed as base64. The renderer loads it
 *   before it draws, and the in-app view loads it when it opens. A pack clip with no data loaded holds the rest pose.
 * Nothing here has a texture, a material or a pack's own bone names.
 */
export const PACK_DATA_FORMAT = 1;

export interface PackAssetMeta {
  id: string;
  name: string;
  kind: "person" | "animal" | "vehicle" | "building" | "plant" | "furniture" | "prop";
  synonyms: readonly string[];
  realSize: Vec3;
  fallback: SceneShape;
  mesh: string;
  grip?: Vec3;
}
export interface PackClipMeta { name: string; rig: RigId; verb: string; loop: boolean; period: number; locomotion?: "walk" | "run"; speed?: number; kind?: ClipKind; hit?: ClipHit }
export interface PackCatalogue {
  version: string;
  /** File name of the data in the public `layout` folder. Carries the data hash, so an old file is never read for a new catalogue. */
  data: string;
  assets: readonly PackAssetMeta[];
  clips: readonly PackClipMeta[];
  /** Built-in ids a pack asset draws better; they still resolve for old scenes but are not offered. */
  hides: readonly string[];
  /** The clips a figure plays on its own when it stands, walks and runs. */
  auto?: Partial<Record<RigId, { idle: string; walk: string; run: string }>>;
  /** The rig has jointed mesh segments, one per bone, instead of the built-in shapes. */
  figures?: readonly RigId[];
}

/** Positions as unsigned 16-bit fractions of the box `o` + `e`; indices 16-bit when `n` < 65536, else 32-bit. Little-endian. */
export interface PackedMesh { o: Vec3; e: Vec3; n: number; p: string; i: string; flat?: boolean }
/** Per bone, [bend, twist, side] per frame in tenths of a degree, int16. `move` is hips metres in millimetres, int16. */
export interface PackedClip { fps: number; frames: number; bones: Record<string, string>; move?: string }
export interface FigureSegment { bone: string; mesh: string }
export interface LayoutPackData {
  format: typeof PACK_DATA_FORMAT;
  version: string;
  meshes: Record<string, PackedMesh>;
  clips: Record<string, PackedClip>;
  figures?: Partial<Record<RigId, readonly FigureSegment[]>>;
}

/* ---------- base64 ---------- */

export function bytesFromBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

export function int16FromBase64(b64: string): Int16Array {
  const bytes = bytesFromBase64(b64);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = new Int16Array(bytes.byteLength >> 1);
  for (let i = 0; i < out.length; i += 1) out[i] = view.getInt16(i * 2, true);
  return out;
}

/* ---------- loaded data ---------- */

interface DecodedClip { fps: number; frames: number; bones: Array<[string, Int16Array]>; move?: Int16Array }
let loaded: { data: LayoutPackData; clips: Map<string, DecodedClip> } | null = null;

const clipKey = (rig: RigId, name: string) => `${rig}:${name}`;

/** Makes the pack data available to posing and drawing. The version must match the catalogue the app was built with. */
export function setLayoutPackData(data: LayoutPackData, expectVersion: string): void {
  if (data.format !== PACK_DATA_FORMAT || data.version !== expectVersion) throw new Error("The layout library data does not match this app.");
  const clips = new Map<string, DecodedClip>();
  for (const [key, c] of Object.entries(data.clips)) {
    clips.set(key, { fps: c.fps, frames: c.frames, bones: Object.entries(c.bones).map(([b, s]) => [b, int16FromBase64(s)]), ...(c.move ? { move: int16FromBase64(c.move) } : {}) });
  }
  loaded = { data, clips };
}

export function clearLayoutPackData(): void {
  loaded = null;
}

export function layoutPackData(): LayoutPackData | null {
  return loaded?.data ?? null;
}

function samplePacked(c: DecodedClip, t: number, loop: boolean): ClipPose {
  const f = t * c.fps;
  let i0: number;
  let i1: number;
  let u: number;
  if (loop) {
    const w = ((f % c.frames) + c.frames) % c.frames;
    i0 = Math.floor(w);
    i1 = (i0 + 1) % c.frames;
    u = w - i0;
  } else {
    const w = Math.min(c.frames - 1, Math.max(0, f));
    i0 = Math.floor(w);
    i1 = Math.min(c.frames - 1, i0 + 1);
    u = w - i0;
  }
  const at = (a: Int16Array, k: number, scale: number): Vec3 => {
    const p = i0 * 3 + k;
    const q = i1 * 3 + k;
    return [a[p]! + (a[q]! - a[p]!) * u, a[p + 1]! + (a[q + 1]! - a[p + 1]!) * u, a[p + 2]! + (a[q + 2]! - a[p + 2]!) * u].map((v) => Math.round(v * scale * 1e4) / 1e4) as Vec3;
  };
  const bones: Record<string, Vec3> = {};
  for (const [name, a] of c.bones) bones[name] = at(a, 0, 0.1);
  return c.move ? { bones, move: at(c.move, 0, 0.001) } : { bones };
}

/** Clip definitions for a catalogue. Each one reads its keys from the loaded data, and holds the rest pose until it is loaded. */
export function packClipDefs(catalogue: PackCatalogue): ClipDef[] {
  return catalogue.clips.map((m) => ({
    name: m.name,
    rig: m.rig,
    period: m.period,
    loop: m.loop,
    verb: m.verb,
    ...(m.locomotion ? { locomotion: m.locomotion } : {}),
    ...(m.speed ? { speed: m.speed } : {}),
    ...(m.kind ? { kind: m.kind } : {}),
    ...(m.hit ? { hit: m.hit } : {}),
    pose: (t: number) => {
      const c = loaded?.clips.get(clipKey(m.rig, m.name));
      return c ? samplePacked(c, t, m.loop) : { bones: {} };
    },
  }));
}

export { clipKey as packClipKey };
