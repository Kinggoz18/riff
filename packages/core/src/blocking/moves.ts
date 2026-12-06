import { clipFor, type ClipDef, type ClipPose } from "./clips.js";
import type { LayoutLibrary } from "./library.js";
import type { SceneBoneTrack, SceneMove, SceneSpec, Vec3 } from "./spec.js";

/**
 * A scene's own moves, made into clips the posing code plays like any library clip. Everything a move needs is in the scene,
 * so a frozen take never depends on the move library it may later be saved to.
 */

const side = (bone: string) => (bone.endsWith("L") ? "L" : bone.endsWith("R") ? "R" : null);
const swap = (bone: string) => (bone.endsWith("L") ? `${bone.slice(0, -1)}R` : bone.endsWith("R") ? `${bone.slice(0, -1)}L` : bone);

/**
 * The same pose for the other side of the body. Twist and the trunk's sideways lean change sign; a limb's "outward" keeps its
 * meaning, so it carries over as is. Hips movement flips left and right.
 */
export function mirrorPose(p: ClipPose): ClipPose {
  const bones: Record<string, Vec3> = {};
  for (const [name, v] of Object.entries(p.bones)) bones[swap(name)] = [v[0], -v[1], side(name) ? v[2] : -v[2]];
  return p.move ? { bones, move: [-p.move[0], p.move[1], p.move[2]] } : { bones };
}

const lerp3 = (a: Vec3, b: Vec3, u: number): Vec3 => [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u];

function keyAt(track: SceneBoneTrack, t: number): { rot: Vec3; move?: Vec3 } {
  const keys = track.keys;
  if (t <= keys[0]!.t) return keys[0]!;
  const last = keys[keys.length - 1]!;
  if (t >= last.t) return last;
  for (let i = 0; i < keys.length - 1; i += 1) {
    const a = keys[i]!;
    const b = keys[i + 1]!;
    if (t <= b.t) {
      const raw = (t - a.t) / (b.t - a.t || 1);
      const u = raw * raw * (3 - 2 * raw);
      return { rot: lerp3(a.rot, b.rot, u), ...(a.move || b.move ? { move: lerp3(a.move ?? [0, 0, 0], b.move ?? [0, 0, 0], u) } : {}) };
    }
  }
  return last;
}

/** One move as a clip. Bone keys add on top of the source clip (or stand alone), in the move's own time. */
export function moveClip(move: SceneMove, library: LayoutLibrary): ClipDef | null {
  const rig = move.rig ?? "person";
  const base = move.from ? clipFor(rig, move.from, library) : undefined;
  if (move.from && !base) return null;
  const speed = move.speed ?? 1;
  const [a, b] = move.trim ?? [0, base?.period ?? move.period ?? 1];
  const period = move.period ?? (b - a) / speed;
  const loop = move.loop ?? (base ? base.loop && !move.trim : false);
  return {
    name: move.name,
    rig,
    period,
    loop,
    verb: move.verb ?? base?.verb ?? "moves",
    ...(move.kind ?? base?.kind ? { kind: move.kind ?? base?.kind } : {}),
    ...(base?.locomotion && !move.trim ? { locomotion: base.locomotion, speed: (base.speed ?? 0) * speed || undefined } : {}),
    pose: (t: number) => {
      const local = Math.min(period, Math.max(0, t));
      let pose: ClipPose = base ? base.pose(Math.min(b, a + local * speed)) : { bones: {} };
      if (move.mirror) pose = mirrorPose(pose);
      if (!move.bones?.length) return pose;
      const bones = { ...pose.bones };
      let mv = pose.move;
      for (const track of move.bones) {
        const k = keyAt(track, local);
        const cur = bones[track.bone] ?? [0, 0, 0];
        bones[track.bone] = [cur[0] + k.rot[0], cur[1] + k.rot[1], cur[2] + k.rot[2]];
        if (k.move) mv = [(mv?.[0] ?? 0) + k.move[0], (mv?.[1] ?? 0) + k.move[1], (mv?.[2] ?? 0) + k.move[2]];
      }
      return mv ? { bones, move: mv } : { bones };
    },
  };
}

const scoped = new WeakMap<SceneSpec, WeakMap<LayoutLibrary, LayoutLibrary>>();

/** The scene's library: its own moves first, then the library's clips. Cached per scene and library. */
export function sceneLibrary(spec: SceneSpec, library: LayoutLibrary): LayoutLibrary {
  if (!spec.moves?.length) return library;
  let byLib = scoped.get(spec);
  if (!byLib) { byLib = new WeakMap(); scoped.set(spec, byLib); }
  const hit = byLib.get(library);
  if (hit) return hit;
  const own = spec.moves.map((m) => moveClip(m, library)).filter((c): c is ClipDef => !!c);
  const made: LayoutLibrary = { ...library, clips: [...own, ...(library.clips ?? [])] };
  byLib.set(library, made);
  return made;
}
