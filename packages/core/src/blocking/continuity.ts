import { findAsset, libraryFor, type LayoutLibrary } from "./library.js";
import { resolveMoments } from "./moments.js";
import { poseFigure, sampleRoot } from "./pose.js";
import { RIGS } from "./rig.js";
import { sampleCamera } from "./sample.js";
import type { SceneSpec, SceneSubject, Vec3 } from "./spec.js";

/**
 * Continuity between the layouts of two Planner shots. The shot before ends somewhere: who stands where, who is on the floor,
 * which way they face, where the camera is. The next layout is told that in words, and after it is drafted the facts that must
 * hold are made to hold: the same person keeps their stand-in (colour, size, asset), and a shot that continues from the last
 * frame starts everyone, and the camera, exactly where the shot before ended. A hard cut keeps people where they were and the
 * camera on the same side of them; it may move the camera anywhere on that side.
 */

export type ContinuityHow = "continue" | "cut";

export interface SceneEnd {
  figures: Array<{ label: string; pos: Vec3; yaw: number; clip: string | null; pose: "standing" | "on the floor" | "seated" }>;
  props: Array<{ label: string; pos: Vec3 }>;
  camera: { pos: Vec3; target: Vec3; lens: number };
}

const FLOOR = new Set(["lying", "lie", "fall", "collapse", "crawl", "knocked-back", "seated-floor", "sit-floor", "get-up-lying"]);
const SEATED = new Set(["seated", "seated-talk", "sit", "drive"]);
const r2 = (n: number) => Math.round(n * 100) / 100;
const v2 = (v: Vec3): Vec3 => [r2(v[0]), r2(v[1]), r2(v[2])];
const key = (label: string) => label.trim().toLowerCase();

function lastClip(s: SceneSubject, t: number): string | null {
  let name: string | null = null;
  for (const c of s.clips ?? []) if (c.t <= t) name = c.clip === "auto" ? null : c.clip;
  return name;
}

/** Where everything is on the last frame of a layout. */
export function sceneEnd(input: SceneSpec, library: LayoutLibrary = libraryFor(input.library)): SceneEnd {
  const spec = resolveMoments(input, library);
  const t = spec.durationSec;
  const figures: SceneEnd["figures"] = [];
  const props: SceneEnd["props"] = [];
  for (const s of spec.subjects) {
    const rig = s.asset ? findAsset(s.asset, library)?.rig : undefined;
    const root = sampleRoot(spec, s, t);
    if (!rig) { props.push({ label: s.label, pos: v2(root.pos) }); continue; }
    const clip = lastClip(s, t);
    const pose = clip && FLOOR.has(clip) ? "on the floor" : clip && SEATED.has(clip) ? "seated" : "standing";
    // A body on the floor is where its hips are, which a fall carries away from its keys.
    let pos = root.pos;
    if (pose === "on the floor") {
      const hips = poseFigure(spec, s, RIGS[rig], t, root, 0, library).skeleton.hips?.pos;
      if (hips) pos = [hips[0], root.pos[1], hips[2]];
    }
    figures.push({ label: s.label, pos: v2(pos), yaw: Math.round(root.yaw), clip, pose });
  }
  const cam = sampleCamera(spec, t);
  return { figures, props, camera: { pos: v2(cam.pos), target: v2(cam.target), lens: Math.round(cam.lens) } };
}

const at = (p: Vec3) => `[${p.map((n) => r2(n)).join(", ")}]`;

/** The words the drafting model reads: where the shot before ended, and what this shot must keep. */
export function sceneContinuityLine(prev: SceneSpec, how: ContinuityHow, library: LayoutLibrary = libraryFor(prev.library)): string {
  const end = sceneEnd(prev, library);
  if (!end.figures.length && !end.props.length) return "";
  const people = end.figures.map((f) => `${f.label} ${f.pose} at ${at(f.pos)} facing ${f.yaw}°${f.clip && f.pose !== "standing" ? ` (${f.clip})` : ""}`);
  const things = end.props.slice(0, 4).map((p) => `${p.label} at ${at(p.pos)}`);
  const camera = `camera at ${at(end.camera.pos)} looking at ${at(end.camera.target)}, ${end.camera.lens} mm`;
  const rule = how === "continue"
    ? "This shot continues from that last frame: start everyone in the same place, pose and facing, and start the camera there too."
    : "This shot is a cut in the same scene: keep the same labels and places unless the shot says someone moved, and keep the camera on the same side of the people (do not cross the line between them).";
  return `Continuity from the shot before, at its end: ${[...people, ...things, camera].join("; ")}. ${rule}`;
}

/**
 * Makes a drafted layout keep what the shot before set. Matching is by label. Always: the same stand-in for the same person or
 * thing (colour, size, asset). A continue shot also starts each matched figure where and how it ended (a body on the floor stays
 * on the floor) and starts the camera where it ended. Props in a continue shot stay put. Returns the input when nothing changes.
 */
export function keepContinuity(next: SceneSpec, prev: SceneSpec, how: ContinuityHow, library: LayoutLibrary = libraryFor(next.library)): SceneSpec {
  if (prev.library !== next.library) return next;
  const end = sceneEnd(prev, library);
  const before = new Map(prev.subjects.map((s) => [key(s.label), s]));
  const ends = new Map(end.figures.map((f) => [key(f.label), f]));
  const propEnds = new Map(end.props.map((p) => [key(p.label), p]));
  let changed = false;
  const subjects = next.subjects.map((s) => {
    const was = before.get(key(s.label));
    if (!was) return s;
    let out: SceneSubject = s;
    if (was.color !== s.color || was.asset !== s.asset || was.size.some((v, i) => v !== s.size[i])) {
      out = { ...out, color: was.color, size: [...was.size] as Vec3, ...(was.asset ? { asset: was.asset } : {}), shape: was.shape };
      if (!was.asset) delete (out as { asset?: string }).asset;
      changed = true;
    }
    if (how !== "continue") return out;
    const f = ends.get(key(s.label));
    const p = propEnds.get(key(s.label));
    const start = f ? f.pos : p?.pos;
    if (!start) return out;
    const first = out.keys[0]!;
    const yaw = f ? f.yaw : first.yaw;
    const delta: Vec3 = [start[0] - first.pos[0], start[1] - first.pos[1], start[2] - first.pos[2]];
    // Props are moved whole; a figure starts at the end mark and goes on to its own later marks.
    const keys = p ? out.keys.map((k) => ({ ...k, pos: [k.pos[0] + delta[0], k.pos[1] + delta[1], k.pos[2] + delta[2]] as Vec3 })) : [{ ...first, pos: start, yaw }, ...out.keys.slice(1)];
    let clips = out.clips;
    if (f && f.pose !== "standing" && f.clip && !(clips ?? []).some((c) => c.t <= 0.05)) clips = [{ t: 0, clip: f.clip === "fall" || f.clip === "knocked-back" ? "lying" : f.clip }, ...(clips ?? [])];
    if (Math.hypot(delta[0], delta[1], delta[2]) > 0.01 || Math.abs(first.yaw - yaw) > 0.5 || clips !== out.clips) changed = true;
    return { ...out, keys, ...(clips ? { clips } : {}) };
  });
  let camera = next.camera;
  if (how === "continue" && next.camera.keys.length && next.cuts.length === 0) {
    const [first, ...rest] = next.camera.keys;
    if (Array.isArray(first!.target)) {
      camera = { ...next.camera, keys: [{ ...first!, pos: end.camera.pos, target: end.camera.target, ...(end.camera.lens !== next.camera.lens ? { lens: end.camera.lens } : {}) }, ...rest] };
      changed = true;
    }
  }
  return changed ? { ...next, subjects, camera } : next;
}
