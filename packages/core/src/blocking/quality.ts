import { findAsset, libraryFor, type LayoutLibrary } from "./library.js";
import { resolveMoments } from "./moments.js";
import { sceneLibrary } from "./moves.js";
import { poseFigure, sampleRoot, travelSpeed } from "./pose.js";
import { RIGS } from "./rig.js";
import type { SceneSpec } from "./spec.js";
import type { LintIssue } from "./lint.js";

/**
 * How natural a layout's people move, in numbers, so changes to posing are judged by measurement instead of by eye.
 * - `slide`: share of the frames a foot stays on the floor (within 2 cm of the body's lowest point in this frame and the one
 *   before) in which it slides faster than 0.25 m/s (natural motion: near 0). The frame a foot lands is not counted.
 * - `worstSlide`: the fastest a planted foot moves, m/s (a foot jumping between frames shows as a large number).
 * - `snap`: the sharpest change of motion anywhere in the body, as a multiple of that figure's typical change (joint jerk,
 *   largest over median). Changes of action that snap instead of flowing push it up.
 * - `straightKnee`: over the frames the figure travels at walking pace or faster, the median bend of its straighter knee, in
 *   degrees (a natural walk keeps the standing leg near straight: about 5 to 10).
 * - `bothBent`: over those frames, the most both knees are bent at once, in degrees.
 * - `crouchSec`: the longest stretch, in seconds, with both knees bent past 20 degrees at once: a crouched walk holds it, a
 *   natural step change passes through it in a frame or two.
 * Frames are sampled at 24 fps, as the layout clip is drawn.
 */
export interface MotionQuality { id: string; slide: number; worstSlide: number; snap: number; snapAt: number; straightKnee: number; bothBent: number; crouchSec: number }

/** A knee's bend in degrees: 0 is a straight leg. */
export function kneeBend(hip: readonly number[], knee: readonly number[], ankle: readonly number[]): number {
  const u = [0, 1, 2].map((i) => hip[i]! - knee[i]!);
  const w = [0, 1, 2].map((i) => ankle[i]! - knee[i]!);
  const cos = (u[0]! * w[0]! + u[1]! * w[1]! + u[2]! * w[2]!) / (Math.hypot(...u) * Math.hypot(...w) || 1);
  return 180 - (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI;
}
/** Travel at or above this (m/s) counts as walking for the knee measures. */
const WALKING = 0.6;
/** Both knees bent past this (degrees) at once is a crouch, when it lasts. */
const CROUCH = 20;

const FPS = 24;
/** A foot within 2 cm of the body's lowest point carries weight; a swinging foot passing lower than that is landing. */
const ON_FLOOR = 0.02;
const SLIDING = 0.25;
const SNAP_FLOOR = 200;

export function motionQuality(input: SceneSpec, base: LayoutLibrary = libraryFor(input.library), opts: { lockFeet?: boolean } = {}): MotionQuality[] {
  const spec = resolveMoments(input, base);
  const library = sceneLibrary(spec, base);
  const dt = 1 / FPS;
  const n = Math.round(spec.durationSec * FPS);
  const out: MotionQuality[] = [];
  for (const s of spec.subjects) {
    const rigId = s.asset ? findAsset(s.asset, library)?.rig : undefined;
    if (rigId !== "person" || s.group) continue;
    const frames = Array.from({ length: n + 1 }, (_, i) => poseFigure(spec, s, RIGS.person, i * dt, sampleRoot(spec, s, i * dt), 0, library, opts).skeleton);
    const bones = Object.keys(frames[0]!);
    const jerks: number[] = [];
    let snapTop = 0;
    let snapAt = 0;
    for (const b of bones) {
      for (let i = 3; i <= n; i += 1) {
        const p = (k: number) => frames[k]![b]!.pos;
        const j = Math.hypot(...([0, 1, 2] as const).map((c) => (p(i)[c] - 3 * p(i - 1)[c] + 3 * p(i - 2)[c] - p(i - 3)[c]) / dt ** 3));
        jerks.push(j);
        if (j > snapTop) { snapTop = j; snapAt = i * dt; }
      }
    }
    const sorted = [...jerks].sort((a, b) => a - b);
    // A figure sitting still has almost no motion, so its typical change is floored at an ordinary moving body's (200 m/s³);
    // otherwise a breath reads as a thousand-fold snap.
    const median = Math.max(SNAP_FLOOR, sorted[Math.floor(sorted.length / 2)] ?? 0);
    let onFloor = 0;
    let sliding = 0;
    let worst = 0;
    for (const f of ["footL", "footR"]) {
      for (let i = 1; i <= n; i += 1) {
        const a = frames[i - 1]![f]!.pos;
        const b = frames[i]![f]!.pos;
        const floor = Math.min(...Object.values(frames[i]!).map((x) => x.pos[1]));
        if (b[1] - floor >= ON_FLOOR) continue;
        // Movement into the frame a foot lands is the end of its swing, not a slide; skating is moving while it stays down.
        const floorBefore = Math.min(...Object.values(frames[i - 1]!).map((x) => x.pos[1]));
        if (a[1] - floorBefore >= ON_FLOOR) continue;
        onFloor += 1;
        const v = Math.hypot(b[0] - a[0], b[2] - a[2]) / dt;
        if (v > SLIDING) { sliding += 1; worst = Math.max(worst, v); }
      }
    }
    const straighter: number[] = [];
    let bothBent = 0;
    let crouch = 0;
    let crouchTop = 0;
    for (let i = 0; i <= n; i += 1) {
      const t = i * dt;
      if (travelSpeed(s, t, spec.durationSec) < WALKING) { crouch = 0; continue; }
      const k = frames[i]!;
      const l = kneeBend(k.upperLegL!.pos, k.lowerLegL!.pos, k.footL!.pos);
      const r = kneeBend(k.upperLegR!.pos, k.lowerLegR!.pos, k.footR!.pos);
      straighter.push(Math.min(l, r));
      bothBent = Math.max(bothBent, Math.min(l, r));
      crouch = Math.min(l, r) > CROUCH ? crouch + 1 : 0;
      crouchTop = Math.max(crouchTop, crouch);
    }
    const sortedKnees = straighter.sort((a, b) => a - b);
    out.push({ id: s.id, slide: onFloor ? sliding / onFloor : 0, worstSlide: worst, snap: snapTop / median, snapAt, straightKnee: sortedKnees[Math.floor(sortedKnees.length / 2)] ?? 0, bothBent, crouchSec: crouchTop * dt });
  }
  return out;
}

/** Past these, a layout's motion gets a note before anything is paid for: a model copies what the stand-ins do. */
export const MOTION_LIMITS = { crouchSec: 0.25, straightKnee: 15, slide: 0.3 } as const;

/**
 * Notes on how naturally people move in a layout, from `motionQuality`: walking crouched, a standing leg that never
 * straightens, feet that slide. The video model copies the stand-ins' motion, so these are worth fixing before a take.
 */
export function motionLint(input: SceneSpec, base: LayoutLibrary = libraryFor(input.library)): LintIssue[] {
  const label = (id: string) => input.subjects.find((s) => s.id === id)?.label ?? id;
  const out: LintIssue[] = [];
  for (const q of motionQuality(input, base)) {
    const who = label(q.id);
    if (q.crouchSec > MOTION_LIMITS.crouchSec) out.push({ level: "note", subject: q.id, message: `${who} walks crouched: both knees stay bent for ${Math.round(q.crouchSec * 10) / 10} s. The video copies it. Redraft with a note, or slow the walk.` });
    else if (q.straightKnee > MOTION_LIMITS.straightKnee) out.push({ level: "note", subject: q.id, message: `${who}'s standing leg never straightens while walking, so the walk looks bent-kneed. Redraft with a note, or slow the walk.` });
    if (q.slide > MOTION_LIMITS.slide) out.push({ level: "note", subject: q.id, message: `${who}'s feet slide on ${Math.round(q.slide * 100)}% of their steps. Space the keys at a walking pace, or let them run.` });
  }
  return out;
}
