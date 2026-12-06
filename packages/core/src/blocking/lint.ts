import { STANDABLE, findAsset, libraryFor, type LayoutLibrary } from "./library.js";
import { resolveMoments } from "./moments.js";
import { framingFaults } from "./framing.js";
import { cross, dot3, sub3, unit } from "./quat.js";
import { aspectValue, sampleCamera, sampleSubject, verticalFov } from "./sample.js";
import type { SceneSpec, SceneSubject, Vec3 } from "./spec.js";

/**
 * Free checks on a valid scene, run before any repair call and shown in review. `fix` problems make the layout clip useless
 * (the camera inside something, a subject under the ground or never seen); `note` problems may be intended (a fight needs contact).
 */
export interface LintIssue { level: "fix" | "note"; subject?: string; message: string }

const secs = (n: number) => `${Math.round(n * 10) / 10} s`;

function sampleTimes(spec: SceneSpec): number[] {
  const set = new Set<number>();
  for (let i = 0; i <= 16; i += 1) set.add((spec.durationSec * i) / 16);
  for (const k of spec.camera.keys) set.add(k.t);
  return [...set].filter((t) => t <= spec.durationSec).sort((a, b) => a - b);
}

function inBox(p: Vec3, centre: Vec3, size: Vec3): boolean {
  return Math.abs(p[0] - centre[0]) < size[0] * 0.45 && Math.abs(p[1] - centre[1]) < size[1] * 0.45 && Math.abs(p[2] - centre[2]) < size[2] * 0.45;
}

/** True when the point is inside the picture at `t` (shake ignored, a small margin allowed). */
export function inFrame(spec: SceneSpec, point: Vec3, t: number): boolean {
  const cam = sampleCamera(spec, t);
  const aspect = aspectValue(spec.aspect) ?? 16 / 9;
  const f = unit(sub3(cam.target, cam.pos));
  const r = unit(cross(f, [0, 1, 0]));
  const u = cross(r, f);
  const d = sub3(point, cam.pos);
  const z = dot3(d, f);
  if (z < 0.05) return false;
  const tanV = Math.tan(((verticalFov(cam.lens, aspect) / 2) * Math.PI) / 180) * 1.05;
  return Math.abs(dot3(d, r) / z) <= tanV * aspect && Math.abs(dot3(d, u) / z) <= tanV;
}

const free = (s: SceneSubject) => !s.hold;

/** A figure and something it stands on, sits in or rides. */
function shares(figure: SceneSubject, other: SceneSubject, library: LayoutLibrary): boolean {
  if (!figure.asset || !findAsset(figure.asset, library)?.rig || !other.asset) return false;
  const asset = findAsset(other.asset, library);
  return !!asset && (STANDABLE.has(asset.id) || asset.kind === "vehicle" || asset.kind === "furniture");
}

export function lintScene(input: SceneSpec, library: LayoutLibrary = libraryFor(input.library)): LintIssue[] {
  const issues: LintIssue[] = [];
  // Checks run on the scene as it will be drawn: moments already turned into moves, spacing and reactions.
  const spec = resolveMoments(input, library);
  const label = (id: string) => spec.subjects.find((s) => s.id === id)?.label ?? id;
  for (const r of spec.reports ?? []) {
    const who = label(r.from);
    const what = r.move ? `the ${r.move.replace(/-/g, " ")}` : `the ${r.kind}`;
    if (r.early) issues.push({ level: "fix", subject: r.from, message: `${who} needs more time before ${what} lands at ${secs(r.t)}. Put the moment later.` });
    if (r.approach > 9) issues.push({ level: "fix", subject: r.from, message: `${who} would have to move at ${Math.round(r.approach)} m/s to reach ${label(r.to)} for ${what} at ${secs(r.t)}. Give more time before it or start them closer.` });
    else if (r.approach > 6) issues.push({ level: "note", subject: r.from, message: `${who} sprints flat out to reach ${label(r.to)} by ${secs(r.t)}.` });
    // The contact is always pulled onto the part, but a big pull bends the body out of shape: past 0.7 m it needs another move or part.
    if (r.correction > 0.35) issues.push({ level: r.correction > 0.7 ? "fix" : "note", subject: r.from, message: `${what[0]!.toUpperCase()}${what.slice(1)} at ${secs(r.t)} lands ${Math.round(r.correction * 100) / 100} m off its natural height for that part; ${r.correction > 0.7 ? "use another move or part" : "another move or part may read better"}.` });
    if (r.overlaps !== undefined) issues.push({ level: "note", subject: r.from, message: `${who} is still busy with the moment at ${secs(spec.moments![r.overlaps]!.t)} when the one at ${secs(r.t)} starts; they will run together.` });
  }
  const times = sampleTimes(spec);
  const subjects = spec.subjects.filter(free);

  for (const s of subjects) {
    const low = Math.min(...s.keys.map((k) => k.pos[1] - s.size[1] / 2));
    if (low < -0.05) issues.push({ level: "fix", subject: s.id, message: `${s.label} goes ${Math.round(-low * 100) / 100} m under the ground. Its pos is its centre, so pos y should be about half its height (${Math.round(s.size[1] * 50) / 100}).` });
  }

  const inside = new Set<string>();
  for (const t of times) {
    const cam = sampleCamera(spec, t).pos;
    if (cam[1] < 0.05 && !inside.has("ground")) { inside.add("ground"); issues.push({ level: "fix", message: `The camera is under the ground at ${secs(t)}.` }); }
    for (const s of subjects) {
      if (s.shape === "plane" || inside.has(s.id)) continue;
      if (inBox(cam, sampleSubject(s, t).pos, s.size)) { inside.add(s.id); issues.push({ level: "fix", subject: s.id, message: `The camera is inside ${s.label} at ${secs(t)}. Move the camera or ${s.label}.` }); }
    }
  }

  for (const s of subjects) {
    const seen = times.some((t) => {
      const c = sampleSubject(s, t).pos;
      return inFrame(spec, c, t) || inFrame(spec, [c[0], c[1] + s.size[1] * 0.4, c[2]], t);
    });
    if (!seen) issues.push({ level: "fix", subject: s.id, message: `${s.label} is never in the picture. Aim the camera at it or move it into view.` });
  }

  // Two or more people: everyone stays in frame, and no stand-in fills it. The clips looked right only where the video
  // model ignored a camera that sat too close.
  for (const fault of framingFaults(spec, library)) issues.push({ level: "fix", subject: fault.subject, message: fault.message });

  // A figure the camera cannot see for long stretches (behind a post, a wall, a building) gives the video model nothing to follow.
  for (const s of subjects) {
    if (!s.asset || !findAsset(s.asset, library)?.rig) continue;
    const hidden = times.filter((t) => {
      const cam = sampleCamera(spec, t).pos;
      const p = sampleSubject(s, t).pos;
      const chest: Vec3 = [p[0], p[1] + s.size[1] * 0.2, p[2]];
      return subjects.some((o) => o !== s && !o.group && o.shape !== "plane" && !(o.asset && findAsset(o.asset, library)?.rig) && !shares(s, o, library) && blocks(cam, chest, sampleSubject(o, t).pos, o.size));
    });
    if (hidden.length >= Math.max(2, times.length * 0.25)) issues.push({ level: "note", subject: s.id, message: `${s.label} is hidden behind something for about ${secs((hidden.length / times.length) * spec.durationSec)}. Move the camera or the prop so they stay in sight.` });
  }

  const touching = (a: SceneSubject, b: SceneSubject) => (a.reach ?? []).some((r) => r.keys.some((k) => !Array.isArray(k.to) && k.to.subject === b.id));
  for (let i = 0; i < subjects.length; i += 1) {
    for (let j = i + 1; j < subjects.length; j += 1) {
      const a = subjects[i]!;
      const b = subjects[j]!;
      if (a.group || b.group || a.shape === "plane" || b.shape === "plane" || touching(a, b) || touching(b, a)) continue;
      // Someone on stairs or a landing, or sitting in a car, a chair or a bed, is meant to share its box.
      if (shares(a, b, library) || shares(b, a, library)) continue;
      const ra = Math.min(a.size[0], a.size[2]) / 2;
      const rb = Math.min(b.size[0], b.size[2]) / 2;
      const hit = times.find((t) => {
        const pa = sampleSubject(a, t).pos;
        const pb = sampleSubject(b, t).pos;
        const vertical = Math.abs(pa[1] - pb[1]) < (a.size[1] + b.size[1]) / 2;
        return vertical && Math.hypot(pa[0] - pb[0], pa[2] - pb[2]) < (ra + rb) * 0.6;
      });
      if (hit !== undefined) issues.push({ level: "note", subject: a.id, message: `${a.label} and ${b.label} pass through each other at ${secs(hit)}.` });
    }
  }

  for (const s of spec.subjects) {
    const asset = s.asset ? findAsset(s.asset, library) : undefined;
    if (!asset) continue;
    const off = s.size.some((v, i) => v > asset.realSize[i]! * 3 || v < asset.realSize[i]! / 3);
    if (off) issues.push({ level: "note", subject: s.id, message: `${s.label} is ${s.size.join(" × ")} m; a real ${asset.name.toLowerCase()} is about ${asset.realSize.join(" × ")} m.` });
  }
  return issues;
}

/** True when a box (centre, size, upright) sits on the straight line from the camera to a point, between them. */
function blocks(cam: Vec3, p: Vec3, centre: Vec3, size: Vec3): boolean {
  const lo = [centre[0] - size[0] / 2, centre[1] - size[1] / 2, centre[2] - size[2] / 2];
  const hi = [centre[0] + size[0] / 2, centre[1] + size[1] / 2, centre[2] + size[2] / 2];
  let t0 = 0.02;
  let t1 = 0.95;
  for (let i = 0; i < 3; i += 1) {
    const d = p[i]! - cam[i]!;
    if (Math.abs(d) < 1e-9) { if (cam[i]! < lo[i]! || cam[i]! > hi[i]!) return false; continue; }
    let a = (lo[i]! - cam[i]!) / d;
    let b = (hi[i]! - cam[i]!) / d;
    if (a > b) [a, b] = [b, a];
    t0 = Math.max(t0, a);
    t1 = Math.min(t1, b);
    if (t0 > t1) return false;
  }
  return true;
}
