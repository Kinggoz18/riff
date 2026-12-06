import { SCENE_LIMITS, type SceneCameraKey, type SceneMoment, type SceneSpec, type SceneSubject } from "./spec.js";

/**
 * Several blocked shots in one layout clip. On a route whose model follows cuts inside one layout clip, a run of consecutive
 * blocked shots of one scene is drawn as one clip with a cut at each boundary: light, wardrobe and performance stay consistent,
 * and the route bills one request fee instead of one per shot. The clip is then split back into shots at the cut times.
 * Off by default (a project setting).
 */

export type GroupableShot = {
  id: string;
  durationSec: number;
  /** The shot's own blocked scene; a shot without one is never grouped. */
  scene?: SceneSpec;
  /** The place it is set in, so a group never crosses a change of place. */
  place?: string;
  /** "continue" starts from the last frame of the shot before, which a cut inside one clip cannot give. */
  cut: "hard" | "continue";
};

/** What one clip may hold: the model's own longest clip, and how many shots it follows in one clip. */
export type GroupLimits = { maxSeconds: number; maxShots: number };

/** Subject fields that carry their own times; a scene that uses any of them is drawn on its own. */
const TIMED = ["clips", "bones", "reach", "hold", "holds", "flights", "aims"] as const;

const people = (scene: SceneSpec) => scene.subjects.map((s) => s.label.trim().toLowerCase()).sort().join("|");
const simple = (scene: SceneSpec) => !scene.moves?.length && !scene.camera.move && scene.cuts.length === 0 && scene.subjects.every((s) => !s.group && TIMED.every((k) => !(s as unknown as Record<string, unknown>)[k]));

/**
 * Runs of shots that can share one clip: consecutive, blocked, the same people in the same place, joined by hard cuts, inside
 * the model's limits. Only runs of two or more are returned; every other shot is made on its own as before.
 */
export function groupRuns(shots: readonly GroupableShot[], limits: GroupLimits): string[][] {
  const out: string[][] = [];
  let run: GroupableShot[] = [];
  const close = () => { if (run.length >= 2) out.push(run.map((s) => s.id)); run = []; };
  const maxSeconds = Math.min(limits.maxSeconds, SCENE_LIMITS.maxDurationSec);
  const maxShots = Math.min(limits.maxShots, SCENE_LIMITS.maxCuts + 1);
  shots.forEach((shot, i) => {
    const next = shots[i + 1];
    const fits = shot.scene && simple(shot.scene) && next?.cut !== "continue";
    if (!fits) { close(); return; }
    const head = run[0];
    const sameScene = head && shot.cut === "hard" && (shot.place ?? "") === (head.place ?? "") && people(shot.scene!) === people(head.scene!);
    const total = run.reduce((n, s) => n + s.durationSec, 0) + shot.durationSec;
    if (!head || !sameScene || run.length + 1 > maxShots || total > maxSeconds) { close(); run = [shot]; return; }
    run.push(shot);
  });
  close();
  return out;
}

const r4 = (n: number) => Math.round(n * 10000) / 10000;
/** How far apart the last key before a cut and the first after it are: the cut hides the jump. */
const AT_CUT = 0.001;

/** One scene from several, in order, with a cut at each boundary. People with the same label are the same stand-in. */
export function joinScenes(scenes: readonly SceneSpec[]): { scene: SceneSpec; cuts: number[] } {
  const first = scenes[0]!;
  const byLabel = new Map<string, SceneSubject>();
  const cameraKeys: SceneCameraKey[] = [];
  const moments: SceneMoment[] = [];
  const cuts: number[] = [];
  let offset = 0;
  const push = <T extends { t: number }>(list: T[], key: T) => { const last = list[list.length - 1]; list.push({ ...key, t: r4(last && key.t <= last.t ? last.t + AT_CUT : key.t) }); };
  scenes.forEach((scene, i) => {
    if (i > 0) cuts.push(r4(offset));
    for (const s of scene.subjects) {
      const label = s.label.trim().toLowerCase();
      const held = byLabel.get(label) ?? { ...s, id: s.id, keys: [] };
      for (const k of s.keys) push(held.keys, { ...k, t: offset + k.t });
      byLabel.set(label, held);
    }
    for (const k of scene.camera.keys) push(cameraKeys, { ...k, t: offset + k.t, ...(scene.camera.lens !== first.camera.lens && k.lens === undefined ? { lens: scene.camera.lens } : {}) });
    // A subject's id is its first shot's id; moments name subjects by id, so later shots' ids are mapped onto those.
    const ids = new Map(scene.subjects.map((s) => [s.id, byLabel.get(s.label.trim().toLowerCase())!.id]));
    for (const m of scene.moments ?? []) moments.push({ ...m, t: r4(offset + m.t), from: ids.get(m.from) ?? m.from, to: ids.get(m.to) ?? m.to, ...(m.until !== undefined ? { until: r4(offset + m.until) } : {}) });
    offset += scene.durationSec;
  });
  const shakes = new Set(scenes.map((s) => JSON.stringify(s.camera.shake ?? null)));
  const scene: SceneSpec = {
    ...first,
    durationSec: r4(offset),
    subjects: [...byLabel.values()],
    camera: { lens: first.camera.lens, ease: first.camera.ease, keys: cameraKeys, ...(shakes.size === 1 && first.camera.shake ? { shake: first.camera.shake } : {}) },
    cuts,
    notes: scenes.map((s, i) => `Shot ${i + 1}: ${s.notes}`).join(" ").slice(0, SCENE_LIMITS.maxNotes),
    ...(moments.length ? { moments } : {}),
  };
  return { scene, cuts };
}

/** Where each shot sits in the one clip, in milliseconds: the in and out points that split it back into shots. */
export function cutTrims(durationsSec: readonly number[]): Array<{ inMs: number; outMs: number }> {
  let at = 0;
  return durationsSec.map((d) => { const inMs = Math.round(at * 1000); at += d; return { inMs, outMs: Math.round(at * 1000) }; });
}
