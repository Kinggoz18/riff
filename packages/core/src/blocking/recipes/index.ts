import { cameraPathForPreset, sceneFromShotSpec, type PathContext } from "../camera-paths.js";
import type { ShotSpec } from "../../harness/spec.js";
import { LATEST_LIBRARY, fallbackFor, findAsset, matchAsset } from "../library.js";
import { SCENE_LIMITS, SCENE_SPEC_VERSION, type SceneCameraKey, type SceneMoment, type SceneSpec, type SceneSubject, type Vec3 } from "../spec.js";
import type { AspectRatio } from "../../types.js";

/**
 * Tested shots, as small functions that return a scene. The planner picks one and fills in who and where; a model writes raw
 * coordinates only when no recipe fits. Every recipe passes `lintScene` with nothing to fix and the motion-quality gate, in one
 * table test. Each is written for this project: original camera numbers, original wording.
 */

export type RecipeFamily = "camera" | "dialogue" | "object" | "action" | "combo";
export type RoomSize = "small" | "medium" | "large";

export interface RecipeSlots {
  /** One to three people, by label. Missing people are named Person 1, Person 2. */
  who?: readonly string[];
  /** Cast ids for those people, in the same order, when they are cast members. */
  castRefs?: readonly (string | undefined)[];
  /** An optional prop, by label. */
  prop?: string;
  room?: RoomSize;
  durationSec?: number;
  aspect?: AspectRatio;
}

export interface ShotRecipe {
  id: string;
  family: RecipeFamily;
  label: string;
  /** What the shot says to an audience. */
  says: string;
  useFor: string;
  avoid: string;
  /** Lens in mm, camera height and distance in metres, camera speed in m/s (0 when it stays put). */
  camera: { lens: number; height: number; distance: number; speed: number };
  /** How the people in it should act. */
  performance: string;
  /** How many people it is built for. */
  people: readonly [number, number];
  /** Whether it needs a prop. */
  prop: "none" | "optional" | "needed";
  build(slots: Resolved): SceneSpec;
}

/** Slots with every default filled in. */
export interface Resolved { who: string[]; castRefs: (string | undefined)[]; prop: string; k: number; T: number; aspect: AspectRatio }

const ROOM: Record<RoomSize, number> = { small: 0.8, medium: 1, large: 1.4 };
const COLORS = ["#ff3366", "#3366ff", "#33cc66"] as const;
const r4 = (n: number) => Math.round(n * 10000) / 10000;
const v = (a: number, b: number, c: number): Vec3 => [r4(a), r4(b), r4(c)];
const CAST_REF = /^[A-Za-z0-9_:-]{1,80}$/;

function person(r: Resolved, i: number, keys: SceneSubject["keys"], over: Partial<SceneSubject> = {}): SceneSubject {
  const asset = findAsset("person")!;
  const ref = r.castRefs[i];
  return {
    id: `p${i + 1}`, label: r.who[i]!, asset: asset.id, shape: asset.fallback, size: [...asset.realSize] as Vec3, color: COLORS[i % COLORS.length]!,
    keys: keys.map((k) => ({ t: r4(k.t), pos: v(k.pos[0], asset.realSize[1] / 2, k.pos[2]), yaw: k.yaw })),
    facing: "keys", ...(ref && CAST_REF.test(ref) ? { castRef: ref } : {}), ...over,
  };
}

function prop(r: Resolved, at: Vec3, yawKeys?: Array<{ t: number; yaw: number }>): SceneSubject {
  const asset = matchAsset(r.prop);
  const fb = fallbackFor(r.prop);
  const size = asset ? [...asset.realSize] as Vec3 : fb.size;
  const keys = (yawKeys ?? [{ t: 0, yaw: 0 }]).map((k) => ({ t: r4(k.t), pos: v(at[0], at[1] + size[1] / 2, at[2]), yaw: k.yaw }));
  return { id: "prop", label: r.prop, ...(asset ? { asset: asset.id } : {}), shape: asset?.fallback ?? fb.shape, size, color: "#ffcc33", keys };
}

const ctx = (r: Resolved, c: ShotRecipe["camera"], focus: Vec3, azimuth = 30): PathContext => ({ durationSec: r.T, focus, distance: c.distance * r.k, height: c.height, lens: c.lens, seed: 11, azimuth });
const path = (id: string, r: Resolved, c: ShotRecipe["camera"], focus: Vec3, azimuth?: number) => cameraPathForPreset(id, ctx(r, c, focus, azimuth))!;
const keyed = (keys: SceneCameraKey[], lens: number, ease: "smooth" | "linear" = "smooth"): SceneSpec["camera"] => ({ lens, ease, keys });
const scene = (r: Resolved, subjects: SceneSubject[], camera: SceneSpec["camera"], notes: string, moments?: SceneMoment[]): SceneSpec => ({
  version: SCENE_SPEC_VERSION, library: LATEST_LIBRARY.version, aspect: r.aspect, fps: 24, durationSec: r.T, subjects, camera, cuts: [], notes, ...(moments?.length ? { moments } : {}),
});
/** Someone standing in place, with a small shift of weight so the body is never frozen. */
const standing = (x: number, z: number, yaw: number, T: number): SceneSubject["keys"] => [{ t: 0, pos: [x, 0, z], yaw }, { t: T, pos: [x + 0.1, 0, z], yaw }];
/** A walk along x at `speed`, centred on the middle of the clip. */
const walkX = (speed: number, T: number, z = 0, from = 0): SceneSubject["keys"] => [{ t: 0, pos: [from - (speed * T) / 2, 0, z], yaw: 90 }, { t: T, pos: [from + (speed * T) / 2, 0, z], yaw: 90 }];
const HEAD = 1.5;

export const RECIPES: readonly ShotRecipe[] = [
  {
    id: "locked-off", family: "camera", label: "Locked-off", says: "Watch this: the frame is still so the action carries it.", useFor: "Calm moments, comedy beats, a reveal by action alone.", avoid: "Long talky shots with nothing moving.",
    camera: { lens: 35, height: 1.5, distance: 5, speed: 0 }, performance: "Small, deliberate movement inside the frame.", people: [1, 3], prop: "optional",
    build: (r) => scene(r, r.who.map((_, i) => person(r, i, standing((i - (r.who.length - 1) / 2) * 1.2 * r.k, 0, 0, r.T))), path("static", r, RECIPES[0]!.camera, v(0, 1, 0)), "A still camera holds while they stand and shift."),
  },
  {
    id: "lean-in", family: "camera", label: "Push in", says: "This matters: we lean in as the feeling builds.", useFor: "A realisation, a decision, rising tension.", avoid: "Fast action; it reads as a zoom.",
    camera: { lens: 40, height: 1.6, distance: 5, speed: 0.5 }, performance: "Hold still and let the face change.", people: [1, 2], prop: "none",
    build: (r) => scene(r, r.who.map((_, i) => person(r, i, standing((i - (r.who.length - 1) / 2) * 1.0, 0, 0, r.T))), path("push-in", r, RECIPES[1]!.camera, v(0, HEAD - 0.2, 0)), "The camera eases in on them."),
  },
  {
    id: "pull-back-reveal", family: "camera", label: "Pull out reveal", says: "Look where they really are.", useFor: "Endings, isolation, revealing the place or the crowd.", avoid: "Openings, before the place has been shown.",
    camera: { lens: 35, height: 1.7, distance: 6, speed: 0.6 }, performance: "Stay in place; the world grows around them.", people: [1, 3], prop: "optional",
    build: (r) => scene(r, [...r.who.map((_, i) => person(r, i, standing((i - (r.who.length - 1) / 2) * 1.0, 0, 0, r.T))), ...(r.prop ? [prop(r, v(-2.5 * r.k, 0, -1.5 * r.k))] : [])], path("pull-out", r, RECIPES[2]!.camera, v(0, 1, 0)), "The camera pulls back to show where they are."),
  },
  {
    id: "circle-round", family: "camera", label: "Orbit", says: "This moment is the centre of the world.", useFor: "Heroic beats, a turning point, a reunion.", avoid: "Dialogue; the background spins behind words.",
    camera: { lens: 35, height: 1.5, distance: 4.5, speed: 1 }, performance: "Turn slowly as the camera comes round.", people: [1, 2], prop: "none",
    build: (r) => scene(r, r.who.map((_, i) => person(r, i, [{ t: 0, pos: [i * 0.9, 0, 0], yaw: 0 }, { t: r.T, pos: [i * 0.9, 0, 0], yaw: 40 }])), path("orbit-right", r, RECIPES[3]!.camera, v(0, 1, 0)), "The camera circles them as they turn."),
  },
  {
    id: "rise-up", family: "camera", label: "Crane up", says: "Rise above it: the moment opens out.", useFor: "Endings, freedom, scale.", avoid: "Intimate beats.",
    camera: { lens: 30, height: 1.4, distance: 6, speed: 1 }, performance: "Look up or out as the camera rises.", people: [1, 3], prop: "optional",
    build: (r) => scene(r, r.who.map((_, i) => person(r, i, standing(i * 1.1, 0, 0, r.T))), path("crane-up", r, RECIPES[4]!.camera, v(0, 1, 0)), "The camera rises above them."),
  },
  {
    id: "come-down", family: "camera", label: "Crane down", says: "Come down into their world.", useFor: "Openings, arriving in a place.", avoid: "Endings.",
    camera: { lens: 30, height: 1.4, distance: 6, speed: 1 }, performance: "Carry on with what they are doing; the camera arrives.", people: [1, 3], prop: "optional",
    build: (r) => scene(r, r.who.map((_, i) => person(r, i, standing(i * 1.1, 0, 0, r.T))), path("crane-down", r, RECIPES[5]!.camera, v(0, 1, 0)), "The camera comes down to them."),
  },
  {
    id: "follow", family: "camera", label: "Follow", says: "Go with them.", useFor: "Journeys, purpose, a character leading us in.", avoid: "Showing their face.",
    camera: { lens: 35, height: 1.6, distance: 3, speed: 1.3 }, performance: "Walk with purpose, not looking back.", people: [1, 1], prop: "none",
    build: (r) => {
      const s = 1.3, d = 3 * r.k;
      return scene(r, [person(r, 0, walkX(s, r.T), { facing: "travel" })], keyed([{ t: 0, pos: v(-(s * r.T) / 2 - d, 1.6, 0.8), target: v(-(s * r.T) / 2 + 1, 1.2, 0) }, { t: r.T, pos: v((s * r.T) / 2 - d, 1.6, 0.8), target: v((s * r.T) / 2 + 1, 1.2, 0) }], 35, "linear"), "The camera follows behind as they walk.");
    },
  },
  {
    id: "lead", family: "camera", label: "Lead", says: "Here they come, and they mean it.", useFor: "Arrivals, determination, a face we need to read.", avoid: "Revealing where they are going.",
    camera: { lens: 40, height: 1.55, distance: 3, speed: 1.2 }, performance: "Walk toward the camera at an even pace, eyes ahead.", people: [1, 2], prop: "none",
    build: (r) => {
      const s = 1.2, d = 3 * r.k;
      const walk = (x: number): SceneSubject["keys"] => [{ t: 0, pos: [x, 0, -(s * r.T) / 2], yaw: 0 }, { t: r.T, pos: [x, 0, (s * r.T) / 2], yaw: 0 }];
      return scene(r, r.who.map((_, i) => person(r, i, walk((i - (r.who.length - 1) / 2) * 0.9), { facing: "travel" })), keyed([{ t: 0, pos: v(0.4, 1.55, -(s * r.T) / 2 + d), target: v(0, 1.3, -(s * r.T) / 2) }, { t: r.T, pos: v(0.4, 1.55, (s * r.T) / 2 + d), target: v(0, 1.3, (s * r.T) / 2) }], 40, "linear"), "The camera backs away ahead of them as they walk toward it.");
    },
  },
  {
    id: "track-alongside", family: "camera", label: "Track alongside", says: "We are moving with them, side by side.", useFor: "Travel, pace, a long walk or ride.", avoid: "Very short shots.",
    camera: { lens: 50, height: 1.4, distance: 4, speed: 1.4 }, performance: "Keep moving at one pace; let the profile read.", people: [1, 3], prop: "none",
    build: (r) => {
      const s = 1.4, d = 4 * r.k;
      return scene(r, r.who.map((_, i) => person(r, i, walkX(s, r.T, -i * 0.8), { facing: "travel" })), keyed([{ t: 0, pos: v(-(s * r.T) / 2, 1.4, d), target: v(-(s * r.T) / 2, 1.1, 0) }, { t: r.T, pos: v((s * r.T) / 2, 1.4, d), target: v((s * r.T) / 2, 1.1, 0) }], 50, "linear"), "The camera tracks beside them as they walk.");
    },
  },
  {
    id: "close-handheld", family: "camera", label: "Handheld", says: "This is happening now, and it is messy.", useFor: "Tension, documentary feel, panic.", avoid: "Calm or formal moments.",
    camera: { lens: 32, height: 1.6, distance: 3.5, speed: 0 }, performance: "React and move naturally; nothing staged.", people: [1, 3], prop: "optional",
    build: (r) => scene(r, r.who.map((_, i) => { const x = (i - (r.who.length - 1) / 2) * 0.9; return person(r, i, [{ t: 0, pos: [x, 0, 0], yaw: 10 }, { t: r.T, pos: [x + 0.3, 0, 0.2], yaw: 30 }]); }), path("handheld", r, RECIPES[9]!.camera, v(0.2, 1.1, 0)), "A handheld camera stays close as they move."),
  },
  {
    id: "whip-pan", family: "camera", label: "Whip pan", says: "Suddenly, look over there.", useFor: "Surprise, comic timing, linking two people.", avoid: "Anything that needs to be read during the move.",
    camera: { lens: 35, height: 1.6, distance: 5, speed: 0 }, performance: "The second person is already mid-action when we arrive.", people: [2, 2], prop: "none",
    build: (r) => {
      const a = v(-2 * r.k, 1.2, 0), b = v(2 * r.k, 1.2, 0), cam = v(0, 1.6, 5 * r.k), mid = r.T / 2;
      return scene(r, [person(r, 0, standing(a[0], 0, 20, r.T)), person(r, 1, standing(b[0], 0, -20, r.T))], keyed([{ t: 0, pos: cam, target: a }, { t: mid - 0.15, pos: cam, target: a }, { t: mid + 0.15, pos: cam, target: b }, { t: r.T, pos: cam, target: b }], 35), "The camera holds on one, then whips across to the other.");
    },
  },
  {
    id: "over-shoulder", family: "dialogue", label: "Over the shoulder", says: "One speaks, the other listens: we are in the room with them.", useFor: "Conversation coverage, one speaker per shot.", avoid: "Two people talking at once.",
    camera: { lens: 40, height: 1.62, distance: 1.2, speed: 0 }, performance: "The far person speaks; the near one listens and barely moves.", people: [2, 2], prop: "none",
    build: (r) => {
      const gap = 1.3 * r.k;
      return scene(r, [person(r, 0, standing(0, gap / 2, 180, r.T)), person(r, 1, standing(0, -gap / 2, 0, r.T))], keyed([{ t: 0, pos: v(0.55, 1.62, gap / 2 + 1.2), target: v(0, 1.45, -gap / 2) }], 40), "Over the near person's shoulder onto the one speaking.");
    },
  },
  {
    id: "two-shot-push", family: "dialogue", label: "Two-shot push", says: "Something is shifting between these two.", useFor: "A turn in a conversation, a confession, a deal.", avoid: "Fast back-and-forth lines.",
    camera: { lens: 35, height: 1.55, distance: 4, speed: 0.4 }, performance: "Face each other; let one line land before the next.", people: [2, 2], prop: "none",
    build: (r) => scene(r, [person(r, 0, standing(-0.7 * r.k, 0, 90, r.T)), person(r, 1, standing(0.7 * r.k, 0, -90, r.T))], path("push-in", r, RECIPES[12]!.camera, v(0, 1.35, 0), 10), "The camera eases in on the two of them as they talk."),
  },
  {
    id: "walk-and-talk", family: "dialogue", label: "Walk and talk", says: "They are working it out on the move.", useFor: "Exposition with energy, a plan forming.", avoid: "Emotional beats that need stillness.",
    camera: { lens: 35, height: 1.55, distance: 3.5, speed: 1.1 }, performance: "Walk side by side, turning to each other on the lines.", people: [2, 2], prop: "none",
    build: (r) => {
      const s = 1.1, d = 3.5 * r.k;
      const walk = (x: number): SceneSubject["keys"] => [{ t: 0, pos: [x, 0, -(s * r.T) / 2], yaw: 0 }, { t: r.T, pos: [x, 0, (s * r.T) / 2], yaw: 0 }];
      return scene(r, [person(r, 0, walk(-0.45), { facing: "travel" }), person(r, 1, walk(0.45), { facing: "travel" })], keyed([{ t: 0, pos: v(0, 1.55, -(s * r.T) / 2 + d), target: v(0, 1.35, -(s * r.T) / 2) }, { t: r.T, pos: v(0, 1.55, (s * r.T) / 2 + d), target: v(0, 1.35, (s * r.T) / 2) }], 35, "linear"), "Two people walk side by side toward the camera, talking.");
    },
  },
  {
    id: "object-lean-in", family: "object", label: "Push in on an object", says: "This thing matters more than it looks.", useFor: "A clue, a gift, a product detail.", avoid: "Objects that are hard to read small.",
    camera: { lens: 50, height: 1.1, distance: 1.8, speed: 0.3 }, performance: "Nobody moves it; let it sit.", people: [0, 1], prop: "needed",
    build: (r) => {
      // The object sits on a table, so a person behind it shares the frame at eye level.
      const table = prop({ ...r, prop: "table" }, v(0, 0, 0));
      const top = table.size[1];
      const item = { ...prop(r, v(0, top, 0)), id: "object" };
      return scene(r, [table, item, ...(r.who[0] ? [person(r, 0, standing(-0.4, -1.6, 20, r.T))] : [])], path("push-in", r, RECIPES[14]!.camera, v(0, top + 0.1, 0), 15), "The camera eases in on the object on the table.");
    },
  },
  {
    id: "object-orbit", family: "object", label: "Object orbit", says: "Look at it from every side.", useFor: "Products, a found object, a trophy.", avoid: "People's faces.",
    camera: { lens: 50, height: 1.0, distance: 1.8, speed: 0.6 }, performance: "The object stays still; the camera does the work.", people: [0, 0], prop: "needed",
    build: (r) => scene(r, [prop(r, v(0, 0, 0))], path("orbit-left", r, RECIPES[15]!.camera, v(0, 0.3, 0), 0), "The camera circles the object."),
  },
  {
    id: "overhead", family: "object", label: "Top down", says: "See the whole pattern from above.", useFor: "Tables, maps, crowds, a person lying down.", avoid: "Faces and eye contact.",
    camera: { lens: 35, height: 6, distance: 6, speed: 0 }, performance: "Move in clear shapes that read from above.", people: [0, 3], prop: "optional",
    build: (r) => scene(r, [...r.who.map((_, i) => person(r, i, standing((i - (r.who.length - 1) / 2) * 1.0, 0, 0, r.T))), ...(r.prop ? [prop(r, v(0, 0, 1.2))] : [])], path("top-down", r, RECIPES[16]!.camera, v(0, 0.5, 0), 0), "Straight down from above."),
  },
  {
    id: "product-spin", family: "object", label: "Product spin", says: "Here it is, all of it.", useFor: "Product shots, an object reveal.", avoid: "Anything held in a hand.",
    camera: { lens: 60, height: 1.0, distance: 2, speed: 0 }, performance: "The object turns once, smoothly.", people: [0, 0], prop: "needed",
    build: (r) => scene(r, [prop(r, v(0, 0, 0), [{ t: 0, yaw: 0 }, { t: r.T / 2, yaw: 180 }, { t: r.T, yaw: 359 }])], path("static", r, RECIPES[17]!.camera, v(0, 0.3, 0), 0), "The object turns once in front of a still camera."),
  },
  {
    id: "fight-coverage", family: "action", label: "Fight coverage", says: "A clean exchange of blows.", useFor: "Fights, scuffles, sport contact.", avoid: "Too many hits in one shot.",
    camera: { lens: 32, height: 1.4, distance: 5, speed: 0.4 }, performance: "Commit to each strike; react with the whole body.", people: [2, 2], prop: "none",
    build: (r) => scene(r, [person(r, 0, standing(-0.9, 0, 90, r.T)), person(r, 1, standing(0.9, 0, -90, r.T))], path("push-in", r, RECIPES[18]!.camera, v(0, 1.1, 0), 25), "Wide on the exchange, easing closer as it lands.", [{ t: r4(r.T * 0.4), kind: "strike", from: "p1", to: "p2" }, { t: r4(r.T * 0.75), kind: "strike", from: "p2", to: "p1" }]),
  },
  {
    id: "chase-track", family: "action", label: "Chase track", says: "One is running, one is catching up.", useFor: "Chases, races, escapes.", avoid: "Slow pacing.",
    camera: { lens: 40, height: 1.3, distance: 6, speed: 3 }, performance: "Run flat out; the chaser gains a little.", people: [2, 2], prop: "none",
    build: (r) => {
      const s = 3, d = 6 * r.k, half = (s * r.T) / 2;
      return scene(r, [person(r, 0, walkX(s, r.T, 0, 1), { facing: "travel" }), person(r, 1, [{ t: 0, pos: [-half - 1.5, 0, 0.6], yaw: 90 }, { t: r.T, pos: [half - 0.2, 0, 0.6], yaw: 90 }], { facing: "travel" })], keyed([{ t: 0, pos: v(-half, 1.3, d), target: v(-half, 1, 0) }, { t: r.T, pos: v(half, 1.3, d), target: v(half, 1, 0) }], 40, "linear"), "The camera tracks beside a chase.");
    },
  },
  {
    id: "fall", family: "action", label: "Fall", says: "Down they go.", useFor: "A shove, a trip, a knockdown.", avoid: "Heights; keep it to the floor.",
    camera: { lens: 32, height: 1.2, distance: 5, speed: 0 }, performance: "The push is sharp; the fall is heavy and complete.", people: [2, 2], prop: "none",
    build: (r) => scene(r, [person(r, 0, standing(-0.8, 0, 90, r.T)), person(r, 1, standing(0.8, 0, -90, r.T))], path("static", r, RECIPES[20]!.camera, v(0, 0.9, 0), 25), "One shoves the other, who falls.", [{ t: r4(r.T * 0.55), kind: "push", from: "p1", to: "p2", react: "fall" }]),
  },
  {
    id: "crane-into-follow", family: "combo", label: "Crane into a follow", says: "Find them, then go with them.", useFor: "Openings that lead into a journey.", avoid: "Short shots under four seconds.",
    camera: { lens: 32, height: 1.6, distance: 3.5, speed: 1.3 }, performance: "They are already walking when the camera finds them.", people: [1, 1], prop: "none",
    build: (r) => {
      const s = 1.3, d = 3.5 * r.k, start = -(s * r.T) / 2;
      return scene(r, [person(r, 0, walkX(s, r.T), { facing: "travel" })], keyed([{ t: 0, pos: v(start + 1, 5, d), target: v(start, 1, 0) }, { t: r.T * 0.4, pos: v(start + s * r.T * 0.4 - 1, 2, d * 0.6), target: v(start + s * r.T * 0.4, 1.1, 0) }, { t: r.T, pos: v(start + s * r.T - d, 1.6, 0.8), target: v(start + s * r.T + 1, 1.2, 0) }], 32), "The camera comes down from above and settles in behind them as they walk.");
    },
  },
  {
    id: "orbit-then-push", family: "combo", label: "Orbit then push", says: "Circle the moment, then close in on it.", useFor: "A decision, a confrontation's peak.", avoid: "Fast action.",
    camera: { lens: 40, height: 1.55, distance: 4.5, speed: 0.8 }, performance: "Hold the look as the camera closes in.", people: [1, 2], prop: "none",
    build: (r) => {
      const d = 4.5 * r.k, f = v(0, 1.3, 0);
      const keys: SceneCameraKey[] = [];
      for (let i = 0; i <= 4; i += 1) { const a = ((40 * i) / 4) * (Math.PI / 180); keys.push({ t: r4((r.T * 0.6 * i) / 4), pos: v(Math.sin(a) * d, 1.55, Math.cos(a) * d), target: f }); }
      const a = 40 * (Math.PI / 180);
      keys.push({ t: r.T, pos: v(Math.sin(a) * d * 0.55, 1.55, Math.cos(a) * d * 0.55), target: f });
      return scene(r, r.who.map((_, i) => person(r, i, standing(i * 0.9, 0, 20, r.T))), keyed(keys, 40), "The camera circles them, then pushes in.");
    },
  },
  {
    id: "interior-walk-through", family: "combo", label: "Interior walk-through", says: "Come in and see the place as they do.", useFor: "Arriving home, a search, showing a set.", avoid: "Tight rooms without space to pass.",
    camera: { lens: 28, height: 1.6, distance: 2.5, speed: 1.1 }, performance: "Walk through slowly, glancing at what they pass.", people: [1, 1], prop: "optional",
    build: (r) => {
      const s = 1.1, d = 2.5 * r.k, half = (s * r.T) / 2;
      const table = { ...r, prop: r.prop || "table" };
      return scene(r, [person(r, 0, walkX(s, r.T, 0), { facing: "travel" }), prop(table, v(0, 0, -1.4 * r.k))], keyed([{ t: 0, pos: v(-half - d, 1.6, 1), target: v(-half + 1, 1.2, -0.3) }, { t: r.T, pos: v(half - d, 1.6, 1), target: v(half + 1, 1.2, -0.3) }], 28, "linear"), "The camera follows them through the room, past the furniture.");
    },
  },
];

const BY_ID = new Map(RECIPES.map((row) => [row.id, row]));

export function recipeById(id: string | null | undefined): ShotRecipe | undefined {
  return id ? BY_ID.get(id) : undefined;
}

/** A recipe's scene for these slots. Null for an unknown id. */
export function recipeScene(id: string, slots: RecipeSlots = {}): SceneSpec | null {
  const recipe = recipeById(id);
  if (!recipe) return null;
  const want = Math.min(recipe.people[1], Math.max(recipe.people[0], slots.who?.length ?? recipe.people[0]));
  const who = Array.from({ length: want }, (_, i) => slots.who?.[i]?.trim() || `Person ${i + 1}`);
  const T = r4(Math.min(SCENE_LIMITS.maxDurationSec, Math.max(SCENE_LIMITS.minDurationSec, slots.durationSec ?? 4)));
  const r: Resolved = { who, castRefs: Array.from({ length: want }, (_, i) => slots.castRefs?.[i]), prop: slots.prop?.trim() || (recipe.prop === "needed" ? "box" : ""), k: ROOM[slots.room ?? "medium"], T, aspect: slots.aspect ?? "16:9" };
  return recipe.build(r);
}

/** Each of the camera presets as the recipe that does the same move. */
export const PRESET_RECIPE: Readonly<Record<string, string>> = {
  static: "locked-off", "push-in": "lean-in", "pull-out": "pull-back-reveal", "orbit-left": "circle-round", "orbit-right": "circle-round",
  "crane-up": "rise-up", "crane-down": "come-down", "tilt-up": "rise-up", "pan-left": "whip-pan", "pan-right": "whip-pan", handheld: "close-handheld",
  "handheld-subtle": "close-handheld", "phone-vertical": "close-handheld", "dolly-zoom": "lean-in", "top-down": "overhead",
};

/** The camera pick each recipe's move is nearest to, where it has one. A recipe that is not here keeps to a still or a simple frame. */
const RECIPE_CAMERA: Readonly<Record<string, string>> = {
  "lean-in": "push-in", "pull-back-reveal": "pull-out", "circle-round": "orbit-left", "rise-up": "crane-up", "come-down": "crane-down", "close-handheld": "handheld", "whip-pan": "pan-left",
  follow: "handheld", lead: "handheld", "track-alongside": "pan-left", "walk-and-talk": "handheld", "two-shot-push": "push-in", "object-lean-in": "push-in", "object-orbit": "orbit-left", "product-spin": "orbit-left", overhead: "top-down",
  "chase-track": "pan-left", "crane-into-follow": "crane-down", "orbit-then-push": "orbit-left", "interior-walk-through": "handheld",
};

/**
 * The list the planner is given: each recipe's id and one line. A style that cannot take some cameras (`StyleProfile.cameras`) is
 * offered only the recipes it can make: a menu that lists an orbit beside a rule against orbits asks for both.
 */
export function recipeMenu(cameras: readonly string[] | null = null): string {
  return RECIPES.filter((row) => !cameras || !RECIPE_CAMERA[row.id] || cameras.includes(RECIPE_CAMERA[row.id]!)).map((row) => `${row.id} (${row.useFor.replace(/\.$/, "").toLowerCase()})`).join("; ");
}

const ROOM_FOR: Record<string, RoomSize> = { "extreme-wide": "large", wide: "large", medium: "medium", "medium-close": "small", close: "small", "extreme-close": "small" };

/**
 * The scene a blocked shot starts from: its recipe's scene when it names one (no model call), filled with the shot's own people,
 * length and shape; else the starting scene made from its settings, as before.
 */
export function startingSceneForShot(spec: ShotSpec): SceneSpec {
  const fromRecipe = spec.recipe ? recipeScene(spec.recipe, {
    who: spec.subjects.map((s) => s.label), castRefs: spec.subjects.map((s) => s.castId), durationSec: spec.durationSec, aspect: spec.aspect,
    room: ROOM_FOR[spec.shotType ?? "medium"] ?? "medium",
  }) : null;
  return fromRecipe ?? sceneFromShotSpec(spec);
}
