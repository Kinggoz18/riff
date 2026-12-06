import { findAsset, libraryFor, type LayoutLibrary } from "./library.js";
import { cross, dot3, sub3, unit } from "./quat.js";
import { aspectValue, sampleCamera, sampleSubject, verticalFov } from "./sample.js";
import type { SceneSpec, SceneSubject, Vec3 } from "./spec.js";

/**
 * A framing check for a layout with two or more people: nobody's stand-in covers so much of the picture that someone
 * else is lost behind or beside it. One person alone may fill the frame; that is a close shot, not a fault.
 */
export type FramingFault = { subject: string; kind: "fills"; message: string };

/** How much of the frame one stand-in may cover while others share the shot. */
export const STAND_IN_COVER_MAX = 0.4;
/** A figure this many frame heights tall is cut off at the knees or the neck: the camera is too near for a shared shot. */
const TOO_TALL = 1.5;
/** A fault counts when it holds for this share of the shot. */
const HELD = 0.25;

const isPerson = (s: SceneSubject, library: LayoutLibrary) => Boolean(s.asset) && findAsset(s.asset!, library)?.rig === "person" && !s.group;

/** Where a point lands in the picture, as fractions from the top left; may be outside 0 to 1. Null behind the camera. */
function project(spec: SceneSpec, point: Vec3, t: number): { x: number; y: number } | null {
  const cam = sampleCamera(spec, t);
  const aspect = aspectValue(spec.aspect) ?? 16 / 9;
  const f = unit(sub3(cam.target, cam.pos));
  const r = unit(cross(f, [0, 1, 0]));
  const u = cross(r, f);
  const d = sub3(point, cam.pos);
  const z = dot3(d, f);
  if (z < 0.05) return null;
  const tanV = Math.tan(((verticalFov(cam.lens, aspect) / 2) * Math.PI) / 180);
  return { x: 0.5 + dot3(d, r) / z / (2 * tanV * aspect), y: 0.5 - dot3(d, u) / z / (2 * tanV) };
}

const times = (spec: SceneSpec) => Array.from({ length: Math.max(2, Math.round(spec.durationSec / 0.25) + 1) }, (_, i) => Math.min(spec.durationSec, i * 0.25));
const secs = (t: number) => `${Math.round(t * 10) / 10} s`;

export function framingFaults(spec: SceneSpec, library: LayoutLibrary = libraryFor(spec.library)): FramingFault[] {
  const people = spec.subjects.filter((s) => isPerson(s, library));
  if (people.length < 2) return [];
  const aspect = aspectValue(spec.aspect) ?? 16 / 9;
  const at = times(spec);
  /** Each person's box in the picture at a time: null when their chest is behind the camera or outside the frame. */
  const boxAt = (s: SceneSubject, t: number) => {
    const p = sampleSubject(s, t).pos;
    const cam = sampleCamera(spec, t).pos;
    const chest = project(spec, [p[0], p[1] + s.size[1] * 0.2, p[2]], t);
    const head = project(spec, [p[0], p[1] + s.size[1] * 0.5, p[2]], t);
    const feet = project(spec, [p[0], p[1] - s.size[1] * 0.5, p[2]], t);
    const far = Math.hypot(p[0] - cam[0], p[1] - cam[1], p[2] - cam[2]);
    if (!chest || chest.x < 0 || chest.x > 1 || chest.y < 0 || chest.y > 1) return { seen: false as const, far };
    // Feet or head behind the camera: the figure is so near it runs off the frame.
    const top = head && feet ? Math.min(head.y, feet.y) : -1, bottom = head && feet ? Math.max(head.y, feet.y) : 2;
    const width = ((bottom - top) * (s.size[0] / s.size[1])) / aspect;
    const left = chest.x - width / 2, right = chest.x + width / 2;
    const cover = Math.max(0, Math.min(1, bottom) - Math.max(0, top)) * Math.max(0, Math.min(1, right) - Math.max(0, left));
    // How much of the figure itself is inside the picture, and how tall it stands against the frame.
    const whole = Math.max(1e-6, (bottom - top) * (right - left));
    return { seen: true as const, far, chest, top, bottom, left, right, cover, inside: cover / whole, tall: bottom - top };
  };
  const out: FramingFault[] = [];
  for (const s of people) {
    // One stand-in is the fault when it covers too much of the frame while someone else is lost: pushed out of the
    // picture, or standing behind it. A near shoulder with the other person in view, or a pan from one person to the
    // next, is a framing, not a fault.
    const lost: number[] = [];
    for (const t of at) {
      const mine = boxAt(s, t);
      // Too near: it covers too much of the frame, or stands so tall against it that the frame cuts it off.
      if (!mine.seen || (mine.cover <= STAND_IN_COVER_MAX && mine.tall <= TOO_TALL)) continue;
      const hides = people.some((other) => {
        if (other === s) return false;
        const theirs = boxAt(other, t);
        // Lost: out of the picture, or standing behind the near one.
        if (!theirs.seen) return true;
        // Behind means behind the body, not past a shoulder: inside the middle half of the near figure's width.
        const quarter = (mine.right - mine.left) / 4;
        return theirs.far > mine.far && theirs.chest.x >= mine.left + quarter && theirs.chest.x <= mine.right - quarter && theirs.chest.y >= mine.top && theirs.chest.y <= mine.bottom;
      });
      if (hides) lost.push(t);
    }
    if (lost.length >= Math.max(2, Math.ceil(at.length * HELD))) out.push({ subject: s.id, kind: "fills", message: `${s.label} fills the frame from ${secs(lost[0]!)} and someone else is lost behind or beside them. Pull the camera back; frame two people side on, head to toe.` });
  }
  // Nobody held whole: every person is cut off by the frame, mostly outside it, or gone. In a shot of two or more
  // people, someone should be seen whole enough to read what they do. Seen from straight above, a figure is a dot: held.
  const held = (s: SceneSubject, t: number) => { const box = boxAt(s, t); return box.seen && box.tall <= TOO_TALL && (box.inside >= 0.5 || box.tall < 0.1); };
  const nobody = at.filter((t) => !people.some((s) => held(s, t)));
  if (!out.length && nobody.length >= Math.max(2, Math.ceil(at.length * HELD))) out.push({ subject: people[0]!.id, kind: "fills", message: `From ${secs(nobody[0]!)} nobody is held whole in frame: the camera is too near. Pull the camera back; frame two people side on, head to toe.` });
  return out;
}

/**
 * The same scene with its camera pulled straight back from what it looks at, as little as makes every person stay in
 * frame. A camera that already frames everyone, a single person, and a move Riff works out itself are left alone.
 */
export function frameEveryone(spec: SceneSpec, library: LayoutLibrary = libraryFor(spec.library)): SceneSpec {
  const before = framingFaults(spec, library);
  if (!before.length || spec.camera.move) return spec;
  let best = spec, least = before.length;
  for (const k of [1.25, 1.5, 2, 2.5, 3, 4]) {
    const pulled: SceneSpec = { ...spec, camera: { ...spec.camera, keys: spec.camera.keys.map((key) => {
      // A camera that aims at a subject is pulled back from where that subject is at the key's time.
      const target: Vec3 = Array.isArray(key.target) ? key.target : sampleCamera(spec, key.t).target;
      const pos = key.pos.map((v, i) => target[i]! + (v - target[i]!) * k) as Vec3;
      return { ...key, pos: [pos[0], Math.max(0.3, pos[1]), pos[2]] as Vec3 };
    }) } };
    const left = framingFaults(pulled, library).length;
    if (left < least) { best = pulled; least = left; }
    if (!left) break;
  }
  return best;
}
