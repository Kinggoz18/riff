import { canonicalJson, hashJson, type IncrementalHash } from "../hash.js";
import type { Json } from "../json.js";
import { isAspectRatio, type AspectRatio } from "../types.js";
import { CLIP_KINDS, clipFor, type ClipKind } from "./clips.js";
import { findAsset, libraryFor, type LayoutLibrary } from "./library.js";
import { RIGS, reachLimbs } from "./rig.js";

/**
 * The scene spec is data, never code. A model (or the person) describes stand-ins and a camera path;
 * a fixed renderer turns it into a layout clip. Every field is validated and bounded here so a bad
 * model answer cannot hang the renderer or smuggle anything into it.
 */
export const SCENE_SPEC_VERSION = 2 as const;
/** Scenes saved before figures and props existed. They still parse, unchanged, so their hashes and frozen clips stay valid. */
export const SCENE_SPEC_V1 = 1 as const;

export const SCENE_LIMITS = {
  /** Riff's own clip cap (Generate). A model or Planner shot may tighten this later, never loosen it. */
  maxDurationSec: 30,
  minDurationSec: 0.5,
  maxSubjects: 8,
  maxSubjectKeys: 24,
  maxCameraKeys: 32,
  maxCuts: 31,
  maxCoord: 200,
  minSize: 0.01,
  maxSize: 50,
  minLens: 10,
  maxLens: 200,
  maxLabel: 40,
  maxNotes: 1000,
  maxClips: 24,
  maxBoneTracks: 16,
  maxBoneKeys: 24,
  maxReachTracks: 8,
  maxReachKeys: 24,
  /** Every copy in every group, plus each other subject, counts toward this. Measured on the software renderer (section 11.9). */
  maxDrawn: 64,
  maxMoments: 32,
  maxMoves: 8,
  maxMoveSec: 12,
} as const;

export const SCENE_SHAPES = ["capsule", "box", "sphere", "cylinder", "plane"] as const;
export type SceneShape = (typeof SCENE_SHAPES)[number];
export type Vec3 = [number, number, number];

export interface SceneSubjectKey { t: number; pos: Vec3; yaw: number }
/** From `t`, play a clip. Walking and running follow the subject's travel speed unless `speed` is given. */
export interface SceneClipKey { t: number; clip: string; speed?: number; loop?: boolean }
/** [bend, twist, side] in degrees added on top of the clip (meanings in rig.ts). `move` (metres) only on hips. */
export interface SceneBoneKey { t: number; rot: Vec3; move?: Vec3 }
export interface SceneBoneTrack { bone: string; keys: SceneBoneKey[] }
export const REACH_PARTS = ["head", "chest", "hips", "feet"] as const;
export type SceneReachTarget = Vec3 | { subject: string; part?: (typeof REACH_PARTS)[number] };
/** Where a hand, foot or the gaze goes. `w` eases it on (1) and off (0). */
export interface SceneReachKey { t: number; to: SceneReachTarget; w?: number }
export interface SceneReachTrack { limb: string; keys: SceneReachKey[] }
export type SceneFacing = "keys" | "travel" | { subject: string };
export const FORMATIONS = ["line", "grid", "ring", "scatter"] as const;
export interface SceneGroup { formation: (typeof FORMATIONS)[number]; count: number; spacing: number; seed: number }
export interface SceneHold { subject: string; hand: "handL" | "handR"; from?: number; to?: number }
/** A move the model or the person made: a library clip changed (mirrored, trimmed, sped up, with bone keys layered on), or keyed from nothing. */
export interface SceneMove {
  name: string;
  rig?: "person" | "four-legged";
  from?: string;
  mirror?: boolean;
  /** Seconds of the source clip to keep, [start, end]. */
  trim?: [number, number];
  speed?: number;
  loop?: boolean;
  /** Length in seconds; required when there is no `from`. */
  period?: number;
  /** Keys in the move's own time, added on top of the source clip. */
  bones?: SceneBoneTrack[];
  kind?: ClipKind;
  verb?: string;
}

export const MOMENT_KINDS = ["strike", "push", "grab", "collide", "pass", "throw", "embrace", "clash"] as const;
export type MomentKind = (typeof MOMENT_KINDS)[number];
export const REACTIONS = ["flinch", "stagger", "knockback", "fall", "block", "dodge", "brace", "none"] as const;
export type Reaction = (typeof REACTIONS)[number];
export const LIMBS = ["handL", "handR", "footL", "footR"] as const;
/**
 * The instant something happens between two subjects: `t` is the contact, never the start of a move. Riff times the move,
 * closes the distance, lands the contact and plays the reaction around it (moments.ts).
 */
export interface SceneMoment {
  t: number;
  kind: MomentKind;
  from: string;
  to: string;
  move?: string;
  limb?: (typeof LIMBS)[number];
  part?: (typeof REACH_PARTS)[number];
  react?: Reaction;
  /** 0 to 1: how hard. Picks the reaction when `react` is left out. */
  force?: number;
  /** When a grab or an embrace lets go, or when a pass or throw arrives. */
  until?: number;
  /** The prop that is passed or thrown. */
  prop?: string;
}

export interface SceneSubject {
  id: string;
  label: string;
  /** How this person looks (age, gender presentation, skin, hair, build, clothes), for their cast picture. Never drawn. */
  look?: string;
  /** Project cast item this stand-in plays, when there is one. */
  castRef?: string;
  /** Without an asset, or when it cannot be drawn, the subject is this plain block. */
  shape: SceneShape;
  size: Vec3;
  color: string;
  keys: SceneSubjectKey[];
  /** Library id (version 2). */
  asset?: string;
  clips?: SceneClipKey[];
  bones?: SceneBoneTrack[];
  reach?: SceneReachTrack[];
  facing?: SceneFacing;
  group?: SceneGroup;
  hold?: SceneHold;
}
/** `lens` on a key overrides the camera lens from that moment (a dolly zoom animates it). */
export interface SceneCameraKey { t: number; pos: Vec3; target: Vec3 | { subject: string }; lens?: number }
/** Hand-held wobble. The renderer derives it from the seed, so the same spec gives the same frames. */
export interface SceneShake { amount: number; seed: number }
/**
 * A camera direction Riff turns into keys, the way moments turn into moves. `spiral-in` starts behind `from` (or the first
 * person), circles the people in `around` (default: everyone) while closing in on them, following them as they move, and ends
 * close on them; `turns` is how far round it goes (0.25 to 1.5), `zoom` an end lens in millimetres.
 */
export interface SceneCameraMove { kind: "spiral-in"; from?: string; around?: string[]; turns?: number; zoom?: number }
export interface SceneSpec {
  version: typeof SCENE_SPEC_VERSION | typeof SCENE_SPEC_V1;
  /** Library version the asset ids come from. Version 2 only; part of the hash. */
  library?: string;
  aspect: AspectRatio;
  fps: 24;
  durationSec: number;
  subjects: SceneSubject[];
  camera: { lens: number; keys: SceneCameraKey[]; ease: "linear" | "smooth"; shake?: SceneShake; move?: SceneCameraMove };
  /** Seconds where the picture cuts to the next camera key. Strictly inside the clip, increasing. */
  cuts: number[];
  /** Plain words for the prompt: what the stand-ins stand for. */
  notes: string;
  /** Version 2: contacts between subjects, solved into moves, spacing and reactions. */
  moments?: SceneMoment[];
  /** Version 2: the scene's own moves, usable by name like library clips. */
  moves?: SceneMove[];
  /** How people are drawn in the layout clip. Absent means the model's own choice (its playbook). Part of the hash. */
  standIn?: SceneStandIn;
}

/** How a layout clip draws people: a jointed figure or a plain pin. */
export const SCENE_STAND_INS = ["figure", "pin"] as const;
export type SceneStandIn = (typeof SCENE_STAND_INS)[number];

export type SceneParse = { ok: true; spec: SceneSpec } | { ok: false; errors: string[] };

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => !!v && typeof v === "object" && !Array.isArray(v);
/** Millimetre-level rounding so float noise never changes a hash. */
const round = (n: number) => Math.round(n * 10000) / 10000;

const ID = /^[a-z0-9][a-z0-9-]{0,23}$/;
/** Longest look line for a person in a scene. */
export const SCENE_LOOK_MAX = 160;
const V2_SUBJECT_FIELDS = ["asset", "clips", "bones", "reach", "facing", "group", "hold"] as const;
const CAST_REF = /^[A-Za-z0-9_-]{1,64}$/;
const COLOR = /^#[0-9a-fA-F]{6}$/;
const LABEL = /^[\p{L}\p{N}][\p{L}\p{N} .,'\-]*$/u;
/** Free text may be any plain sentence but never markup, braces, template syntax, a URL or a script scheme. */
const UNSAFE_TEXT = /[<>{}\\`]|\$\(|:\/\/|javascript:|data:/i;

/** Checks a scene against the library its `library` field names (or the one given). */
export function parseSceneSpec(raw: unknown, given?: LayoutLibrary): SceneParse {
  const library = given ?? libraryFor(isRec(raw) && raw.version === SCENE_SPEC_VERSION && typeof raw.library === "string" ? raw.library : undefined);
  const errors: string[] = [];
  const err = (path: string, msg: string) => { errors.push(`${path}: ${msg}`); };

  const only = (path: string, rec: Rec, keys: readonly string[]) => {
    for (const k of Object.keys(rec)) if (!keys.includes(k)) err(`${path}${path ? "." : ""}${k}`, "is not a known field");
  };
  const num = (path: string, v: unknown, min: number, max: number): number => {
    if (typeof v !== "number" || !Number.isFinite(v)) { err(path, "must be a number"); return 0; }
    if (v < min || v > max) { err(path, `must be between ${min} and ${max}`); return 0; }
    return round(v);
  };
  const vec = (path: string, v: unknown, min: number, max: number): Vec3 => {
    if (!Array.isArray(v) || v.length !== 3) { err(path, "must be three numbers"); return [0, 0, 0]; }
    return [num(`${path}[0]`, v[0], min, max), num(`${path}[1]`, v[1], min, max), num(`${path}[2]`, v[2], min, max)];
  };
  /** A styling number (an angle, a weight, a speed, a lens, a time just past the end): one past its bound is pulled back to it, never rejected. Angles wrap. */
  const soft = (path: string, v: unknown, min: number, max: number, wrap = false): number => {
    if (typeof v !== "number" || !Number.isFinite(v)) { err(path, "must be a number"); return 0; }
    let n = v;
    if (wrap && (n < min || n > max)) { const span = max - min; n = ((((n - min) % span) + span) % span) + min; }
    return round(Math.min(max, Math.max(min, n)));
  };
  const softVec = (path: string, v: unknown, min: number, max: number, wrap = false): Vec3 => {
    if (!Array.isArray(v) || v.length !== 3) { err(path, "must be three numbers"); return [0, 0, 0]; }
    return [soft(`${path}[0]`, v[0], min, max, wrap), soft(`${path}[1]`, v[1], min, max, wrap), soft(`${path}[2]`, v[2], min, max, wrap)];
  };
  /** A bounded offset: an answer a little past the bound is pulled back to it rather than throwing the whole scene away. */
  const clampVec = (path: string, v: unknown, min: number, max: number): Vec3 => {
    if (!Array.isArray(v) || v.length !== 3 || !v.every((x) => typeof x === "number" && Number.isFinite(x))) { err(path, "must be three numbers"); return [0, 0, 0]; }
    return [round(Math.min(max, Math.max(min, v[0]))), round(Math.min(max, Math.max(min, v[1]))), round(Math.min(max, Math.max(min, v[2])))];
  };
  const text = (path: string, v: unknown, max: number, label: boolean): string => {
    if (typeof v !== "string") { err(path, "must be text"); return ""; }
    const s = v.trim();
    if (label ? !s || s.length > max || !LABEL.test(s) : s.length > max) { err(path, label ? `must be 1 to ${max} plain characters` : `must be at most ${max} characters`); return ""; }
    if (UNSAFE_TEXT.test(s)) { err(path, "must be plain words, with no markup, code or links"); return ""; }
    return s;
  };

  /** Times in order, within the clip. */
  const times = <K extends { t: number }>(path: string, list: unknown, max: number, dur: number, read: (kp: string, k: Rec, t: number) => K | null): K[] => {
    const out: K[] = [];
    if (!Array.isArray(list) || list.length === 0) { err(path, "needs at least one key"); return out; }
    if (list.length > max) { err(path, `at most ${max} keys`); return out; }
    let prev = -1;
    list.forEach((k, j) => {
      const kp = `${path}[${j}]`;
      if (!isRec(k)) { err(kp, "must be an object"); return; }
      const t = num(`${kp}.t`, k.t, 0, dur);
      if (j > 0 && t <= prev) err(`${kp}.t`, "must be later than the key before");
      prev = t;
      const key = read(kp, k, t);
      if (key) out.push(key);
    });
    return out;
  };
  const subjectRef = (path: string, v: unknown): string => { if (typeof v !== "string" || !ID.test(v)) { err(path, "must be a stand-in id"); return ""; } return v; };
  const reachTarget = (path: string, v: unknown): SceneReachTarget => {
    if (isRec(v)) {
      only(path, v, ["subject", "part"]);
      const part = v.part === undefined ? undefined : REACH_PARTS.find((x) => x === v.part);
      if (v.part !== undefined && !part) err(`${path}.part`, `must be one of ${REACH_PARTS.join(", ")}`);
      return { subject: subjectRef(`${path}.subject`, v.subject), ...(part ? { part } : {}) };
    }
    return vec(path, v, -SCENE_LIMITS.maxCoord, SCENE_LIMITS.maxCoord);
  };
  /** A clip name a figure can play: the library's, one of the scene's own moves for the same rig, or `auto` (back to its own walk and stand). */
  const knownClip = (rig: "person" | "four-legged", name: string) => name === "auto" || !!clipFor(rig, name, library) || moveRig.get(name) === rig;
  const boneTracks = (path: string, list: unknown, rigId: "person" | "four-legged", dur: number): SceneBoneTrack[] => {
    const rigDef = RIGS[rigId];
    const out: SceneBoneTrack[] = [];
    if (!Array.isArray(list) || list.length > SCENE_LIMITS.maxBoneTracks) { err(path, `must be a list of at most ${SCENE_LIMITS.maxBoneTracks} bones`); return out; }
    const seen = new Set<string>();
    list.forEach((track, i) => {
      const tp = `${path}[${i}]`;
      if (!isRec(track)) { err(tp, "must be an object"); return; }
      only(tp, track, ["bone", "keys"]);
      const bone = typeof track.bone === "string" ? track.bone : "";
      if (!rigDef.bones.some((x) => x.name === bone)) { err(`${tp}.bone`, `"${bone.slice(0, 30)}" is not a bone of this figure`); return; }
      if (seen.has(bone)) err(`${tp}.bone`, `"${bone}" is used twice`);
      seen.add(bone);
      const keys = times(`${tp}.keys`, track.keys, SCENE_LIMITS.maxBoneKeys, dur, (kp, k, t) => {
        only(kp, k, bone === "hips" ? ["t", "rot", "move"] : ["t", "rot"]);
        const rot = softVec(`${kp}.rot`, k.rot, -180, 180, true);
        const move = k.move === undefined ? undefined : clampVec(`${kp}.move`, k.move, -1, 1);
        return { t, rot, ...(move ? { move } : {}) };
      });
      out.push({ bone, keys });
    });
    return out;
  };
  const MOVE_NAME = /^[a-z][a-z0-9-]{1,23}$/;
  const parseMove = (mp: string, m: unknown): SceneMove | null => {
    if (!isRec(m)) { err(mp, "must be an object"); return null; }
    only(mp, m, ["name", "rig", "from", "mirror", "trim", "speed", "loop", "period", "bones", "kind", "verb"]);
    const rigId = m.rig === undefined ? "person" : m.rig === "person" || m.rig === "four-legged" ? m.rig : (err(`${mp}.rig`, "must be person or four-legged"), "person");
    const name = typeof m.name === "string" && MOVE_NAME.test(m.name) ? m.name : (err(`${mp}.name`, "must be a short lowercase name with dashes"), "");
    if (name && (name === "auto" || clipFor(rigId, name, library))) err(`${mp}.name`, `"${name}" is already a library clip; give the move its own name`);
    if (name && moveRig.has(name)) err(`${mp}.name`, `"${name}" is used twice`);
    const base = m.from === undefined ? undefined : typeof m.from === "string" ? clipFor(rigId, m.from, library) : undefined;
    if (m.from !== undefined && !base) err(`${mp}.from`, `"${String(m.from).slice(0, 30)}" is not a library clip for this figure`);
    const speed = m.speed === undefined ? undefined : soft(`${mp}.speed`, m.speed, 0.25, 4);
    let trim: [number, number] | undefined;
    if (m.trim !== undefined) {
      if (!base) err(`${mp}.trim`, "needs from");
      const v = Array.isArray(m.trim) && m.trim.length === 2 ? m.trim : (err(`${mp}.trim`, "must be [start, end] seconds"), [0, 0]);
      const a = num(`${mp}.trim[0]`, v[0], 0, base?.period ?? SCENE_LIMITS.maxMoveSec);
      const b = num(`${mp}.trim[1]`, v[1], 0, base?.period ?? SCENE_LIMITS.maxMoveSec);
      if (b < a + 0.1) err(`${mp}.trim`, "must keep at least 0.1 s");
      trim = [a, b];
    }
    const period = m.period === undefined ? undefined : num(`${mp}.period`, m.period, 0.2, SCENE_LIMITS.maxMoveSec);
    if (!base && period === undefined) err(`${mp}.period`, "is required for a move with no from");
    const length = period ?? (trim ? trim[1] - trim[0] : base?.period ?? 1) / (speed ?? 1);
    const bones = m.bones === undefined ? undefined : boneTracks(`${mp}.bones`, m.bones, rigId, length);
    if (!base && !bones?.length) err(`${mp}.bones`, "a move with no from needs bone keys");
    if (m.mirror !== undefined && typeof m.mirror !== "boolean") err(`${mp}.mirror`, "must be true or false");
    if (m.loop !== undefined && typeof m.loop !== "boolean") err(`${mp}.loop`, "must be true or false");
    const kind = m.kind === undefined ? undefined : CLIP_KINDS.find((k) => k === m.kind) ?? (err(`${mp}.kind`, `must be one of ${CLIP_KINDS.join(", ")}`), undefined);
    const verb = m.verb === undefined ? undefined : text(`${mp}.verb`, m.verb, 30, true);
    if (!name) return null;
    return {
      name, ...(rigId !== "person" ? { rig: rigId } : {}), ...(base ? { from: base.name } : {}), ...(m.mirror === true ? { mirror: true } : {}), ...(trim ? { trim } : {}),
      ...(speed !== undefined ? { speed } : {}), ...(typeof m.loop === "boolean" ? { loop: m.loop } : {}), ...(period !== undefined ? { period } : {}),
      ...(bones?.length ? { bones } : {}), ...(kind ? { kind } : {}), ...(verb ? { verb } : {}),
    };
  };
  const parseMoment = (mp: string, m: unknown, list: SceneSubject[], dur: number): SceneMoment | null => {
    if (!isRec(m)) { err(mp, "must be an object"); return null; }
    only(mp, m, ["t", "kind", "from", "to", "move", "limb", "part", "react", "force", "until", "prop"]);
    const t = num(`${mp}.t`, m.t, 0, dur);
    const kind = MOMENT_KINDS.find((k) => k === m.kind);
    if (!kind) { err(`${mp}.kind`, `must be one of ${MOMENT_KINDS.join(", ")}`); return null; }
    const byId = new Map(list.map((x) => [x.id, x]));
    const figure = (path: string, v: unknown, need: boolean) => {
      const x = typeof v === "string" ? byId.get(v) : undefined;
      const rig = x?.asset ? findAsset(x.asset, library)?.rig : undefined;
      if (!x) err(path, `"${String(v).slice(0, 30)}" is not a stand-in in this scene`);
      else if (need && rig !== "person") err(path, `${x.label} must be a person figure for a ${kind}`);
      else if (x.group) err(path, `${x.label} is a group; moments are between single subjects`);
      return x;
    };
    const from = figure(`${mp}.from`, m.from, kind !== "collide");
    const to = figure(`${mp}.to`, m.to, kind === "pass" || kind === "embrace" || kind === "clash");
    if (from && to && from.id === to.id) err(`${mp}.to`, "must be another stand-in");
    const move = m.move === undefined ? undefined : typeof m.move === "string" && knownClip("person", m.move) ? m.move : (err(`${mp}.move`, `"${String(m.move).slice(0, 30)}" is not a clip or move`), undefined);
    const limb = m.limb === undefined ? undefined : LIMBS.find((l) => l === m.limb) ?? (err(`${mp}.limb`, `must be one of ${LIMBS.join(", ")}`), undefined);
    const part = m.part === undefined ? undefined : REACH_PARTS.find((x) => x === m.part) ?? (err(`${mp}.part`, `must be one of ${REACH_PARTS.join(", ")}`), undefined);
    const react = m.react === undefined ? undefined : REACTIONS.find((x) => x === m.react) ?? (err(`${mp}.react`, `must be one of ${REACTIONS.join(", ")}`), undefined);
    const force = m.force === undefined ? undefined : soft(`${mp}.force`, m.force, 0, 1);
    const needsUntil = kind === "grab" || kind === "pass" || kind === "throw" || kind === "embrace";
    // `until` only means something on a hold (grab, pass, throw). On any other moment it is dropped, never a reason to refuse the scene.
    const until = m.until === undefined || !needsUntil ? undefined : num(`${mp}.until`, m.until, 0, dur);
    if (until !== undefined && until <= t) err(`${mp}.until`, "must be later than t");
    let prop: string | undefined;
    if (kind === "pass" || kind === "throw") {
      const x = typeof m.prop === "string" ? byId.get(m.prop) : undefined;
      if (!x || (x.asset && findAsset(x.asset, library)?.rig) || x.group) err(`${mp}.prop`, "must be a single prop in this scene");
      else prop = x.id;
    } else if (m.prop !== undefined) err(`${mp}.prop`, "is only for pass and throw");
    if (!from || !to) return null;
    return {
      t, kind, from: from.id, to: to.id, ...(move ? { move } : {}), ...(limb ? { limb } : {}), ...(part ? { part } : {}), ...(react ? { react } : {}),
      ...(force !== undefined ? { force } : {}), ...(until !== undefined ? { until } : {}), ...(prop ? { prop } : {}),
    };
  };
  /** Version 2 fields: what the subject is, how it moves and what it holds. Names are checked against the library and its rig. */
  const motion = (p: string, s: Rec, dur: number): Partial<SceneSubject> => {
    const out: Partial<SceneSubject> = {};
    const asset = s.asset === undefined ? undefined : typeof s.asset === "string" ? findAsset(s.asset, library) : undefined;
    if (s.asset !== undefined && !asset) err(`${p}.asset`, `"${String(s.asset).slice(0, 40)}" is not in the library; use an id from it or leave asset out`);
    if (asset) out.asset = asset.id;
    const rig = asset?.rig ? RIGS[asset.rig] : undefined;
    const needsRig = (field: string) => { if (!rig) err(`${p}.${field}`, "only figures (person, dog, cat, horse) take clips, bones and reach"); return !!rig; };
    if (s.clips !== undefined && needsRig("clips")) {
      out.clips = times(`${p}.clips`, s.clips, SCENE_LIMITS.maxClips, dur, (kp, k, t) => {
        only(kp, k, ["t", "clip", "speed", "loop"]);
        const name = typeof k.clip === "string" ? k.clip : "";
        if (!knownClip(rig!.id, name)) { err(`${kp}.clip`, `"${name.slice(0, 30)}" is not a clip or move for this figure`); return null; }
        const speed = k.speed === undefined ? undefined : soft(`${kp}.speed`, k.speed, 0.1, 4);
        if (k.loop !== undefined && typeof k.loop !== "boolean") err(`${kp}.loop`, "must be true or false");
        return { t, clip: name, ...(speed !== undefined ? { speed } : {}), ...(typeof k.loop === "boolean" ? { loop: k.loop } : {}) };
      });
    }
    if (s.bones !== undefined && needsRig("bones")) out.bones = boneTracks(`${p}.bones`, s.bones, rig!.id, dur);
    if (s.reach !== undefined && needsRig("reach")) {
      if (!Array.isArray(s.reach) || s.reach.length > SCENE_LIMITS.maxReachTracks) err(`${p}.reach`, `must be a list of at most ${SCENE_LIMITS.maxReachTracks} tracks`);
      else {
        const seen = new Set<string>();
        const limbs = reachLimbs(rig!);
        out.reach = [];
        s.reach.forEach((track, i) => {
          const tp = `${p}.reach[${i}]`;
          if (!isRec(track)) { err(tp, "must be an object"); return; }
          only(tp, track, ["limb", "keys"]);
          const limb = typeof track.limb === "string" ? track.limb : "";
          if (!limbs.includes(limb)) { err(`${tp}.limb`, `must be one of ${limbs.join(", ")}`); return; }
          if (seen.has(limb)) err(`${tp}.limb`, `"${limb}" is used twice`);
          seen.add(limb);
          const keys = times(`${tp}.keys`, track.keys, SCENE_LIMITS.maxReachKeys, dur, (kp, k, t) => {
            only(kp, k, ["t", "to", "w"]);
            const w = k.w === undefined ? undefined : soft(`${kp}.w`, k.w, 0, 1);
            return { t, to: reachTarget(`${kp}.to`, k.to), ...(w !== undefined ? { w } : {}) };
          });
          out.reach!.push({ limb, keys });
        });
      }
    }
    if (s.facing !== undefined) {
      if (s.facing === "keys" || s.facing === "travel") out.facing = s.facing;
      else if (isRec(s.facing)) { only(`${p}.facing`, s.facing, ["subject"]); out.facing = { subject: subjectRef(`${p}.facing.subject`, s.facing.subject) }; }
      else err(`${p}.facing`, 'must be "keys", "travel" or {"subject": id}');
    }
    if (s.group !== undefined) {
      if (!isRec(s.group)) err(`${p}.group`, "must be an object");
      else {
        only(`${p}.group`, s.group, ["formation", "count", "spacing", "seed"]);
        const formation = FORMATIONS.find((x) => x === (s.group as Rec).formation);
        if (!formation) err(`${p}.group.formation`, `must be one of ${FORMATIONS.join(", ")}`);
        const count = (s.group as Rec).count;
        if (typeof count !== "number" || !Number.isInteger(count) || count < 2 || count > SCENE_LIMITS.maxDrawn) err(`${p}.group.count`, `must be a whole number from 2 to ${SCENE_LIMITS.maxDrawn}`);
        const seed = (s.group as Rec).seed;
        if (typeof seed !== "number" || !Number.isInteger(seed) || seed < 0 || seed > 2147483647) err(`${p}.group.seed`, "must be a whole number from 0 to 2147483647");
        const spacing = num(`${p}.group.spacing`, (s.group as Rec).spacing, 0.3, 20);
        if (formation && typeof count === "number" && Number.isInteger(count) && typeof seed === "number" && Number.isInteger(seed)) out.group = { formation, count, spacing, seed };
      }
    }
    if (s.hold !== undefined) {
      if (!isRec(s.hold)) err(`${p}.hold`, "must be an object");
      else {
        only(`${p}.hold`, s.hold, ["subject", "hand", "from", "to"]);
        if (rig) err(`${p}.hold`, "only props can be held");
        const hand = s.hold.hand === "handL" || s.hold.hand === "handR" ? s.hold.hand : (err(`${p}.hold.hand`, "must be handL or handR"), "handR" as const);
        const from = s.hold.from === undefined ? undefined : num(`${p}.hold.from`, s.hold.from, 0, dur);
        const to = s.hold.to === undefined ? undefined : num(`${p}.hold.to`, s.hold.to, 0, dur);
        if (from !== undefined && to !== undefined && to <= from) err(`${p}.hold.to`, "must be later than from");
        out.hold = { subject: subjectRef(`${p}.hold.subject`, s.hold.subject), hand, ...(from !== undefined ? { from } : {}), ...(to !== undefined ? { to } : {}) };
      }
    }
    return out;
  };
  /** Ids a subject points at must exist; a holder must be a single figure; nothing is held twice over. */
  const links = (list: SceneSubject[]) => {
    const byId = new Map(list.map((x) => [x.id, x]));
    const isPerson = (x: SceneSubject | undefined) => !!x?.asset && findAsset(x.asset, library)?.rig === "person";
    let drawn = 0;
    list.forEach((s, i) => {
      const p = `subjects[${i}]`;
      drawn += s.group?.count ?? 1;
      if (typeof s.facing === "object" && (!byId.has(s.facing.subject) || s.facing.subject === s.id)) err(`${p}.facing.subject`, `"${s.facing.subject}" is not another stand-in in this scene`);
      for (const track of s.reach ?? []) for (const [j, k] of track.keys.entries()) if (!Array.isArray(k.to) && (!byId.has(k.to.subject) || k.to.subject === s.id)) err(`${p}.reach.${track.limb}[${j}].to.subject`, `"${k.to.subject}" is not another stand-in in this scene`);
      if (s.hold) {
        const holder = byId.get(s.hold.subject);
        if (!holder || holder.id === s.id || !isPerson(holder)) err(`${p}.hold.subject`, `"${s.hold.subject}" must be a person figure in this scene`);
        else if (holder.group || holder.hold) err(`${p}.hold.subject`, "a group cannot hold a prop");
        if (s.group) err(`${p}.group`, "a held prop cannot be a group");
      }
    });
    if (drawn > SCENE_LIMITS.maxDrawn) err("subjects", `draws ${drawn} figures and props; at most ${SCENE_LIMITS.maxDrawn}`);
  };

  if (!isRec(raw)) return { ok: false, errors: ["spec: must be an object"] };
  const v2 = raw.version === SCENE_SPEC_VERSION;
  only("", raw, v2 ? ["version", "library", "aspect", "fps", "durationSec", "subjects", "camera", "cuts", "notes", "moments", "moves", "standIn"] : ["version", "aspect", "fps", "durationSec", "subjects", "camera", "cuts", "notes", "standIn"]);
  if (raw.version !== SCENE_SPEC_VERSION && raw.version !== SCENE_SPEC_V1) err("version", `must be ${SCENE_SPEC_VERSION}`);
  if (v2 && raw.library !== library.version) err("library", `must be "${library.version}"`);
  if (!isAspectRatio(raw.aspect)) err("aspect", "is not a supported aspect ratio");
  if (raw.fps !== 24) err("fps", "must be 24");
  const durationSec = num("durationSec", raw.durationSec, SCENE_LIMITS.minDurationSec, SCENE_LIMITS.maxDurationSec);

  const moveRig = new Map<string, "person" | "four-legged">();
  const moves: SceneMove[] = [];
  if (v2 && raw.moves !== undefined) {
    if (!Array.isArray(raw.moves) || raw.moves.length > SCENE_LIMITS.maxMoves) err("moves", `must be a list of at most ${SCENE_LIMITS.maxMoves} moves`);
    else raw.moves.forEach((m, i) => { const move = parseMove(`moves[${i}]`, m); if (move) { moves.push(move); moveRig.set(move.name, move.rig ?? "person"); } });
  }
  const subjects: SceneSubject[] = [];
  if (!Array.isArray(raw.subjects) || raw.subjects.length === 0) err("subjects", "needs at least one stand-in");
  else if (raw.subjects.length > SCENE_LIMITS.maxSubjects) err("subjects", `at most ${SCENE_LIMITS.maxSubjects} stand-ins`);
  else {
    const seen = new Set<string>();
    raw.subjects.forEach((s, i) => {
      const p = `subjects[${i}]`;
      if (!isRec(s)) { err(p, "must be an object"); return; }
      only(p, s, v2 ? ["id", "label", "look", "castRef", "shape", "size", "color", "keys", ...V2_SUBJECT_FIELDS] : ["id", "label", "look", "castRef", "shape", "size", "color", "keys"]);
      const id = typeof s.id === "string" && ID.test(s.id) ? s.id : (err(`${p}.id`, "must be a short lowercase id"), "");
      if (id && seen.has(id)) err(`${p}.id`, `"${id}" is used twice`);
      seen.add(id);
      const label = text(`${p}.label`, s.label, SCENE_LIMITS.maxLabel, true);
      const look = s.look === undefined || s.look === "" ? "" : text(`${p}.look`, s.look, SCENE_LOOK_MAX, false);
      const shape = SCENE_SHAPES.find((x) => x === s.shape);
      if (!shape) err(`${p}.shape`, `must be one of ${SCENE_SHAPES.join(", ")}`);
      const castRef = s.castRef === undefined ? undefined : typeof s.castRef === "string" && CAST_REF.test(s.castRef) ? s.castRef : (err(`${p}.castRef`, "is not a valid cast id"), undefined);
      const size = vec(`${p}.size`, s.size, SCENE_LIMITS.minSize, SCENE_LIMITS.maxSize);
      const color = typeof s.color === "string" && COLOR.test(s.color) ? s.color.toLowerCase() : (err(`${p}.color`, "must be a #rrggbb colour"), "#cccccc");
      const keys: SceneSubjectKey[] = [];
      if (!Array.isArray(s.keys) || s.keys.length === 0) err(`${p}.keys`, "needs at least one key");
      else if (s.keys.length > SCENE_LIMITS.maxSubjectKeys) err(`${p}.keys`, `at most ${SCENE_LIMITS.maxSubjectKeys} keys`);
      else {
        let prev = -1;
        s.keys.forEach((k, j) => {
          const kp = `${p}.keys[${j}]`;
          if (!isRec(k)) { err(kp, "must be an object"); return; }
          only(kp, k, ["t", "pos", "yaw"]);
          const t = num(`${kp}.t`, k.t, 0, durationSec || SCENE_LIMITS.maxDurationSec);
          if (j > 0 && t <= prev) err(`${kp}.t`, "must be later than the key before");
          prev = t;
          keys.push({ t, pos: vec(`${kp}.pos`, k.pos, -SCENE_LIMITS.maxCoord, SCENE_LIMITS.maxCoord), yaw: soft(`${kp}.yaw`, k.yaw, -360, 360, true) });
        });
      }
      subjects.push({ id, label, ...(look ? { look } : {}), ...(castRef ? { castRef } : {}), shape: shape ?? "box", size, color, keys, ...(v2 ? motion(p, s, durationSec || SCENE_LIMITS.maxDurationSec) : {}) });
    });
    if (v2) links(subjects);
  }

  const ids = new Set(subjects.map((s) => s.id));
  const camera: SceneSpec["camera"] = { lens: 35, keys: [], ease: "smooth" };
  if (!isRec(raw.camera)) err("camera", "must be an object");
  else {
    only("camera", raw.camera, ["lens", "keys", "ease", "shake", "move"]);
    if (raw.camera.move !== undefined) {
      const mv = raw.camera.move;
      if (!isRec(mv)) err("camera.move", "must be an object");
      else {
        only("camera.move", mv, ["kind", "from", "around", "turns", "zoom"]);
        if (mv.kind !== "spiral-in") err("camera.move.kind", "must be spiral-in");
        const from = mv.from === undefined ? undefined : typeof mv.from === "string" && ids.has(mv.from) ? mv.from : (err("camera.move.from", "must be a stand-in in this scene"), undefined);
        const around = mv.around === undefined ? undefined : Array.isArray(mv.around) && mv.around.length > 0 && mv.around.every((x) => typeof x === "string" && ids.has(x)) ? (mv.around as string[]).slice(0, SCENE_LIMITS.maxSubjects) : (err("camera.move.around", "must list stand-ins in this scene"), undefined);
        const turns = mv.turns === undefined ? undefined : soft("camera.move.turns", mv.turns, 0.25, 1.5);
        const zoom = mv.zoom === undefined ? undefined : soft("camera.move.zoom", mv.zoom, SCENE_LIMITS.minLens, SCENE_LIMITS.maxLens);
        if (mv.kind === "spiral-in") camera.move = { kind: "spiral-in", ...(from ? { from } : {}), ...(around ? { around } : {}), ...(turns !== undefined ? { turns } : {}), ...(zoom !== undefined ? { zoom } : {}) };
      }
    }
    if (raw.camera.shake !== undefined) {
      if (!isRec(raw.camera.shake)) err("camera.shake", "must be an object");
      else {
        only("camera.shake", raw.camera.shake, ["amount", "seed"]);
        const seed = raw.camera.shake.seed;
        if (typeof seed !== "number" || !Number.isInteger(seed) || seed < 0 || seed > 2147483647) err("camera.shake.seed", "must be a whole number from 0 to 2147483647");
        camera.shake = { amount: soft("camera.shake.amount", raw.camera.shake.amount, 0, 1), seed: typeof seed === "number" && Number.isInteger(seed) ? seed : 0 };
      }
    }
    camera.lens = soft("camera.lens", raw.camera.lens, SCENE_LIMITS.minLens, SCENE_LIMITS.maxLens);
    if (raw.camera.ease === "linear" || raw.camera.ease === "smooth") camera.ease = raw.camera.ease;
    else err("camera.ease", "must be linear or smooth");
    const ck = raw.camera.keys;
    if (!Array.isArray(ck) || ck.length === 0) err("camera.keys", "needs at least one key");
    else if (ck.length > SCENE_LIMITS.maxCameraKeys) err("camera.keys", `at most ${SCENE_LIMITS.maxCameraKeys} keys`);
    else {
      let prev = -1;
      ck.forEach((k, j) => {
        const kp = `camera.keys[${j}]`;
        if (!isRec(k)) { err(kp, "must be an object"); return; }
        only(kp, k, ["t", "pos", "target", "lens"]);
        const keyLens = k.lens === undefined ? undefined : soft(`${kp}.lens`, k.lens, SCENE_LIMITS.minLens, SCENE_LIMITS.maxLens);
        const t = num(`${kp}.t`, k.t, 0, durationSec || SCENE_LIMITS.maxDurationSec);
        if (j > 0 && t <= prev) err(`${kp}.t`, "must be later than the key before");
        prev = t;
        let target: SceneCameraKey["target"] = [0, 0, 0];
        if (isRec(k.target)) {
          only(`${kp}.target`, k.target, ["subject"]);
          const sid = typeof k.target.subject === "string" ? k.target.subject : "";
          if (!ids.has(sid)) err(`${kp}.target.subject`, `"${sid}" is not a stand-in in this scene`);
          target = { subject: sid };
        } else target = vec(`${kp}.target`, k.target, -SCENE_LIMITS.maxCoord, SCENE_LIMITS.maxCoord);
        camera.keys.push({ t, pos: vec(`${kp}.pos`, k.pos, -SCENE_LIMITS.maxCoord, SCENE_LIMITS.maxCoord), target, ...(keyLens !== undefined ? { lens: keyLens } : {}) });
      });
    }
  }

  const cuts: number[] = [];
  if (!Array.isArray(raw.cuts)) err("cuts", "must be a list");
  else if (raw.cuts.length > SCENE_LIMITS.maxCuts) err("cuts", `at most ${SCENE_LIMITS.maxCuts} cuts`);
  else {
    let prev = 0;
    raw.cuts.forEach((c, i) => {
      const t = num(`cuts[${i}]`, c, 0, durationSec || SCENE_LIMITS.maxDurationSec);
      if (t <= prev) err(`cuts[${i}]`, "must be after 0 and later than the cut before");
      else if (durationSec && t >= durationSec) err(`cuts[${i}]`, "must be before the end of the clip");
      prev = t;
      cuts.push(t);
    });
  }

  const notes = raw.notes === undefined ? "" : text("notes", raw.notes, SCENE_LIMITS.maxNotes, false);

  const moments: SceneMoment[] = [];
  if (v2 && raw.moments !== undefined) {
    if (!Array.isArray(raw.moments) || raw.moments.length > SCENE_LIMITS.maxMoments) err("moments", `must be a list of at most ${SCENE_LIMITS.maxMoments} moments`);
    else {
      let prev = 0;
      raw.moments.forEach((m, i) => {
        const mp = `moments[${i}]`;
        const moment = parseMoment(mp, m, subjects, durationSec || SCENE_LIMITS.maxDurationSec);
        if (!moment) return;
        if (moment.t < prev) err(`${mp}.t`, "moments must be in time order");
        prev = moment.t;
        moments.push(moment);
      });
    }
  }

  // "hybrid" was removed: its falls were as stiff as figures. A scene saved with it opens as pins.
  const givenStandIn = raw.standIn === "hybrid" ? "pin" : raw.standIn;
  const standIn = givenStandIn === undefined ? undefined : (SCENE_STAND_INS as readonly unknown[]).includes(givenStandIn) ? (givenStandIn as SceneStandIn) : null;
  if (standIn === null) err("standIn", `must be one of ${SCENE_STAND_INS.join(", ")}`);
  if (errors.length > 0 || !isAspectRatio(raw.aspect)) return { ok: false, errors };
  const head = v2 ? { version: SCENE_SPEC_VERSION, library: library.version } : { version: SCENE_SPEC_V1 };
  return { ok: true, spec: { ...head, aspect: raw.aspect, fps: 24, durationSec, subjects, camera, cuts, notes, ...(moments.length ? { moments } : {}), ...(moves.length ? { moves } : {}), ...(standIn ? { standIn } : {}) } };
}

/** The same spec always gives the same string. Used for hashes and golden renders. */
export function canonicalSceneSpec(spec: SceneSpec): string {
  return canonicalJson(JSON.parse(JSON.stringify(spec)) as Json);
}

export function hashSceneSpec(spec: SceneSpec, hash: IncrementalHash): string {
  return hashJson(JSON.parse(JSON.stringify(spec)) as Json, hash);
}

