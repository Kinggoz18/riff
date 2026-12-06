import { clipFor, type ClipDef, type ClipHit } from "./clips.js";
import { BUILTIN_LIBRARY, findAsset, type LayoutLibrary } from "./library.js";
import { measureClip } from "./measure.js";
import { sceneLibrary } from "./moves.js";
import { PERSON_RIG, rigScale } from "./rig.js";
import { aspectValue, sampleCamera, sampleSubject, verticalFov } from "./sample.js";
import type { Reaction, SceneCameraKey, SceneHold, SceneMoment, SceneMove, SceneReachKey, SceneSpec, SceneSubject, SceneSubjectKey, Vec3 } from "./spec.js";

/**
 * The moment solver. A moment says what happens at an instant ("Sam's punch lands on Alex's chin at 2.1 s"); this turns it into
 * the ordinary pieces posing already understands, before anything is posed:
 * - the attack clip starts early enough that its own contact frame falls on the moment,
 * - the attacker stands at that clip's reach from the target for the move (walking or running in before it on its own),
 * - both face each other through the exchange,
 * - a short reach correction puts the striking hand or foot exactly on the target part at the instant, then lets go,
 * - the target plays a reaction and gets a physical jolt and, for big hits, is pushed along the blow and stays there,
 * - props fly on an arc between hands for passes and throws.
 * Pure and deterministic; the same scene always resolves the same way. The scene itself is never changed.
 */

export interface Aim { from: number; to: number; subject: string }
export interface Jolt { t: number; dir: Vec3; force: number; part: "head" | "chest" | "hips" | "feet" }
/** A prop in the air from `t0` to `t1`: from a hand (or a point), to a point, on an arc `arc` metres high, turning `spin` times. */
export interface Flight { t0: number; t1: number; from: { subject: string; hand: "handL" | "handR" } | { point: Vec3 }; to: Vec3; spin: number; arc: number }
export interface ResolvedSubject extends SceneSubject { aims?: Aim[]; jolts?: Jolt[]; holds?: SceneHold[]; flights?: Flight[] }
export interface MomentReport {
  index: number;
  t: number;
  kind: SceneMoment["kind"];
  from: string;
  to: string;
  /** The move the attacker plays, and when it starts. */
  move?: string;
  start?: number;
  /** How far the contact limb has to be pulled to land (metres). */
  correction: number;
  /** Ground speed the attacker needs to arrive in time (metres per second). */
  approach: number;
  /** The move needs more time before the moment than the clip has. */
  early: boolean;
  /** This figure is already busy with another moment then. */
  overlaps?: number;
  react?: Reaction;
  /** Where the blow lands (on the body's surface, facing the attacker) and with which limb. */
  contact?: Vec3;
  limb?: string;
}
export interface ResolvedScene extends SceneSpec {
  subjects: ResolvedSubject[];
  cameraJolts?: Array<{ t: number; force: number }>;
  reports?: MomentReport[];
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const r4 = (n: number) => Math.round(n * 1e4) / 1e4;
const flat = (v: Vec3): Vec3 => [v[0], 0, v[2]];
const unit = (v: Vec3): Vec3 => { const n = Math.hypot(v[0], v[1], v[2]); return n > 1e-6 ? [v[0] / n, v[1] / n, v[2] / n] : [0, 0, 1]; };
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const dist = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[2] - b[2]);
const yawTo = (from: Vec3, to: Vec3) => (Math.atan2(to[0] - from[0], to[2] - from[2]) * 180) / Math.PI;
const vr = (v: Vec3): Vec3 => [r4(v[0]), r4(v[1]), r4(v[2])];

/** Height of a body part above a subject's centre, as a share of its height. The same points reach targets use. */
export const PART_HEIGHT = { head: 0.42, chest: 0.2, hips: 0, feet: -0.47 } as const;
/** How far in front of a part's centre its surface is (metres at reference size): a fist lands on the face, not inside the skull. */
export const PART_SURFACE = { head: 0.1, chest: 0.14, hips: 0.12, feet: 0.06 } as const;
/** From the striking limb's end joint to where it touches: knuckles beyond the wrist, the ball of the foot beyond the ankle. */
const LIMB_TIP = { handL: 0.09, handR: 0.09, footL: 0.17, footR: 0.17 } as const;

export function partPoint(subject: SceneSubject, part: keyof typeof PART_HEIGHT, t: number): Vec3 {
  const c = sampleSubject(subject, t).pos;
  return [c[0], c[1] + subject.size[1] * PART_HEIGHT[part], c[2]];
}

/** The fastest a figure is carried into a fixed prop (metres per second): faster than a stumble reads as flying. */
const MAX_STUMBLE = 2.5;

/** Library clip names tried in order for each reaction; the first one the library has is played. */
const REACT_CLIPS: Record<Reaction, string[]> = {
  flinch: ["flinch", "hit"], stagger: ["reel", "hit", "flinch"], knockback: ["knocked-back", "reel", "hit"], fall: ["fall", "collapse"],
  block: ["block", "guard"], dodge: ["dodge-back", "dodge-left", "dodge-right"], brace: [], none: [],
};
/** How far a reaction carries the body along the blow (metres at reference size, before force), and over how long. A fall's clip travels about a metre on its own. */
const REACT_PUSH: Record<Reaction, { d: number; k: number; sec: number }> = {
  flinch: { d: 0.05, k: 0.1, sec: 0.3 }, stagger: { d: 0.2, k: 0.5, sec: 0.6 }, knockback: { d: 0.9, k: 0.9, sec: 0.7 }, fall: { d: 0.1, k: 0.15, sec: 0.6 },
  block: { d: 0.05, k: 0.1, sec: 0.25 }, dodge: { d: 0.5, k: 0, sec: 0.35 }, brace: { d: 0.02, k: 0.05, sec: 0.25 }, none: { d: 0, k: 0, sec: 0 },
};
/** A fall the scene puts on a figure this soon after a blow (seconds) is taken as the blow's own result. */
const FALL_CHAIN = 2;
/** From the blow to the fall, by the first reaction: a stagger buys a step or two before the legs go. */
const TO_FALL: Partial<Record<Reaction, number>> = { flinch: 0.2, stagger: 0.4, knockback: 0.45 };
/** How far a fallen body reaches from where the fall starts (metres at reference size). */
const FALL_LENGTH = 1.7;
const FALL_CLIPS = new Set(["fall", "collapse"]);
const LYING_CLIPS = new Set(["lying", "lie"]);

export function reactionFor(force: number): Reaction {
  return force < 0.35 ? "flinch" : force < 0.75 ? "stagger" : "knockback";
}

/* ---------- small edits on the working copy ---------- */

function holdKeys(s: SceneSubject, from: number, to: number, pos: Vec3, yaw: number): void {
  const keep = s.keys.filter((k) => k.t < from - 1e-4 || k.t > to + 1e-4);
  const add2: SceneSubjectKey[] = [{ t: r4(from), pos: vr(pos), yaw: r4(yaw) }];
  if (to > from + 1e-4) add2.push({ t: r4(to), pos: vr(pos), yaw: r4(yaw) });
  s.keys = [...keep, ...add2].sort((a, b) => a.t - b.t);
}

/** Moves the subject by `delta` from `t0` (eased in over `sec`), and every later key with it, so it stays where the blow left it. */
function displace(s: SceneSubject, t0: number, sec: number, delta: Vec3): void {
  const at0 = sampleSubject(s, t0);
  const at1 = sampleSubject(s, t0 + sec);
  const keep = s.keys.filter((k) => k.t < t0 - 1e-4);
  const later = s.keys.filter((k) => k.t > t0 + sec + 1e-4).map((k) => ({ ...k, pos: vr(add(k.pos, delta)) }));
  s.keys = [...keep, { t: r4(t0), pos: vr(at0.pos), yaw: r4(at0.yaw) }, { t: r4(t0 + sec), pos: vr(add(at1.pos, delta)), yaw: r4(at1.yaw) }, ...later];
}

/** Moves every key after `t` by `delta` (on the ground): a figure stays where an exchange left it instead of drifting back. */
function shiftAfter(s: SceneSubject, t: number, delta: Vec3): void {
  if (Math.hypot(delta[0], delta[2]) < 0.01) return;
  s.keys = s.keys.map((k) => (k.t > t + 1e-4 ? { ...k, pos: vr([k.pos[0] + delta[0], k.pos[1], k.pos[2] + delta[2]]) } : k));
}

/**
 * The fall the scene gives the target soon after a blow. It is taken off (with the lying after it and the keys that walked the
 * body there), so the blow itself takes the figure down: a stagger, then the fall, with no dead time between them.
 */
function takeFall(s: SceneSubject, t: number): boolean {
  const fall = (s.clips ?? []).find((c) => FALL_CLIPS.has(c.clip) && c.t > t - 0.05 && c.t <= t + FALL_CHAIN);
  if (!fall) return false;
  const at = sampleSubject(s, t);
  s.clips = (s.clips ?? []).filter((c) => c !== fall && !(c.t > t && LYING_CLIPS.has(c.clip)));
  const until = fall.t + 1.5;
  s.keys = [...s.keys.filter((k) => k.t < t - 1e-4 || k.t > until + 1e-4), { t: r4(t), pos: vr(at.pos), yaw: r4(at.yaw) }].sort((a, b) => a.t - b.t);
  return true;
}

/** A solid prop a body can hit or hide behind: a block, a post or a ball, not a figure, a sheet or something held. */
function solidProp(s: SceneSubject, library: LayoutLibrary): boolean {
  if (s.asset && findAsset(s.asset, library)?.rig) return false;
  if (s.shape === "plane" || s.hold || s.group) return false;
  return s.size[1] > 0.3;
}
const propRadius = (s: SceneSubject) => Math.max(s.size[0], s.size[2]) / 2;

/** Signed distance of `p` from the line through `a` along unit `d` (on the ground), and how far along it `p` lies. */
function across(p: Vec3, a: Vec3, d: Vec3): { off: number; along: number } {
  const v = sub(flat(p), flat(a));
  return { off: v[0] * -d[2] + v[2] * d[0], along: v[0] * d[0] + v[2] * d[2] };
}

function playClip(s: SceneSubject, from: number, to: number | null, clip: string, speed?: number): void {
  const clips = (s.clips ?? []).filter((c) => c.t < from - 1e-4 || (to !== null && c.t > to + 1e-4));
  clips.push({ t: r4(Math.max(0, from)), clip, ...(speed && speed !== 1 ? { speed: r4(speed) } : {}) });
  if (to !== null && !clips.some((c) => c.t > to + 1e-4 && c.t < to + 0.05)) clips.push({ t: r4(to), clip: "auto" });
  s.clips = clips.sort((a, b) => a.t - b.t);
}

function reachKeys(s: SceneSubject, limb: string, keys: SceneReachKey[]): void {
  const tracks = s.reach ?? [];
  let track = tracks.find((r) => r.limb === limb);
  if (!track) { track = { limb, keys: [] }; tracks.push(track); }
  const lo = keys[0]!.t - 1e-4;
  const hi = keys[keys.length - 1]!.t + 1e-4;
  track.keys = [...track.keys.filter((k) => k.t < lo || k.t > hi), ...keys.map((k) => ({ ...k, t: r4(k.t) }))].sort((a, b) => a.t - b.t);
  s.reach = tracks;
}

const aim = (s: ResolvedSubject, from: number, to: number, subject: string) => { (s.aims ??= []).push({ from: r4(from), to: r4(to), subject }); };

/* ---------- picking moves ---------- */

function firstClip(names: readonly string[], library: LayoutLibrary): ClipDef | undefined {
  for (const n of names) { const c = clipFor("person", n, library); if (c) return c; }
  return undefined;
}

/** The strike move and its measured contact, mirrored onto the asked-for limb when the clip uses the other side. */
function strikeMove(m: SceneMoment, library: LayoutLibrary, moves: SceneMove[]): { name: string; def: ClipDef; hit: ClipHit | null } | null {
  const foot = m.limb === "footL" || m.limb === "footR";
  const def = m.move ? clipFor("person", m.move, library) : firstClip(foot ? ["kick"] : m.kind === "throw" || m.kind === "pass" ? ["toss", "throw"] : ["punch", "jab"], library);
  if (!def) return null;
  const hit = measureClip(def);
  if (!m.limb || !hit || hit.limb === m.limb || (hit.limb.startsWith("hand") !== m.limb.startsWith("hand"))) return { name: def.name, def, hit };
  const name = `${def.name}-other`.slice(0, 24);
  if (!moves.some((x) => x.name === name)) moves.push({ name, from: def.name, mirror: true });
  const mirrored = clipFor("person", name, sceneLibrary({ moves } as SceneSpec, library))!;
  return { name, def: mirrored, hit: { ...hit, limb: m.limb } };
}

/* ---------- the solver ---------- */

const cache = new WeakMap<SceneSpec, WeakMap<LayoutLibrary, ResolvedScene>>();

export function resolveMoments(spec: SceneSpec, library: LayoutLibrary): ResolvedScene {
  if (!spec.moments?.length && library.version === BUILTIN_LIBRARY.version) return spec as ResolvedScene;
  let byLib = cache.get(spec);
  if (!byLib) { byLib = new WeakMap(); cache.set(spec, byLib); }
  const hit = byLib.get(library);
  if (hit) return hit;

  const out = clone(spec) as ResolvedScene;
  const moves: SceneMove[] = out.moves ?? [];
  const lib = () => sceneLibrary(out, library);
  const byId = new Map(out.subjects.map((s) => [s.id, s]));
  const reports: MomentReport[] = [];
  const busy = new Map<string, Array<{ from: number; to: number; index: number }>>();
  const claim = (id: string, from: number, to: number, index: number) => {
    const list = busy.get(id) ?? [];
    const clash = list.find((b) => from < b.to - 0.05 && to > b.from + 0.05);
    list.push({ from, to, index });
    busy.set(id, list);
    return clash?.index;
  };
  const figureScale = (s: SceneSubject) => rigScale(PERSON_RIG, s.size);
  const radius = (s: SceneSubject) => (s.asset && findAsset(s.asset, library)?.rig ? 0.18 * figureScale(s) : Math.max(s.size[0], s.size[2]) / 2);

  /**
   * After putting someone down, the winner follows through: eyes on the body for the rest of the beat and, when they would
   * otherwise stand frozen with time left, a couple of slow steps in to stand over it (never through a prop).
   */
  const watch = (A: SceneSubject, B: SceneSubject, from: number) => {
    const end = out.durationSec;
    if (from >= end - 0.2) return;
    const at = sampleSubject(B, end);
    const down = (B.clips ?? []).some((c) => FALL_CLIPS.has(c.clip));
    const y = (at.yaw * Math.PI) / 180;
    const back = down ? 1.1 * figureScale(B) : 0;
    const body: Vec3 = [at.pos[0] - Math.sin(y) * back, down ? 0.25 : at.pos[1] + B.size[1] * 0.2, at.pos[2] - Math.cos(y) * back];
    if (!A.reach?.some((r) => r.limb === "head-look")) {
      reachKeys(A, "head-look", [{ t: from, to: vr(body), w: 0 }, { t: Math.min(end, from + 0.5), to: vr(body), w: 1 }, { t: end, to: vr(body), w: 1 }]);
    }
    if (!down || A.keys.some((k) => k.t > from + 1e-3) || (A.clips ?? []).some((c) => c.t > from + 1e-3 && c.clip !== "auto" && c.clip !== "idle")) return;
    const here = sampleSubject(A, from).pos;
    const toBody = unit(flat(sub(body, here)));
    const go = dist(here, body) - 1.25 * figureScale(A);
    const start = from + 0.35;
    if (go < 0.5) return;
    const stop: Vec3 = [here[0] + toBody[0] * go, here[1], here[2] + toBody[2] * go];
    // One post in the way is walked round on the camera's side, so they are never hidden behind it; more than one, and they stay put.
    const blocking = out.subjects.filter((p) => p !== A && p !== B && solidProp(p, library)).flatMap((p) => {
      const c = sampleSubject(p, start).pos;
      const { off, along } = across(c, here, toBody);
      return along > -0.3 && along < go + 0.3 && Math.abs(off) < propRadius(p) + 0.35 ? [{ c, off, r: propRadius(p) }] : [];
    });
    if (blocking.length > 1) return;
    const path: Vec3[] = [here];
    if (blocking.length === 1) {
      const { c, r } = blocking[0]!;
      const side = across(sampleCamera(out, start).pos, here, toBody).off >= 0 ? 1 : -1;
      path.push([c[0] - toBody[2] * side * (r + 0.55), here[1], c[2] + toBody[0] * side * (r + 0.55)]);
    }
    path.push(stop);
    // A purposeful walk; with little time left it is a step or two toward the body, not the whole way.
    const speed = 1.2;
    let budget = (end - 0.2 - start) * speed;
    if (budget < 0.6) return;
    const keys: SceneSubjectKey[] = [{ t: r4(start), pos: vr(here), yaw: r4(yawTo(here, path[1]!)) }];
    let t = start;
    for (let i = 1; i < path.length && budget > 0.05; i += 1) {
      const leg = dist(path[i - 1]!, path[i]!);
      const u = Math.min(1, budget / leg);
      const p = add(path[i - 1]!, mul(sub(path[i]!, path[i - 1]!), u));
      budget -= leg * u;
      t += (leg * u) / speed;
      keys.push({ t: r4(t), pos: vr(p), yaw: r4(yawTo(p, u < 1 || i + 1 >= path.length ? body : path[i + 1]!)) });
    }
    A.keys = [...A.keys.filter((k) => k.t <= from + 1e-3), ...keys];
  };

  /** How deep into a solid prop the strip a falling body covers would go (0 when clear). */
  const blocked = (who: SceneSubject, at: number, dir: Vec3, reach: number, body: number) => {
    const start = sampleSubject(who, at).pos;
    let need = 0;
    for (const p of out.subjects) {
      if (p === who || !solidProp(p, library)) continue;
      const { off, along } = across(sampleSubject(p, at).pos, start, unit(flat(dir)));
      const r = propRadius(p) + body;
      if (along < -r || along > reach + r || Math.abs(off) >= r) continue;
      need = Math.max(need, r - Math.abs(off));
    }
    return need;
  };

  /**
   * A body falls backwards along the blow and lies about its own height from where it went down. When a post, a box or a wall
   * is in that strip, the blow's line turns (up to 50 degrees, toward the camera first) so the stumble and the fall go past it
   * on a diagonal the legs can backpedal along. Only when no angle clears does the body step aside instead.
   */
  const steer = (who: SceneSubject, at: number, dir: Vec3, scale: number, travel: number): Vec3 => {
    const reach = travel + FALL_LENGTH * scale;
    // A falling body flings its arms out about its own shoulder width again; the strip it needs is that wide.
    const body = 0.65 * scale;
    if (blocked(who, at, dir, reach, body) <= 0) return dir;
    const start = sampleSubject(who, at).pos;
    const camSide = across(sampleCamera(out, at).pos, start, unit(flat(dir))).off >= 0 ? 1 : -1;
    const turn = (deg: number): Vec3 => { const a = (deg * Math.PI) / 180; return unit([dir[0] * Math.cos(a) - dir[2] * Math.sin(a), 0, dir[0] * Math.sin(a) + dir[2] * Math.cos(a)]); };
    // The side that brings the body toward the camera comes first, so it lands in sight, not behind the prop.
    const toCam = unit(flat(sub(sampleCamera(out, at).pos, start)));
    const lean = (d: Vec3) => d[0] * toCam[0] + d[2] * toCam[2];
    const near = lean(turn(10)) >= lean(turn(-10)) ? 1 : -1;
    for (const side of [near, -near]) {
      for (let deg = 5; deg <= 50; deg += 5) { const d = turn(deg * side); if (blocked(who, at, d, reach, body) <= 0) return d; }
    }
    const n: Vec3 = [-dir[2] * camSide, 0, dir[0] * camSide];
    displace(who, at, 0.5, mul(unit(flat(n)), Math.min(blocked(who, at, dir, reach, body) + 0.05, 1.2 * scale)));
    return dir;
  };

  /**
   * The fall clip goes backwards from the way the body faces, not along the blow. Once its line has been turned past a prop,
   * the body turns its back to that line through the stagger and stops facing the attacker before it goes down, so the clip's
   * own travel follows the same clear line.
   */
  const fallAlong = (who: SceneSubject, from: number, fallAt: number, line: Vec3) => {
    const yaw = r4(yawTo([0, 0, 0], mul(flat(line), -1)));
    who.keys = who.keys.map((k) => (k.t >= from + 0.05 ? { ...k, yaw } : k));
    const R = who as ResolvedSubject;
    R.aims = R.aims?.map((a) => (a.to > fallAt ? { ...a, to: r4(Math.max(a.from + 0.3, fallAt)) } : a));
  };

  /** A stagger that ends in a fall is one movement: its whole path, the stumble and the body on the floor, keeps clear of props. */
  const clearChain = (who: SceneSubject, at: number, dir: Vec3, rx: Reaction, force: number): Vec3 => {
    const scale = who.asset && findAsset(who.asset, library)?.rig === "person" ? figureScale(who) : 1;
    const travel = (REACT_PUSH[rx].d + REACT_PUSH[rx].k * force + REACT_PUSH.fall.d + REACT_PUSH.fall.k * force) * scale;
    return steer(who, at, dir, scale, travel);
  };

  dropStrayReactions(out, library);

  (out.moments ?? []).forEach((m, index) => {
    const A = byId.get(m.from)!;
    const B = byId.get(m.to)!;
    const force = m.force ?? 0.6;
    const report: MomentReport = { index, t: m.t, kind: m.kind, from: A.id, to: B.id, correction: 0, approach: 0, early: false };
    reports.push(report);
    // A target the scene already walks away from the attacker just before the blow is reacting to a hit it has not taken yet.
    // It holds its ground until the contact; the blow's own push moves it after.
    if ((m.kind === "strike" || m.kind === "push") && B.asset && findAsset(B.asset, library)?.rig && m.t > 0.3) {
      const t0 = Math.max(0, m.t - 0.6);
      const was = sampleSubject(B, t0);
      const now = sampleSubject(B, m.t).pos;
      const pA = sampleSubject(A, t0).pos;
      if (dist(was.pos, now) > 0.3 && dist(now, pA) > dist(was.pos, pA) + 0.2) holdKeys(B, t0, m.t, was.pos, was.yaw);
    }
    const pB = sampleSubject(B, m.t).pos;

    /** Spacing: where A must stand to reach B, how fast it has to get there, and A's facing. */
    const standAt = (start: number, reach: number) => {
      const pA = sampleSubject(A, start).pos;
      const dir = unit(flat(sub(pB, pA)));
      const P: Vec3 = [pB[0] - dir[0] * reach, pA[1], pB[2] - dir[2] * reach];
      const prior = [...A.keys].reverse().find((k) => k.t < start - 1e-3);
      if (prior) report.approach = r4(dist(prior.pos, P) / Math.max(0.05, start - prior.t));
      return { P, dir, yaw: yawTo(P, pB) };
    };

    /** The target's reaction: clip, physical jolt, push along the blow, camera jolt. */
    const react = (at: number, dir: Vec3, part: keyof typeof PART_HEIGHT, rx: Reaction, who: SceneSubject = B, chained = false) => {
      report.react = rx;
      if (rx === "none") return;
      const R = who as ResolvedSubject;
      // A prop that is struck or run into does not move; only figures react.
      if (!(who.asset && findAsset(who.asset, library)?.rig)) return;
      const bScale = who.asset && findAsset(who.asset, library)?.rig === "person" ? figureScale(who) : 1;
      const early = rx === "block" || rx === "dodge" ? 0.25 : 0.02;
      const clip = firstClip(REACT_CLIPS[rx], lib());
      const push = REACT_PUSH[rx];
      const sec = Math.max(push.sec, clip ? Math.min(clip.period, 1.2) : 0);
      if (clip && who.asset && findAsset(who.asset, library)?.rig === "person") {
        // A fall ends lying still on the ground, not frozen on the fall's last frame.
        const lying = rx === "fall" ? firstClip(["lying", "lie"], lib()) : undefined;
        playClip(who, at - early, rx === "fall" && !lying ? null : at - early + clip.period, clip.name);
        if (lying) playClip(who, at - early + clip.period, null, lying.name);
      }
      claim(who.id, at - early, at + sec, index);
      const d = (push.d + push.k * force) * bScale;
      if (rx === "fall" && !chained) dir = steer(who, at, dir, bScale, d);
      if (d > 0.01) displace(who, rx === "dodge" ? at - 0.25 : at, rx === "dodge" ? 0.3 : sec * 0.7, mul(dir, d));
      // A fall that follows from the blow has no impact of its own: a second jolt read as a second hit with no punch thrown.
      if (rx !== "dodge" && !chained) (R.jolts ??= []).push({ t: r4(at), dir: vr(dir), force: r4(rx === "block" ? force * 0.3 : force), part });
      // A body going down keeps the facing it fell with; turning it on the floor reads as sliding.
      if (who === B && rx !== "fall") aim(R, at - 0.4, at + sec, A.id);
      if (force >= 0.6 && rx !== "dodge" && rx !== "block" && !chained) (out.cameraJolts ??= []).push({ t: r4(at), force: r4(force) });
    };

    const partFor = (height: number | undefined, aScale: number): keyof typeof PART_HEIGHT => {
      if (m.part) return m.part;
      if (height === undefined) return "chest";
      const y = height * aScale - B.size[1] / 2;
      return (["head", "chest", "hips"] as const).reduce((best, p) => (Math.abs(B.size[1] * PART_HEIGHT[p] - y) < Math.abs(B.size[1] * PART_HEIGHT[best] - y) ? p : best), "chest");
    };

    if (m.kind === "strike" || m.kind === "pass" || m.kind === "throw") {
      const chosen = strikeMove(m, lib(), moves);
      if (!chosen) return;
      const aScale = figureScale(A);
      const ranged = !chosen.hit;
      const impact = chosen.hit?.impact ?? chosen.def.period * 0.4;
      const speed = impact > m.t ? Math.min(2, impact / Math.max(0.05, m.t)) : 1;
      if (impact / speed > m.t + 1e-3) report.early = true;
      const start = Math.max(0, m.t - impact / speed);
      const end = start + chosen.def.period / speed;
      report.move = chosen.name;
      report.start = r4(start);
      report.overlaps = claim(A.id, start, end, index);
      playClip(A, start, end, chosen.name, speed);
      aim(A as ResolvedSubject, start - 0.3, end, B.id);

      if (m.kind === "strike") {
        const part = partFor(chosen.hit?.height, aScale);
        const bScale = B.asset && findAsset(B.asset, library)?.rig === "person" ? figureScale(B) : 1;
        const surface = (B.asset && findAsset(B.asset, library)?.rig === "person" ? PART_SURFACE[part] * bScale : radius(B));
        const reach = ranged ? dist(sampleSubject(A, start).pos, pB) : (chosen.hit!.reach * aScale) + surface;
        const { P, dir } = standAt(start, reach);
        if (!ranged) {
          const was = sampleSubject(A, end).pos;
          holdKeys(A, start, end, P, yawTo(P, pB));
          shiftAfter(A, end, sub(P, was));
          const centre = partPoint(B, part, m.t);
          const contact = sub(centre, mul(dir, surface));
          report.contact = vr(contact);
          report.limb = chosen.hit!.limb;
          report.correction = r4(Math.abs(chosen.hit!.height * aScale + (A.keys[0]!.pos[1] - A.size[1] / 2) - contact[1]));
          const rx = m.react ?? reactionFor(force);
          // The end joint stops short of the contact by the fist or foot; a held prop's length takes the place of the fist.
          const held = out.subjects.find((p) => p.hold?.subject === A.id && p.hold.hand === chosen.hit!.limb);
          const tip = held ? Math.max(...held.size) * 0.7 : LIMB_TIP[chosen.hit!.limb] * aScale;
          // A dodged blow aims where the target was, so it misses for real.
          const aimAt = vr(sub(contact, mul(dir, tip)));
          reachKeys(A, chosen.hit!.limb, [{ t: m.t - 0.12, to: aimAt, w: 0 }, { t: m.t, to: aimAt, w: 1 }, { t: m.t + 0.15, to: aimAt, w: 0 }]);
          const falls = TO_FALL[rx] !== undefined && takeFall(B, m.t);
        if (rx === "fall") takeFall(B, m.t);
          const line = falls ? clearChain(B, m.t, dir, rx, force) : dir;
          react(m.t, line, part, rx);
          if (falls) react(m.t + TO_FALL[rx]!, line, part, "fall", B, true);
          if (falls) fallAlong(B, m.t, m.t + TO_FALL[rx]!, line);
          if (falls || rx === "fall" || rx === "knockback") watch(A, B, end);
        } else {
          react(m.t, unit(flat(sub(pB, sampleSubject(A, start).pos))), partFor(undefined, aScale), m.react ?? reactionFor(force));
        }
        return;
      }

      // Pass and throw: the prop leaves the hand at the moment and flies on an arc.
      const prop = byId.get(m.prop!)! as ResolvedSubject;
      const hand = (chosen.hit?.limb === "handL" ? "handL" : "handR") as "handL" | "handR";
      const until = m.until ?? r4(m.t + Math.min(1.2, Math.max(0.3, dist(sampleSubject(A, m.t).pos, pB) / 7)));
      const prevHold = prop.hold;
      const holds: SceneHold[] = [{ subject: A.id, hand, ...(prevHold?.subject === A.id && prevHold.from !== undefined ? { from: prevHold.from } : {}), to: r4(m.t) }];
      delete prop.hold;
      if (m.kind === "pass") {
        const facing = unit(flat(sub(sampleSubject(A, m.t).pos, pB)));
        const catchAt: Vec3 = add(partPoint(B, "chest", until), add(mul(facing, 0.35 * figureScale(B)), [0, 0.05, 0]));
        const catchHand = m.limb === "handL" ? "handL" : "handR";
        holds.push({ subject: B.id, hand: catchHand, from: r4(until) });
        prop.flights = [...(prop.flights ?? []), { t0: r4(m.t), t1: r4(until), from: { subject: A.id, hand }, to: vr(catchAt), spin: 0.25, arc: 0.3 }];
        reachKeys(B, catchHand, [{ t: until - 0.35, to: vr(catchAt), w: 0 }, { t: until, to: vr(catchAt), w: 1 }, { t: until + 0.3, to: vr(catchAt), w: 0 }]);
        aim(B as ResolvedSubject, m.t - 0.4, until + 0.4, A.id);
        claim(B.id, until - 0.35, until + 0.3, index);
      } else {
        const part = m.part ?? "chest";
        const hitAt = partPoint(B, part, until);
        const dir = unit(flat(sub(pB, sampleSubject(A, m.t).pos)));
        const land: Vec3 = [hitAt[0] - dir[0] * 0.4, prop.size[1] / 2, hitAt[2] - dir[2] * 0.4];
        prop.flights = [...(prop.flights ?? []), { t0: r4(m.t), t1: r4(until), from: { subject: A.id, hand }, to: vr(hitAt), spin: 1.5, arc: 0.15 }];
        // After the hit it drops in front of the target and stays there.
        prop.keys = [...prop.keys.filter((k) => k.t < m.t), { t: r4(until + 0.45), pos: vr(land), yaw: 0 }];
        prop.flights.push({ t0: r4(until), t1: r4(until + 0.45), from: { point: vr(hitAt) }, to: vr(land), spin: 0.6, arc: 0.1 });
        react(until, dir, part, m.react ?? reactionFor(force));
      }
      prop.holds = [...(prop.holds ?? []), ...holds];
      return;
    }

    if (m.kind === "push" || m.kind === "grab") {
      const lead = m.kind === "push" ? 0.35 : 0.4;
      const until = m.kind === "grab" ? m.until ?? r4(m.t + 0.6) : m.t + 0.25;
      const reach = 0.5 * figureScale(A) + radius(B) * 0.5;
      const { P, dir } = standAt(m.t - lead, reach);
      const was = sampleSubject(A, until).pos;
      holdKeys(A, m.t - lead, until, P, yawTo(P, pB));
      shiftAfter(A, until, sub(P, was));
      report.overlaps = claim(A.id, m.t - lead, until + 0.25, index);
      aim(A as ResolvedSubject, m.t - lead - 0.3, until + 0.3, B.id);
      const part = m.part ?? "chest";
      const hands = m.kind === "push" ? (["handL", "handR"] as const) : ([m.limb === "handL" ? "handL" : "handR"] as const);
      for (const h of hands) reachKeys(A, h, [{ t: m.t - lead, to: { subject: B.id, part }, w: 0 }, { t: m.t, to: { subject: B.id, part }, w: 1 }, { t: until, to: { subject: B.id, part }, w: 1 }, { t: until + 0.25, to: { subject: B.id, part }, w: 0 }]);
      if (m.kind === "push") {
        const rx = m.react ?? (force < 0.5 ? "stagger" : force < 0.85 ? "knockback" : "fall");
        const falls = TO_FALL[rx] !== undefined && takeFall(B, m.t);
        if (rx === "fall") takeFall(B, m.t);
        const line = falls ? clearChain(B, m.t, dir, rx, force) : dir;
        react(m.t, line, part, rx);
        if (falls) react(m.t + TO_FALL[rx]!, line, part, "fall", B, true);
        if (falls) fallAlong(B, m.t, m.t + TO_FALL[rx]!, line);
        if (falls || rx === "fall" || rx === "knockback") watch(A, B, until + 0.25);
      }
      else if (m.react) react(m.t, dir, part, m.react);
      return;
    }

    if (m.kind === "embrace" || m.kind === "clash") {
      const aScale = figureScale(A);
      const bScale = figureScale(B);
      const pA = sampleSubject(A, m.t).pos;
      const mid: Vec3 = [(pA[0] + pB[0]) / 2, 0, (pA[2] + pB[2]) / 2];
      const dir = unit(flat(sub(pB, pA)));
      const side: Vec3 = [dir[2], 0, -dir[0]];
      const chest = (s: SceneSubject, sc: number) => s.keys[0]!.pos[1] - s.size[1] / 2 + s.size[1] * 0.72 * (sc / Math.max(sc, 1e-6));
      if (m.kind === "embrace") {
        // Chest to chest: the two centres a body's depth apart, met halfway, and held there.
        const gap = 0.3 * (aScale + bScale) / 2;
        const until = m.until ?? out.durationSec;
        const PA: Vec3 = [mid[0] - dir[0] * gap / 2, pA[1], mid[2] - dir[2] * gap / 2];
        const PB: Vec3 = [mid[0] + dir[0] * gap / 2, pB[1], mid[2] + dir[2] * gap / 2];
        const holdTo = Math.min(out.durationSec, until);
        for (const [S, P, other] of [[A, PA, PB], [B, PB, PA]] as const) {
          const was = sampleSubject(S, holdTo).pos;
          holdKeys(S, m.t, holdTo, P, yawTo(P, other));
          shiftAfter(S, holdTo, sub(P, was));
        }
        report.overlaps = claim(A.id, m.t - 0.4, holdTo, index);
        claim(B.id, m.t - 0.4, holdTo, index);
        aim(A as ResolvedSubject, m.t - 0.6, holdTo, B.id);
        aim(B as ResolvedSubject, m.t - 0.6, holdTo, A.id);
        // Arms open on the last stride and close round the other's back, one a little higher than the other.
        const wrap = (S: SceneSubject, P: Vec3, other: Vec3, otherSubject: SceneSubject, sc: number) => {
          const towards = unit(flat(sub(other, P)));
          const s2: Vec3 = [towards[2], 0, -towards[0]];
          const h = chest(otherSubject, sc);
          const back = (k: number, up: number): Vec3 => vr([other[0] + towards[0] * 0.1 * sc + s2[0] * k * 0.12 * sc, h + up, other[2] + towards[2] * 0.1 * sc + s2[2] * k * 0.12 * sc]);
          const open = (k: number): Vec3 => vr([P[0] + towards[0] * 0.25 * sc + s2[0] * k * 0.45 * sc, chest(S, sc), P[2] + towards[2] * 0.25 * sc + s2[2] * k * 0.45 * sc]);
          for (const [limb, k, up] of [["handR", -1, 0.06], ["handL", 1, -0.08]] as const) {
            reachKeys(S, limb, [
              { t: m.t - 0.45, to: open(k), w: 0 }, { t: m.t - 0.12, to: open(k), w: 0.8 },
              { t: m.t + 0.15, to: back(k, up), w: 1 }, { t: holdTo, to: back(k, up), w: 1 },
              ...(holdTo < out.durationSec - 0.2 ? [{ t: holdTo + 0.35, to: back(k, up), w: 0 }] : []),
            ]);
          }
        };
        wrap(A, PA, PB, B, aScale);
        wrap(B, PB, PA, A, bScale);
        // The bump of two running bodies meeting, felt by both, not a blow.
        (A as ResolvedSubject).jolts = [...((A as ResolvedSubject).jolts ?? []), { t: r4(m.t), dir: vr(mul(dir, -1)), force: 0.25, part: "chest" }];
        (B as ResolvedSubject).jolts = [...((B as ResolvedSubject).jolts ?? []), { t: r4(m.t), dir: vr(dir), force: 0.25, part: "chest" }];
        report.react = "brace";
        return;
      }
      // clash: the backs of two hands meet between them at shoulder height, on the striker's hand side.
      const limbA = m.limb === "handL" ? "handL" : "handR";
      const limbB = limbA === "handR" ? "handL" : "handR";
      const reachLen = 0.62 * (aScale + bScale) / 2;
      const kA = limbA === "handR" ? -1 : 1;
      const lateral = 0.32 * aScale;
      const PA: Vec3 = [mid[0] - dir[0] * reachLen * 0.8, pA[1], mid[2] - dir[2] * reachLen * 0.8];
      const PB: Vec3 = [mid[0] + dir[0] * reachLen * 0.8, pB[1], mid[2] + dir[2] * reachLen * 0.8];
      const shoulder = (A.keys[0]!.pos[1] - A.size[1] / 2) + A.size[1] * 0.78;
      const C: Vec3 = vr([mid[0] + side[0] * kA * lateral, shoulder, mid[2] + side[2] * kA * lateral]);
      const plant = m.t - 0.3;
      for (const [S, P, other] of [[A, PA, PB], [B, PB, PA]] as const) {
        const was = sampleSubject(S, m.t + 0.6).pos;
        holdKeys(S, plant, m.t + 0.6, P, yawTo(P, other));
        shiftAfter(S, m.t + 0.6, sub(P, was));
      }
      report.overlaps = claim(A.id, plant - 0.2, m.t + 0.6, index);
      claim(B.id, plant - 0.2, m.t + 0.6, index);
      aim(A as ResolvedSubject, plant - 0.4, m.t + 0.8, B.id);
      aim(B as ResolvedSubject, plant - 0.4, m.t + 0.8, A.id);
      // Each hand starts across its own body and swings out to the meeting point, then bounces back from it.
      for (const [S, limb, P] of [[A, limbA, PA], [B, limbB, PB]] as const) {
        const own = unit(flat(sub(C, P)));
        // Each wrist stops a hand short of the meeting point, so the backs of the hands touch instead of passing through.
        const meet: Vec3 = vr(sub(C, mul(own, LIMB_TIP[limb] * (S === A ? aScale : bScale))));
        const across2: Vec3 = vr([P[0] + own[0] * 0.25 + (C[0] - mid[0]) * -0.9, shoulder - 0.15, P[2] + own[2] * 0.25 + (C[2] - mid[2]) * -0.9]);
        const bounce: Vec3 = vr([C[0] + (P[0] - C[0]) * 0.25 + (C[0] - mid[0]) * 0.4, C[1] + 0.05, C[2] + (P[2] - C[2]) * 0.25 + (C[2] - mid[2]) * 0.4]);
        reachKeys(S, limb, [{ t: m.t - 0.4, to: across2, w: 0 }, { t: m.t - 0.18, to: across2, w: 0.9 }, { t: m.t, to: meet, w: 1 }, { t: m.t + 0.15, to: bounce, w: 0.8 }, { t: m.t + 0.5, to: bounce, w: 0 }]);
      }
      const force2 = m.force ?? 0.6;
      (A as ResolvedSubject).jolts = [...((A as ResolvedSubject).jolts ?? []), { t: r4(m.t), dir: vr(mul(dir, -1)), force: r4(0.5 * force2), part: "chest" }];
      (B as ResolvedSubject).jolts = [...((B as ResolvedSubject).jolts ?? []), { t: r4(m.t), dir: vr(dir), force: r4(0.5 * force2), part: "chest" }];
      if (force2 >= 0.4) (out.cameraJolts ??= []).push({ t: r4(m.t), force: r4(force2) });
      report.contact = C;
      report.limb = limbA;
      report.react = "brace";
      return;
    }

    // collide: A runs into B; both feel it.
    const rA = radius(A);
    const rB = radius(B);
    if (!(B.asset && findAsset(B.asset, library)?.rig)) {
      // A pillar or a wall placed out of reach is moved to where the figure stumbles, instead of the figure flying across to it.
      const here = sampleSubject(A, m.t).pos;
      const prior = [...A.keys].reverse().find((k) => k.t < m.t - 0.25) ?? A.keys[0]!;
      const need = Math.max(0, dist(here, pB) - (rA + rB)) / Math.max(0.05, m.t - prior.t);
      const gap = Math.max(0, dist(prior.pos, pB) - (rA + rB)) / Math.max(0.05, m.t - prior.t);
      if (dist(here, pB) > rA + rB + 0.05 && Math.max(need, gap) > MAX_STUMBLE) {
        const dirToB = unit(flat(sub(pB, here)));
        const moved: Vec3 = [here[0] + dirToB[0] * (rA + rB), pB[1], here[2] + dirToB[2] * (rA + rB)];
        const delta = sub(moved, pB);
        B.keys = B.keys.map((k) => ({ ...k, pos: vr([k.pos[0] + delta[0], k.pos[1], k.pos[2] + delta[2]]) }));
        pB[0] = moved[0]; pB[2] = moved[2];
      }
    }
    const { P, dir } = standAt(m.t, rA + rB);
    const keep = A.keys.filter((k) => k.t < m.t - 1e-4);
    A.keys = [...keep, { t: r4(m.t), pos: vr(P), yaw: r4(yawTo(P, pB)) }, { t: r4(m.t + 0.4), pos: vr(sub(P, mul(dir, 0.15))), yaw: r4(yawTo(P, pB)) }];
    report.overlaps = claim(A.id, m.t - 0.3, m.t + 0.4, index);
    const bIsFigure = Boolean(B.asset && findAsset(B.asset, library)?.rig);
    if (!bIsFigure) {
      // Running into a pillar or a wall: the one who hits it reacts (a stumble, a fall) and is thrown back off it.
      const rx = m.react ?? reactionFor(force);
      // Stumbling back into it, the figure keeps facing the way it was, so it falls away from the prop, not into it.
      A.keys = [...keep, { t: r4(m.t), pos: vr(P), yaw: r4(sampleSubject(A, m.t).yaw) }];
      react(m.t, mul(dir, -1), m.part ?? "hips", rx, A);
      return;
    }
    (A as ResolvedSubject).jolts = [...((A as ResolvedSubject).jolts ?? []), { t: r4(m.t), dir: vr(mul(dir, -1)), force: r4(force * 0.6), part: "chest" }];
    react(m.t, dir, "chest", m.react ?? reactionFor(force));
  });

  unhide(out, library);
  followAction(out, library);
  easePaths(out, library);
  // Camera directions are turned into keys last, around where everyone ends up.
  if (out.camera.move) out.camera = spiralIn(out, library) ?? out.camera;
  // A fight is filmed by hand: the frame breathes a little, and the big hits jolt it (see cameraJolts).
  if (!out.camera.shake && (out.moments ?? []).some((m) => m.kind !== "pass")) out.camera = { ...out.camera, shake: { amount: 0.2, seed: 11 } };

  if (moves.length) out.moves = moves;
  out.reports = reports;
  byLib.set(library, out);
  return out;
}

/**
 * Nobody in an exchange disappears behind a post. A free-standing prop between the camera and someone in a moment (at the
 * contact and through the reaction) slides sideways out of the line of sight, so the video model sees the action it must keep.
 */
function unhide(out: ResolvedScene, library: LayoutLibrary): void {
  const byId = new Map(out.subjects.map((s) => [s.id, s]));
  const moved = new Set<string>();
  for (const m of out.moments ?? []) {
    for (const id of [m.from, m.to]) {
      const who = byId.get(id);
      if (!who?.asset || !findAsset(who.asset, library)?.rig) continue;
      for (const dt of [0, 0.4, 0.8, 1.4]) {
        const t = Math.min(out.durationSec, m.t + dt);
        const cam = sampleCamera(out, t).pos;
        const body = sampleSubject(who, t).pos;
        const ray = unit(flat(sub(body, cam)));
        const length = dist(body, cam);
        for (const p of out.subjects) {
          if (moved.has(p.id) || !solidProp(p, library) || propRadius(p) > 1.25 || p.size[1] < 1) continue;
          if (out.moments!.some((x) => (x.kind === "collide" && x.to === p.id) || x.prop === p.id)) continue;
          const c = sampleSubject(p, t).pos;
          const { off, along } = across(c, cam, ray);
          const r = propRadius(p) + 0.3;
          if (along <= 0.3 || along >= length - 0.3 || Math.abs(off) >= r) continue;
          const sign = Math.abs(off) > 0.02 ? Math.sign(off) : 1;
          const shift = mul([-ray[2], 0, ray[0]], sign * (r - Math.abs(off) + 0.05));
          p.keys = p.keys.map((k) => ({ ...k, pos: vr([k.pos[0] + shift[0], k.pos[1], k.pos[2] + shift[2]]) }));
          moved.add(p.id);
        }
      }
    }
  }
}

const figureScaleOf = (s: SceneSubject) => rigScale(PERSON_RIG, s.size);

/** True when a point is inside the picture at `t`, with a margin (shake ignored). */
function inView(spec: SceneSpec, p: Vec3, t: number, margin = 0.7): boolean {
  const cam = sampleCamera(spec, t);
  const f = unit(sub(cam.target, cam.pos));
  const r = unit([-f[2], 0, f[0]]);
  const u: Vec3 = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
  const d = sub(p, cam.pos);
  const z = d[0] * f[0] + d[1] * f[1] + d[2] * f[2];
  if (z < 0.1) return false;
  const aspect = aspectValue(spec.aspect) ?? 16 / 9;
  const tanV = Math.tan(((verticalFov(cam.lens, aspect) / 2) * Math.PI) / 180) * margin;
  return Math.abs((d[0] * r[0] + d[1] * r[1] + d[2] * r[2]) / z) <= tanV * aspect && Math.abs((d[0] * u[0] + d[1] * u[1] + d[2] * u[2]) / z) <= tanV;
}

/**
 * The operator follows the action. When a blow or a shove carries someone out of the picture (a knockdown, a body on the
 * floor past the edge), the camera pans after them so the two people in the exchange stay in frame. Only the aim changes, from
 * the contact on; the camera itself stays where the scene put it.
 */
function followAction(out: ResolvedScene, library: LayoutLibrary): void {
  if (out.cuts.length || out.camera.keys.some((k) => !Array.isArray(k.target))) return;
  const byId = new Map(out.subjects.map((s) => [s.id, s]));
  const figure = (id: string) => { const s = byId.get(id); return s?.asset && findAsset(s.asset, library)?.rig ? s : undefined; };
  for (const m of out.moments ?? []) {
    const people = [figure(m.from), figure(m.to)].filter((s): s is SceneSubject => !!s);
    if (people.length === 0) continue;
    const end = out.durationSec;
    // A body that went down lies about a metre behind where its keys are: the fall clip carries it backwards.
    const points = (t: number) => people.map((s) => {
      const at = sampleSubject(s, t);
      const down = (s.clips ?? []).some((c) => FALL_CLIPS.has(c.clip) && c.t <= t - 0.4);
      const y = (at.yaw * Math.PI) / 180;
      const back = down ? 1.1 * figureScaleOf(s) : 0;
      return [at.pos[0] - Math.sin(y) * back, down ? 0.3 : Math.max(0.3, at.pos[1] * 0.6), at.pos[2] - Math.cos(y) * back] as Vec3;
    });
    const lost = [m.t + 0.8, m.t + 1.6, end].filter((t) => t <= end).some((t) => points(t).some((p) => !inView(out, p, t)));
    if (!lost) continue;
    const start = sampleCamera(out, m.t);
    const keys = out.camera.keys.filter((k) => k.t <= m.t + 1e-4);
    if (!keys.some((k) => Math.abs(k.t - m.t) < 1e-3)) keys.push({ t: r4(m.t), pos: vr(start.pos), target: vr(start.target), ...(start.lens !== out.camera.lens ? { lens: r4(start.lens) } : {}) });
    const later = out.camera.keys.filter((k) => k.t > m.t + 1e-4);
    const times = [...new Set([r4(Math.min(end, m.t + 1.2)), ...later.map((k) => k.t), r4(end)])].filter((t) => t > m.t + 1e-3).sort((a, b) => a - b);
    for (const t of times) {
      const cam = sampleCamera(out, t);
      const pts = points(t);
      const mid: Vec3 = [pts.reduce((a, p) => a + p[0], 0) / pts.length, pts.reduce((a, p) => a + p[1], 0) / pts.length, pts.reduce((a, p) => a + p[2], 0) / pts.length];
      const target: Vec3 = [cam.target[0] * 0.3 + mid[0] * 0.7, cam.target[1] * 0.5 + mid[1] * 0.5, cam.target[2] * 0.3 + mid[2] * 0.7];
      keys.push({ t, pos: vr(cam.pos), target: vr(target), ...(cam.lens !== out.camera.lens ? { lens: r4(cam.lens) } : {}) });
    }
    out.camera = { ...out.camera, keys: keys.sort((a, b) => a.t - b.t) };
  }
}

/**
 * People speed up and slow down. Keys are reached at constant speed, so a figure that runs to a mark stopped dead in one frame
 * (3.5 m/s to 0) and one that sets off from standing was at full speed at once: the game look. Each move that starts from rest
 * or ends at rest gets a short ramp (longer the faster it goes), written as extra keys, so the walk cycle, the floor checks and
 * everything else that reads the keys stay in step. Keys keep their places and times.
 */
function easePaths(out: ResolvedScene, library: LayoutLibrary): void {
  for (const s of out.subjects) {
    if (!s.asset || !findAsset(s.asset, library)?.rig || s.keys.length < 2) continue;
    const keys = [...s.keys].sort((a, b) => a.t - b.t);
    const next: SceneSubjectKey[] = [];
    const still = (a: SceneSubjectKey, b: SceneSubjectKey) => Math.hypot(b.pos[0] - a.pos[0], b.pos[1] - a.pos[1], b.pos[2] - a.pos[2]) < 0.02;
    for (let i = 0; i < keys.length - 1; i += 1) {
      const a = keys[i]!;
      const b = keys[i + 1]!;
      next.push(a);
      const T = b.t - a.t;
      const L = Math.hypot(b.pos[0] - a.pos[0], b.pos[1] - a.pos[1], b.pos[2] - a.pos[2]);
      if (L < 0.05 || T < 0.2) continue;
      const fromRest = i > 0 ? still(keys[i - 1]!, a) : a.t > 0.05;
      const toRest = i + 2 < keys.length ? still(b, keys[i + 2]!) : b.t < out.durationSec - 0.05;
      const r = Math.min(Math.max(0.12, 0.12 * (L / T)), 0.4, 0.35 * T);
      const ra = fromRest ? r : 0;
      const rd = toRest ? r : 0;
      if (!ra && !rd) continue;
      const vp = L / (T - ra / 2 - rd / 2);
      const at = (tau: number) => (tau < ra ? (0.5 * vp * tau * tau) / ra : tau <= T - rd ? 0.5 * vp * ra + vp * (tau - ra) : L - (0.5 * vp * (T - tau) * (T - tau)) / rd);
      const taus = [...(ra ? [ra / 3, (2 * ra) / 3, ra] : []), ...(rd ? [T - rd, T - (2 * rd) / 3, T - rd / 3] : [])].filter((x, j, all) => x > 1e-3 && x < T - 1e-3 && all.indexOf(x) === j);
      for (const tau of taus) {
        const u = at(tau) / L;
        next.push({ t: r4(a.t + tau), pos: vr([a.pos[0] + (b.pos[0] - a.pos[0]) * u, a.pos[1] + (b.pos[1] - a.pos[1]) * u, a.pos[2] + (b.pos[2] - a.pos[2]) * u]), yaw: r4(a.yaw + (b.yaw - a.yaw) * (tau / T)) });
      }
    }
    next.push(keys[keys.length - 1]!);
    s.keys = next;
  }
}

/** Clips that show being hit. Without a blow near them they are a flinch at nothing. */
const HIT_CLIPS = new Set(["flinch", "hit", "reel", "knocked-back"]);

/**
 * A draft sometimes puts a hit reaction on a figure with no blow anywhere near it, or adds one of its own next to a moment that
 * already plays the reaction. Either reads as a second impact with nothing thrown. Hit reactions are kept only on figures with
 * no moments at all (the scene may want them there on purpose); otherwise only moments play them.
 */
function dropStrayReactions(out: ResolvedScene, library: LayoutLibrary): void {
  for (const s of out.subjects) {
    if (!s.clips?.length || !s.asset || !findAsset(s.asset, library)?.rig) continue;
    const involved = (out.moments ?? []).some((m) => m.to === s.id || (m.kind === "collide" && m.from === s.id));
    if (!involved) continue;
    const kept = s.clips.filter((c) => !HIT_CLIPS.has(c.clip));
    if (kept.length !== s.clips.length) s.clips = kept;
  }
}

/**
 * The camera direction `spiral-in`: starts just behind `from`, over the shoulder, looking at the others, then circles the people
 * while closing in, aimed at the middle of them as they move, and ends close on them. Keys every twelfth of the clip.
 */
function spiralIn(out: ResolvedScene, library: LayoutLibrary): ResolvedScene["camera"] | null {
  const mv = out.camera.move;
  if (!mv || mv.kind !== "spiral-in") return null;
  const people = out.subjects.filter((s) => (mv.around ? mv.around.includes(s.id) : !!(s.asset && findAsset(s.asset, library)?.rig)));
  if (!people.length) return null;
  const from = out.subjects.find((s) => s.id === mv.from) ?? people[0]!;
  const T = out.durationSec;
  const mid = (t: number): Vec3 => {
    const ps = people.map((s) => sampleSubject(s, t).pos);
    return [ps.reduce((n, p) => n + p[0], 0) / ps.length, 0, ps.reduce((n, p) => n + p[2], 0) / ps.length];
  };
  const heightOf = Math.max(...people.map((s) => s.size[1]));
  const spread = (t: number) => Math.max(0.3, ...people.map((s) => dist(sampleSubject(s, t).pos, mid(t))));
  const others = (t: number): Vec3 => {
    const rest = people.filter((s) => s !== from);
    if (!rest.length) return mid(t);
    const ps = rest.map((s) => sampleSubject(s, t).pos);
    return [ps.reduce((n, p) => n + p[0], 0) / ps.length, 0, ps.reduce((n, p) => n + p[2], 0) / ps.length];
  };
  const lens0 = out.camera.lens;
  const lens1 = mv.zoom ?? Math.min(SPIRAL_ZOOM_MAX, lens0 * 1.6);
  const sweep = (mv.turns ?? 0.6) * 2 * Math.PI;
  const aspect = aspectValue(out.aspect) ?? 16 / 9;
  const half = (lens: number) => Math.tan(((verticalFov(lens, aspect) / 2) * Math.PI) / 180);
  // The end frame: waist up on everyone, with the width of the group inside the picture.
  const rEnd = Math.max(1.5, (heightOf * 0.42) / half(lens1), (spread(T) + 0.6) / (half(lens1) * aspect));
  // First a quarter of the clip riding over `from`'s shoulder, looking past them at the others.
  const ots = (t: number): Vec3 => {
    const f = sampleSubject(from, t).pos;
    const back = unit(flat(sub(f, others(t))));
    const side: Vec3 = [back[2], 0, -back[0]];
    return [f[0] + back[0] * 1.6 + side[0] * 0.45, heightOf * 0.98, f[2] + back[2] * 1.6 + side[2] * 0.45];
  };
  const t1 = T * 0.25;
  const c1 = mid(t1);
  // Side on at the contact: if the people circled meet in a moment, the sweep is bent (keeping its direction and roughly its
  // size) so the camera is square to the line between them at that instant, where the contact can be seen.
  const contact = (out.moments ?? []).find((m) => m.t > t1 && people.some((s) => s.id === m.from) && people.some((s) => s.id === m.to));
  const p1 = ots(t1);
  const a1 = Math.atan2(p1[0] - c1[0], p1[2] - c1[2]);
  const r1 = dist(p1, c1);
  let sweepUsed = sweep;
  if (contact) {
    const uc = (contact.t - t1) / (T - t1);
    const ec = uc * uc * (3 - 2 * uc);
    const pa = sampleSubject(out.subjects.find((s) => s.id === contact.from)!, contact.t).pos;
    const pb = sampleSubject(out.subjects.find((s) => s.id === contact.to)!, contact.t).pos;
    const line = Math.atan2(pb[0] - pa[0], pb[2] - pa[2]);
    let best = sweep;
    let bestCost = Infinity;
    for (const side of [Math.PI / 2, -Math.PI / 2]) {
      for (let k = -2; k <= 2; k += 1) {
        const want = line + side + 2 * Math.PI * k;
        const s2 = (want - a1) / Math.max(0.2, ec);
        if (Math.sign(s2) !== Math.sign(sweep) || Math.abs(s2) < 0.25 * Math.PI || Math.abs(s2) > 3 * Math.PI) continue;
        const cost = Math.abs(Math.abs(s2) - Math.abs(sweep));
        if (cost < bestCost) { bestCost = cost; best = s2; }
      }
    }
    sweepUsed = best;
  }
  const keys: SceneCameraKey[] = [];
  for (let i = 0; i <= 12; i += 1) {
    const t = (T * i) / 12;
    if (t <= t1 + 1e-6) {
      keys.push({ t: r4(t), pos: vr(ots(t)), target: vr([others(t)[0], heightOf * 0.75, others(t)[2]]), lens: r4(lens0) });
      continue;
    }
    // Then a spiral round the middle of everyone, from exactly where the shoulder shot left off, closing in as they meet.
    const u = (t - t1) / (T - t1);
    const e = u * u * (3 - 2 * u);
    const c = mid(t);
    const lens = lens0 + (lens1 - lens0) * e;
    const clear = spread(t) + 1.0;
    const r = Math.max(clear, r1 + (rEnd - r1) * e);
    // After the contact the circling settles: at most another 30 degrees, so it ends three-quarter on them, never with one
    // hiding the other.
    let a = a1 + sweepUsed * e;
    if (contact && t > contact.t) {
      const uc = (contact.t - t1) / (T - t1);
      const ac = a1 + sweepUsed * (uc * uc * (3 - 2 * uc));
      const v = (t - contact.t) / Math.max(0.01, T - contact.t);
      a = ac + Math.sign(sweepUsed) * (Math.PI / 6) * (v * (2 - v));
    }
    const o = others(t);
    const look: Vec3 = [o[0] + (c[0] - o[0]) * Math.min(1, e * 2), heightOf * 0.75, o[2] + (c[2] - o[2]) * Math.min(1, e * 2)];
    keys.push({ t: r4(t), pos: vr([c[0] + Math.sin(a) * r, heightOf * (0.98 - 0.15 * e), c[2] + Math.cos(a) * r]), target: vr(look), lens: r4(lens) });
  }
  const { move: _, ...rest } = out.camera;
  return { ...rest, ease: "linear", keys };
}

const SPIRAL_ZOOM_MAX = 60;
