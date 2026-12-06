import { LATEST_LIBRARY, clipNames, findAsset, libraryFor, presetForScene, parseSceneSpec, recipeScene, sampleSubject, startingSceneForShot, specFromForm, type AspectRatio, type SceneCameraKey, type SceneMoment, type SceneShape, type SceneSpec, type SceneStandIn, type SceneSubject, type SceneSubjectKey, type Vec3 } from "@riff/core";

/** Every edit returns a scene that passes the same validation the server runs, or says in plain words why not. Nothing here mutates its input. */
export type EditResult = { ok: true; scene: SceneSpec } | { ok: false; error: string };

const PALETTE = ["#ff3366", "#3366ff", "#33cc66", "#ffcc33", "#aa44ff", "#ff8833", "#22cccc", "#cc3399"] as const;
const r4 = (n: number) => Math.round(n * 10000) / 10000;
const clone = (scene: SceneSpec): SceneSpec => JSON.parse(JSON.stringify(scene)) as SceneSpec;

function check(scene: SceneSpec): EditResult {
  const parsed = parseSceneSpec(scene);
  if (parsed.ok) return { ok: true, scene: parsed.spec };
  const first = parsed.errors[0] ?? "That change is not allowed.";
  return { ok: false, error: first.replace(/^[^:]+: /, (m) => `${m.split(":")[0]!.replace(/\[(\d+)\]/g, " $1").replace(/\./g, " ")}: `) };
}

/** The scene a blocked shot starts from, made from the Create form. The same function the server uses when none is sent. */
export function startingScene(opts: { prompt: string; aspect: AspectRatio; durationSec: number; presetId: string | null; shotType?: string; lens?: string; viewpoint?: string; cast?: ReadonlyArray<{ id: string; name: string }> }): SceneSpec {
  const spec = specFromForm({ prompt: opts.prompt, durationSec: opts.durationSec, aspect: opts.aspect, cameraPresetId: opts.presetId });
  if (opts.shotType) (spec as { shotType?: string }).shotType = opts.shotType;
  if (opts.lens || opts.viewpoint) spec.camera = { ...spec.camera, ...(opts.lens ? { lens: opts.lens } : {}), ...(opts.viewpoint ? { viewpoint: opts.viewpoint } : {}) };
  if (opts.cast?.length) spec.subjects = opts.cast.map((c) => ({ castId: c.id, label: c.name, action: "" }));
  return startingSceneForShot(spec);
}

const hashSeed = (text: string) => { let h = 2166136261; for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 16777619) >>> 0; return h % 2147483647; };

/** A staged shot from the recipe library, filled with the people already in the scene, at the scene's length and shape. */
export function withRecipe(scene: SceneSpec, recipeId: string): EditResult {
  const people = scene.subjects.filter((s) => s.asset && findAsset(s.asset)?.rig === "person");
  const made = recipeScene(recipeId, { who: people.map((s) => s.label), castRefs: people.map((s) => s.castRef), durationSec: scene.durationSec, aspect: scene.aspect });
  // A staged shot replaces the scene but keeps how people are drawn.
  return made ? check(scene.standIn ? { ...made, standIn: scene.standIn } : made) : { ok: false, error: "That staged shot is not in the list." };
}

/** How people are drawn in the layout clip; null leaves it to the model (its playbook). */
export function setStandIn(scene: SceneSpec, standIn: SceneStandIn | null): SceneSpec {
  const { standIn: _old, ...rest } = scene;
  return standIn ? { ...rest, standIn } : rest;
}

/** A different camera move on the same stand-ins: the path is rebuilt around them, at the distance and height the camera has now. */
export function withPreset(scene: SceneSpec, presetId: string | null): SceneSpec {
  if (!presetId) return scene;
  // Kept on the side the camera is on now, aimed at the whole action and far enough back to hold it.
  const path = presetForScene(scene, presetId, { seed: hashSeed(scene.subjects.map((s) => s.label).join("|")) });
  return path ? { ...scene, camera: { ...path, lens: scene.camera.lens } } : scene;
}

export function setDuration(scene: SceneSpec, durationSec: number): EditResult {
  if (!Number.isFinite(durationSec) || durationSec <= 0) return { ok: false, error: "Length must be above zero." };
  const k = durationSec / scene.durationSec;
  const next = clone(scene);
  next.durationSec = r4(durationSec);
  for (const s of next.subjects) {
    for (const key of s.keys) key.t = r4(key.t * k);
    for (const c of s.clips ?? []) c.t = r4(c.t * k);
    for (const track of [...(s.bones ?? []), ...(s.reach ?? [])]) for (const key of track.keys) key.t = r4(key.t * k);
    if (s.hold?.from !== undefined) s.hold.from = r4(s.hold.from * k);
    if (s.hold?.to !== undefined) s.hold.to = r4(s.hold.to * k);
  }
  for (const key of next.camera.keys) key.t = r4(key.t * k);
  next.cuts = next.cuts.map((c) => r4(c * k));
  for (const m of next.moments ?? []) { m.t = r4(m.t * k); if (m.until !== undefined) m.until = r4(m.until * k); }
  return check(next);
}

export function updateSubject(scene: SceneSpec, id: string, patch: { label?: string; shape?: SceneShape; color?: string; size?: Vec3; castRef?: string | null }): EditResult {
  const next = clone(scene);
  const s = next.subjects.find((x) => x.id === id);
  if (!s) return { ok: false, error: "That stand-in is gone." };
  if (patch.label !== undefined) s.label = patch.label;
  if (patch.shape) s.shape = patch.shape;
  if (patch.color) s.color = patch.color;
  if (patch.size) s.size = patch.size;
  if (patch.castRef !== undefined) { if (patch.castRef) s.castRef = patch.castRef; else delete s.castRef; }
  return check(next);
}

export function addSubject(scene: SceneSpec): EditResult {
  let n = scene.subjects.length + 1;
  while (scene.subjects.some((s) => s.id === `s${n}`)) n += 1;
  const next = clone(scene);
  const taken = new Set(next.subjects.map((s) => s.color));
  const figure = next.version === 2;
  const subject: SceneSubject = { id: `s${n}`, label: `Subject ${n}`, shape: "capsule", size: figure ? [0.5, 1.75, 0.3] : [0.5, 1.7, 0.5], color: PALETTE.find((c) => !taken.has(c)) ?? PALETTE[n % PALETTE.length]!, keys: [{ t: 0, pos: [r4((next.subjects.length - 1) * 1.6 + 1.6), figure ? 0.875 : 0.85, 0], yaw: 0 }], ...(figure ? { asset: "person", facing: "travel" as const } : {}) };
  next.subjects.push(subject);
  return check(next);
}

export function removeSubject(scene: SceneSpec, id: string): EditResult {
  if (scene.subjects.length <= 1) return { ok: false, error: "A scene needs at least one stand-in." };
  const next = clone(scene);
  next.subjects = next.subjects.filter((s) => s.id !== id);
  const fallback = next.subjects[0]!.id;
  for (const key of next.camera.keys) if (!Array.isArray(key.target) && key.target.subject === id) key.target = { subject: fallback };
  // Nothing may point at a subject that is gone: held props drop, gazes and reaches to it are removed.
  for (const s of next.subjects) {
    if (s.hold?.subject === id) delete s.hold;
    if (typeof s.facing === "object" && s.facing.subject === id) s.facing = "travel";
    if (s.reach) { s.reach = s.reach.map((r) => ({ ...r, keys: r.keys.filter((k) => Array.isArray(k.to) || k.to.subject !== id) })).filter((r) => r.keys.length); if (!s.reach.length) delete s.reach; }
  }
  if (next.moments) { next.moments = next.moments.filter((m) => m.from !== id && m.to !== id && m.prop !== id); if (!next.moments.length) delete next.moments; }
  return check(next);
}

/* ---------- Moments and moves ---------- */

const isPerson = (scene: SceneSpec, id: string) => { const s = scene.subjects.find((x) => x.id === id); return !!s?.asset && findAsset(s.asset, libraryFor(scene.library))?.rig === "person" && !s.group; };

/** Adds a strike at `t` from the given figure to the nearest other subject. Moments need a version 2 scene with two subjects. */
export function addMoment(scene: SceneSpec, fromId: string, t: number): EditResult {
  if (scene.version !== 2) return { ok: false, error: "Make a stand-in a figure first." };
  if (!isPerson(scene, fromId)) return { ok: false, error: "Pick a person figure to start the moment." };
  const other = scene.subjects.find((s) => s.id !== fromId && !s.group);
  if (!other) return { ok: false, error: "Add a second stand-in to act on." };
  const next = clone(scene);
  const at = r4(Math.min(Math.max(0.5, t), next.durationSec));
  next.moments = [...(next.moments ?? []), { t: at, kind: "strike" as const, from: fromId, to: other.id }].sort((a, b) => a.t - b.t);
  return check(next);
}

export function setMoment(scene: SceneSpec, index: number, patch: Partial<Omit<SceneMoment, "react" | "force" | "move">> & { react?: SceneMoment["react"] | null; force?: number | null; move?: string | null }): EditResult {
  const next = clone(scene);
  const m = next.moments?.[index];
  if (!m) return { ok: false, error: "That moment is gone." };
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) delete (m as unknown as Record<string, unknown>)[k];
    else (m as unknown as Record<string, unknown>)[k] = v;
  }
  if (m.kind !== "pass" && m.kind !== "throw") delete m.prop;
  if (m.kind !== "grab" && m.kind !== "pass" && m.kind !== "throw") delete m.until;
  if ((m.kind === "pass" || m.kind === "throw") && !m.prop) {
    const prop = next.subjects.find((s) => !s.group && !(s.asset && findAsset(s.asset, libraryFor(next.library))?.rig));
    if (!prop) return { ok: false, error: "Add a prop to pass or throw." };
    m.prop = prop.id;
  }
  if ((m.kind === "grab" || m.kind === "pass" || m.kind === "throw") && (m.until === undefined || m.until <= m.t)) m.until = r4(Math.min(next.durationSec, m.t + 0.6));
  next.moments!.sort((a, b) => a.t - b.t);
  return check(next);
}

export function removeMoment(scene: SceneSpec, index: number): EditResult {
  const next = clone(scene);
  if (!next.moments?.[index]) return { ok: false, error: "That moment is gone." };
  next.moments.splice(index, 1);
  if (!next.moments.length) delete next.moments;
  return check(next);
}

/** Removes one of the scene's own moves; actions and moments that used it go back to the figure's own motion. */
export function removeMove(scene: SceneSpec, name: string): EditResult {
  const next = clone(scene);
  next.moves = (next.moves ?? []).filter((m) => m.name !== name);
  if (!next.moves.length) delete next.moves;
  for (const s of next.subjects) if (s.clips) { s.clips = s.clips.filter((c) => c.clip !== name); if (!s.clips.length) delete s.clips; }
  for (const m of next.moments ?? []) if (m.move === name) delete m.move;
  return check(next);
}

export function setSubjectKey(scene: SceneSpec, id: string, index: number, patch: Partial<SceneSubjectKey>): EditResult {
  const next = clone(scene);
  const s = next.subjects.find((x) => x.id === id);
  if (!s || !s.keys[index]) return { ok: false, error: "That keyframe is gone." };
  s.keys[index] = { ...s.keys[index]!, ...patch };
  s.keys.sort((a, b) => a.t - b.t);
  return check(next);
}

export function addSubjectKey(scene: SceneSpec, id: string, t: number): EditResult {
  const next = clone(scene);
  const s = next.subjects.find((x) => x.id === id);
  if (!s) return { ok: false, error: "That stand-in is gone." };
  const at = r4(Math.min(next.durationSec, Math.max(0, t)));
  if (s.keys.some((k) => k.t === at)) return { ok: false, error: "There is already a keyframe at that time." };
  const sampled = sampleSubject(s, at);
  s.keys.push({ t: at, pos: [r4(sampled.pos[0]), r4(sampled.pos[1]), r4(sampled.pos[2])], yaw: r4(sampled.yaw) });
  s.keys.sort((a, b) => a.t - b.t);
  return check(next);
}

export function removeSubjectKey(scene: SceneSpec, id: string, index: number): EditResult {
  const next = clone(scene);
  const s = next.subjects.find((x) => x.id === id);
  if (!s) return { ok: false, error: "That stand-in is gone." };
  if (s.keys.length <= 1) return { ok: false, error: "A stand-in needs at least one keyframe." };
  s.keys.splice(index, 1);
  return check(next);
}

export function setCameraKey(scene: SceneSpec, index: number, patch: { t?: number; pos?: Vec3; target?: SceneCameraKey["target"]; lens?: number | null }): EditResult {
  const next = clone(scene);
  const key = next.camera.keys[index];
  if (!key) return { ok: false, error: "That camera keyframe is gone." };
  if (patch.t !== undefined) key.t = patch.t;
  if (patch.pos) key.pos = patch.pos;
  if (patch.target) key.target = patch.target;
  if (patch.lens !== undefined) { if (patch.lens === null) delete key.lens; else key.lens = patch.lens; }
  next.camera.keys.sort((a, b) => a.t - b.t);
  return check(next);
}

export function addCameraKey(scene: SceneSpec, t: number): EditResult {
  const next = clone(scene);
  const at = r4(Math.min(next.durationSec, Math.max(0, t)));
  if (next.camera.keys.some((k) => k.t === at)) return { ok: false, error: "There is already a camera keyframe at that time." };
  const before = [...next.camera.keys].reverse().find((k) => k.t <= at) ?? next.camera.keys[0]!;
  next.camera.keys.push({ ...JSON.parse(JSON.stringify(before)) as SceneCameraKey, t: at });
  next.camera.keys.sort((a, b) => a.t - b.t);
  return check(next);
}

export function removeCameraKey(scene: SceneSpec, index: number): EditResult {
  if (scene.camera.keys.length <= 1) return { ok: false, error: "The camera needs at least one keyframe." };
  const next = clone(scene);
  next.camera.keys.splice(index, 1);
  return check(next);
}

export function setCamera(scene: SceneSpec, patch: { lens?: number; ease?: "linear" | "smooth"; shake?: { amount: number; seed: number } | null }): EditResult {
  const next = clone(scene);
  if (patch.lens !== undefined) next.camera.lens = patch.lens;
  if (patch.ease) next.camera.ease = patch.ease;
  if (patch.shake !== undefined) { if (patch.shake) next.camera.shake = patch.shake; else delete next.camera.shake; }
  return check(next);
}

export function toggleCut(scene: SceneSpec, t: number): EditResult {
  const next = clone(scene);
  const at = r4(t);
  const has = next.cuts.findIndex((c) => Math.abs(c - at) < 0.05);
  if (has >= 0) next.cuts.splice(has, 1); else next.cuts.push(at);
  next.cuts.sort((a, b) => a - b);
  return check(next);
}

export function setNotes(scene: SceneSpec, notes: string): EditResult {
  return check({ ...clone(scene), notes });
}

/** Swaps who is who between two stand-ins: names (and cast links) trade places, paths and actions stay with the figure. */
export function swapNames(scene: SceneSpec, a: string, b: string): EditResult {
  const next = clone(scene);
  const x = next.subjects.find((s) => s.id === a);
  const y = next.subjects.find((s) => s.id === b);
  if (!x || !y || x === y) return { ok: false, error: "Pick two stand-ins to swap." };
  [x.label, y.label] = [y.label, x.label];
  const cx = x.castRef; const cy = y.castRef;
  if (cy) x.castRef = cy; else delete x.castRef;
  if (cx) y.castRef = cx; else delete y.castRef;
  return check(next);
}

/** A one-line summary for the Create section: "6 s · 16:9 · 2 stand-ins · camera: push in". */
export function sceneSummary(scene: SceneSpec): string {
  const cam = scene.camera.keys.length > 1 ? `${scene.camera.keys.length} camera keys` : "fixed camera";
  // "Figure" is also a stand-in style (the Stand-ins picker), so stand-ins with a body are counted as people or animals.
  const rigs = scene.subjects.map((s) => (s.asset ? findAsset(s.asset)?.rig : undefined)).filter((r): r is NonNullable<typeof r> => Boolean(r));
  const people = rigs.filter((r) => r === "person").length;
  const animals = rigs.length - people;
  const kinds = [people ? `${people} ${people === 1 ? "person" : "people"}` : "", animals ? `${animals} animal${animals === 1 ? "" : "s"}` : ""].filter(Boolean).join(", ");
  const things = `${scene.subjects.length} stand-in${scene.subjects.length === 1 ? "" : "s"}${kinds ? ` (${kinds})` : ""}`;
  return `${scene.durationSec} s · ${scene.aspect} · ${things} · ${cam}${scene.cuts.length ? ` · ${scene.cuts.length} cut${scene.cuts.length === 1 ? "" : "s"}` : ""}`;
}

/**
 * A version 1 scene becomes version 2 the first time a library figure or prop is put in it, and a scene moves to the newest
 * library when it gets an asset its own library does not have. Plain blocks keep drawing the same.
 */
function upgraded(scene: SceneSpec, assetId: string): SceneSpec {
  const next = clone(scene);
  if (next.version !== 2) { next.version = 2; next.library = LATEST_LIBRARY.version; }
  else if (!findAsset(assetId, libraryFor(next.library))) next.library = LATEST_LIBRARY.version;
  return next;
}

/** Makes a subject a library figure or prop at its real size (feet kept on the ground), or a plain block again (`null`). */
export function setAsset(scene: SceneSpec, id: string, assetId: string | null): EditResult {
  const next = assetId ? upgraded(scene, assetId) : clone(scene);
  const s = next.subjects.find((x) => x.id === id);
  if (!s) return { ok: false, error: "That stand-in is gone." };
  if (!assetId) {
    for (const k of ["asset", "clips", "bones", "reach", "group", "hold"] as const) delete s[k];
    if (s.facing === "travel") delete s.facing;
    return check(next);
  }
  const asset = findAsset(assetId);
  if (!asset) return { ok: false, error: "That is not in the library." };
  const oldHalf = s.size[1] / 2;
  s.asset = asset.id;
  s.shape = asset.fallback;
  s.size = [...asset.realSize] as Vec3;
  for (const key of s.keys) if (Math.abs(key.pos[1] - oldHalf) < 0.05) key.pos = [key.pos[0], r4(asset.realSize[1] / 2), key.pos[2]];
  if (asset.rig) { s.facing = s.facing ?? "travel"; delete s.hold; } else { delete s.clips; delete s.bones; delete s.reach; }
  if (asset.rig && s.clips) s.clips = s.clips.filter((c) => clipNames(asset.rig!, libraryFor(next.library)).includes(c.clip));
  return check(next);
}

export function addClip(scene: SceneSpec, id: string, t: number): EditResult {
  const next = clone(scene);
  const s = next.subjects.find((x) => x.id === id);
  if (!s) return { ok: false, error: "That stand-in is gone." };
  const at = r4(Math.min(next.durationSec, Math.max(0, t)));
  const clips = s.clips ?? [];
  if (clips.some((c) => c.t === at)) return { ok: false, error: "There is already a clip at that time." };
  s.clips = [...clips, { t: at, clip: "wave" }].sort((a, b) => a.t - b.t);
  return check(next);
}

export function setClip(scene: SceneSpec, id: string, index: number, patch: { t?: number; clip?: string }): EditResult {
  const next = clone(scene);
  const c = next.subjects.find((x) => x.id === id)?.clips?.[index];
  if (!c) return { ok: false, error: "That clip is gone." };
  if (patch.t !== undefined) c.t = patch.t;
  if (patch.clip) c.clip = patch.clip;
  next.subjects.find((x) => x.id === id)!.clips!.sort((a, b) => a.t - b.t);
  return check(next);
}

export function removeClip(scene: SceneSpec, id: string, index: number): EditResult {
  const next = clone(scene);
  const s = next.subjects.find((x) => x.id === id);
  if (!s?.clips?.[index]) return { ok: false, error: "That clip is gone." };
  s.clips.splice(index, 1);
  if (!s.clips.length) delete s.clips;
  return check(next);
}
