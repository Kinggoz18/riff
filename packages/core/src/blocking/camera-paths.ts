import { CAMERA_PRESETS } from "../cameras/presets.js";
import type { ShotSpec, ShotType } from "../harness/spec.js";
import { LATEST_LIBRARY, fallbackFor, findAsset, matchAsset } from "./library.js";
import { SCENE_LIMITS, SCENE_SPEC_VERSION, type SceneCameraKey, type SceneSpec, type SceneSubject, type Vec3 } from "./spec.js";

export interface PathContext {
  durationSec: number;
  /** What the camera looks at, usually the middle of the stand-ins. */
  focus: Vec3;
  /** Metres from the focus at the start. */
  distance: number;
  /** Camera height at the start. */
  height: number;
  /** Camera lens in millimetres. */
  lens: number;
  /** Seeds the hand-held shake so the same shot always wobbles the same way. */
  seed: number;
  /**
   * Which side the camera starts on, in degrees around the focus (0 is +z, the default; positive turns toward +x). Every move
   * keeps its shape and turns with it, so a preset can be filmed from a three-quarter angle instead of always square on.
   */
  azimuth?: number;
}

type Camera = SceneSpec["camera"];

const clampLens = (n: number) => Math.min(SCENE_LIMITS.maxLens, Math.max(SCENE_LIMITS.minLens, Math.round(n * 10) / 10));
const r4 = (n: number) => Math.round(n * 10000) / 10000;
const vec = (a: number, b: number, c: number): Vec3 => [r4(a), r4(b), r4(c)];

/**
 * Turns a camera preset into keyframes. Every preset in `CAMERA_PRESETS` has one.
 * The phrase still goes in the prompt for models that read only words; the path is for the layout clip.
 * Returns null for an unknown id, as `cameraPhrase` does.
 */
export function cameraPathForPreset(id: string | null, ctx: PathContext): Camera | null {
  if (!id) return null;
  const { focus, distance, durationSec: T } = ctx;
  const lens = clampLens(ctx.lens);
  const start: Vec3 = vec(focus[0], ctx.height, focus[2] + distance);
  const ray = [start[0] - focus[0], start[1] - focus[1], start[2] - focus[2]] as Vec3;
  /** A point on the line from the focus to the start position, `f` times as far out. */
  const along = (f: number): Vec3 => vec(focus[0] + ray[0] * f, focus[1] + ray[1] * f, focus[2] + ray[2] * f);
  const key = (t: number, pos: Vec3, target: Vec3 = focus, keyLens?: number): SceneCameraKey => ({ t: r4(t), pos, target, ...(keyLens !== undefined ? { lens: keyLens } : {}) });
  const turnAt = (ctx.azimuth ?? 0) * (Math.PI / 180);
  const around = (p: Vec3): Vec3 => {
    if (!turnAt) return p;
    const dx = p[0] - focus[0], dz = p[2] - focus[2];
    return vec(focus[0] + dx * Math.cos(turnAt) + dz * Math.sin(turnAt), p[1], focus[2] - dx * Math.sin(turnAt) + dz * Math.cos(turnAt));
  };
  const cam = (keys: SceneCameraKey[], extra: Partial<Camera> = {}): Camera => ({ lens, ease: "smooth", keys: keys.map((k) => ({ ...k, pos: around(k.pos), target: Array.isArray(k.target) ? around(k.target as Vec3) : k.target })), ...extra });
  const shake = (amount: number) => ({ shake: { amount, seed: ctx.seed } });

  switch (id) {
    case "static": return cam([key(0, start)]);
    case "push-in": return cam([key(0, along(1)), key(T, along(0.6))]);
    case "pull-out": return cam([key(0, along(0.65)), key(T, along(1))]);
    case "orbit-left":
    case "orbit-right": {
      const sign = id === "orbit-left" ? -1 : 1;
      const keys: SceneCameraKey[] = [];
      for (let i = 0; i <= 6; i += 1) {
        const a = (sign * 60 * i * Math.PI) / (6 * 180);
        keys.push(key((T * i) / 6, vec(focus[0] + Math.sin(a) * distance, ctx.height, focus[2] + Math.cos(a) * distance)));
      }
      return cam(keys);
    }
    case "crane-up": return cam([key(0, start), key(T, vec(start[0], start[1] + 4, start[2]))]);
    case "crane-down": return cam([key(0, vec(start[0], start[1] + 4, start[2])), key(T, start)]);
    case "tilt-up": return cam([key(0, start, vec(focus[0], focus[1] * 0.2, focus[2])), key(T, start, vec(focus[0], focus[1] + distance * 0.45, focus[2]))]);
    case "pan-left": return cam([key(0, start, focus), key(T, start, vec(focus[0] - distance * 0.5, focus[1], focus[2]))]);
    case "pan-right": return cam([key(0, start, focus), key(T, start, vec(focus[0] + distance * 0.5, focus[1], focus[2]))]);
    case "dolly-zoom": {
      // Move toward the subject while the lens widens by the same ratio, so the subject keeps its size.
      const end = Math.max(0.5, 10 / lens);
      return cam([key(0, along(1), focus, lens), key(T, along(end), focus, r4(lens * end))]);
    }
    case "top-down": return cam([key(0, vec(focus[0], Math.max(distance, 6), focus[2] + 0.01))]);
    case "handheld": return cam([key(0, start)], shake(0.5));
    case "handheld-subtle": return cam([key(0, start)], shake(0.2));
    case "phone-vertical": return { lens: clampLens(Math.min(lens, 26)), ease: "smooth", keys: [key(0, vec(start[0], 1.5, start[2]))], ...shake(0.3) };
    default: return null;
  }
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();

/** A preset id from plain motion words ("slow push in", "Orbit left"). Exact id or label first, then the longest phrase found. */
export function presetFromMotion(motion: string | undefined | null): string | null {
  const text = norm(motion ?? "");
  if (!text) return null;
  for (const p of CAMERA_PRESETS) if (text === norm(p.id) || text === norm(p.label)) return p.id;
  let best: { id: string; len: number } | null = null;
  for (const p of CAMERA_PRESETS) {
    const phrase = norm(p.phrase);
    if (phrase && text.includes(phrase) && (!best || phrase.length > best.len)) best = { id: p.id, len: phrase.length };
  }
  return best?.id ?? null;
}

const DISTANCE: Record<ShotType, number> = { "extreme-wide": 20, wide: 10, medium: 5, "medium-close": 3.2, close: 2.2, "extreme-close": 1.4 };
const PALETTE = ["#ff3366", "#3366ff", "#33cc66", "#ffcc33", "#aa44ff", "#ff8833", "#22cccc", "#cc3399"] as const;
const CAST_REF = /^[A-Za-z0-9_-]{1,64}$/;

function cleanLabel(raw: string, fallback: string): string {
  const s = raw.replace(/[^\p{L}\p{N} .,'-]+/gu, " ").replace(/\s+/g, " ").replace(/^[^\p{L}\p{N}]+/u, "").trim().slice(0, SCENE_LIMITS.maxLabel).trim();
  return s || fallback;
}

/** Plain words only: no markup, braces, links or script schemes. */
export function cleanNotes(raw: string): string {
  return raw
    .split(/\s+/)
    .filter((w) => !w.includes("://"))
    .join(" ")
    .replace(/javascript:|data:/gi, "")
    .replace(/[<>{}\\`]/g, "")
    .replace(/\$\(/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, SCENE_LIMITS.maxNotes);
}

function seedOf(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 16777619) >>> 0;
  return h % 2147483647;
}

/**
 * The starting scene for a shot: stand-ins in a row, a camera from the shot's preset (or its plain motion words)
 * at the distance its shot type calls for. Deterministic, no model call. A model draft or the person then refines it.
 * It never invents action: the stand-ins start still, and the editor or the model adds the movement.
 */
export function sceneFromShotSpec(spec: ShotSpec): SceneSpec {
  const durationSec = r4(Math.min(SCENE_LIMITS.maxDurationSec, Math.max(SCENE_LIMITS.minDurationSec, Number.isFinite(spec.durationSec) ? spec.durationSec : 4)));
  const people = spec.subjects.slice(0, SCENE_LIMITS.maxSubjects);
  const list = people.length ? people : [{ label: "Subject", action: "" } as ShotSpec["subjects"][number]];
  // Each named subject becomes the library figure or prop its name matches (a cast member is a person), else the nearest plain block.
  const looks = list.map((s) => {
    // A shot's subjects are usually people, so a plain name ("Alex", "Violinist") with nothing that says otherwise is a person.
    const fb = fallbackFor(s.label);
    const asset = matchAsset(s.label) ?? (s.castId || !fb.known ? findAsset("person") : undefined);
    if (asset) return { asset: asset.id, shape: asset.fallback, size: asset.realSize, figure: !!asset.rig };
    return { asset: undefined, shape: fb.shape, size: fb.size, figure: false };
  });
  const gap = 0.8;
  const total = looks.reduce((n, l) => n + l.size[0], 0) + gap * (looks.length - 1);
  let x = -total / 2;
  const subjects: SceneSubject[] = list.map((s, i) => {
    const look = looks[i]!;
    const cx = x + look.size[0] / 2;
    x += look.size[0] + gap;
    return {
      id: `s${i + 1}`,
      label: cleanLabel(s.label, `Subject ${i + 1}`),
      ...(s.castId && CAST_REF.test(s.castId) ? { castRef: s.castId } : {}),
      shape: look.shape,
      size: [...look.size] as Vec3,
      color: PALETTE[i % PALETTE.length]!,
      keys: [{ t: 0, pos: vec(cx, look.size[1] / 2, 0), yaw: 0 }],
      ...(look.asset ? { asset: look.asset } : {}),
      ...(look.figure ? { facing: "travel" as const } : {}),
    };
  });

  const view = (spec.camera.viewpoint ?? "").toLowerCase();
  const height = /low/.test(view) ? 0.6 : /high|overhead|bird/.test(view) ? 4 : 1.6;
  const lensMatch = /(\d{2,3})\s*mm/i.exec(spec.camera.lens ?? "");
  const ctx: PathContext = {
    durationSec,
    focus: vec(0, 1, 0),
    distance: DISTANCE[spec.shotType ?? "medium"],
    height,
    lens: lensMatch ? Number(lensMatch[1]) : 35,
    seed: seedOf(spec.userText + subjects.map((s) => s.label).join("|")),
  };
  const presetId = spec.camera.presetId ?? presetFromMotion(spec.camera.motion) ?? "static";
  const camera = cameraPathForPreset(presetId, ctx) ?? cameraPathForPreset("static", ctx)!;

  const said = list.map((s, i) => (s.action.trim() ? `${subjects[i]!.label} is ${s.action.trim()}.` : "")).filter(Boolean);
  const notes = cleanNotes([...said, spec.setting ? `Set in ${spec.setting}.` : "", spec.mood ? `Mood: ${spec.mood}.` : ""].filter(Boolean).join(" "));

  return { version: SCENE_SPEC_VERSION, library: LATEST_LIBRARY.version, aspect: spec.aspect, fps: 24, durationSec, subjects, camera, cuts: [], notes };
}

/**
 * A camera preset fitted to a drafted scene: aimed at the middle of the whole action (where people go, not only where they
 * start), far enough back for all of it to fit, on the side the scene's camera is already on (or the given azimuth), at its
 * height unless one is given. The editor's preset picker and Riff's own re-blocking both use this.
 */
export function presetForScene(scene: SceneSpec, presetId: string, opts: { azimuth?: number; height?: number; lens?: number; seed?: number; distance?: number } = {}): SceneSpec["camera"] | null {
  const figures = scene.subjects.filter((s) => !!(s.asset && findAsset(s.asset)?.rig));
  const who = figures.length ? figures : scene.subjects;
  const points: Vec3[] = [];
  for (let i = 0; i <= 8; i += 1) {
    const t = (scene.durationSec * i) / 8;
    for (const s of who) points.push(at(s, t));
  }
  const fx = points.reduce((n, p) => n + p[0], 0) / points.length;
  const fz = points.reduce((n, p) => n + p[2], 0) / points.length;
  const spread = Math.max(1, ...points.map((p) => Math.hypot(p[0] - fx, p[2] - fz)));
  const cam0 = scene.camera.keys[0]!;
  const lens = clampLens(opts.lens ?? scene.camera.lens);
  // Half the picture's width at 1 m (36 mm frame side on the longer edge), and the distance at which the action fills about 70% of it.
  const fit = (spread / 0.7) / (18 / lens);
  const here = Math.hypot(cam0.pos[0] - fx, cam0.pos[2] - fz);
  const distance = Math.max(1.2, Math.min(40, Math.max(opts.distance ?? (here || 8), fit)));
  const azimuth = opts.azimuth ?? (Math.atan2(cam0.pos[0] - fx, cam0.pos[2] - fz) * 180) / Math.PI;
  return cameraPathForPreset(presetId, { durationSec: scene.durationSec, focus: vec(fx, 1, fz), distance, height: opts.height ?? cam0.pos[1], lens, seed: opts.seed ?? 7, azimuth });
}

function at(s: SceneSubject, t: number): Vec3 {
  const keys = s.keys;
  if (t <= keys[0]!.t) return keys[0]!.pos;
  for (let i = 0; i < keys.length - 1; i += 1) {
    const a = keys[i]!, b = keys[i + 1]!;
    if (t <= b.t) { const u = b.t > a.t ? (t - a.t) / (b.t - a.t) : 1; return [a.pos[0] + (b.pos[0] - a.pos[0]) * u, a.pos[1] + (b.pos[1] - a.pos[1]) * u, a.pos[2] + (b.pos[2] - a.pos[2]) * u]; }
  }
  return keys[keys.length - 1]!.pos;
}
