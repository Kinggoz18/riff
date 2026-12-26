import { conflict, invalidInput, isRiffError, notFound } from "../errors.js";
import { mergeClipEffects, outputMs, settleClipEffects, validateClipEffects, validateMusic, validateOverlay, validateTracks, type ClipEffects, type MusicClip, type OverlayClip } from "./effects.js";

export type SequenceClip = ClipEffects & {
  id: string;
  shotId: string | null;
  generationId: string | null;
  assetId: string | null;
  title: string;
  /** Legacy uses follow a newly selected authored take until independently edited. */
  followShot?: boolean;
  sourceDurationMs: number;
  trimInMs: number;
  trimOutMs: number | null;
  /** Original bounds when a legacy range exceeded the playable source. */
  legacyTrim?: { trimInMs: number; trimOutMs: number | null };
  /**
   * A photo on the timeline: it holds for as long as its trim says, made into video when the edit is exported. Its source
   * runs `STILL_SOURCE_MS`, so its length is set and trimmed like any clip's.
   */
  media?: "still";
};

/** How long a photo may hold on the timeline, and how long it holds when first added. */
export const STILL_SOURCE_MS = 60_000;
export const STILL_DEFAULT_MS = 3_000;
export type DeliveryCanvas = { width: number; height: number; fit: "crop" | "pad" };
export type SequenceSnapshot = { clips: SequenceClip[]; canvas: DeliveryCanvas | null; overlays: OverlayClip[]; music: MusicClip[] };
export type Sequence = SequenceSnapshot & { projectId: string; revision: number; canUndo: boolean; canRedo: boolean };
export type SequenceHistory = SequenceSnapshot & { applications?: string[]; revision: number; past: SequenceSnapshot[]; future: SequenceSnapshot[] };
export type SequenceEdit =
  | { action: "add"; clip: SequenceClip; at?: number }
  | { action: "remove"; clipId: string }
  | { action: "duplicate"; clipId: string; newId: string }
  | { action: "split"; clipId: string; newId: string; atMs: number }
  | { action: "move"; clipId: string; toIndex: number }
  | { action: "trim"; clipId: string; trimInMs: number; trimOutMs: number | null }
  | { action: "replace"; clipId: string; assetId: string; generationId: string | null; sourceDurationMs: number }
  | { action: "canvas"; canvas: DeliveryCanvas | null }
  | { action: "effects"; clipId: string; effects: Record<string, unknown> }
  | { action: "overlayAdd"; overlay: OverlayClip }
  | { action: "overlayUpdate"; overlayId: string; patch: Record<string, unknown> }
  | { action: "overlayRemove"; overlayId: string }
  | { action: "musicAdd"; music: MusicClip }
  | { action: "musicUpdate"; musicId: string; patch: Record<string, unknown> }
  | { action: "musicRemove"; musicId: string }
  | { action: "undo" }
  | { action: "redo" };

const copy = (clips: SequenceClip[]) => clips.map(clip => ({ ...clip, ...(clip.legacyTrim ? { legacyTrim: { ...clip.legacyTrim } } : {}) }));
const EMPTY_TRACKS = { overlays: [] as OverlayClip[], music: [] as MusicClip[] };
const integer = (value: number) => Number.isSafeInteger(value);

/** Explicit local delivery sizing; bounded even dimensions are required by the video encoder. */
export function parseDeliveryCanvas(raw: unknown): DeliveryCanvas | null {
  if (raw === null) return null;
  if (!raw || typeof raw !== "object" || !("width" in raw) || !("height" in raw) || !("fit" in raw)) throw invalidInput("The output canvas is not valid.", "Choose Crop or Pad and even dimensions from 64 to 4096 pixels.");
  const { width, height, fit } = raw;
  if (typeof width !== "number" || typeof height !== "number" || !integer(width) || !integer(height) || width < 64 || height < 64 || width > 4096 || height > 4096 || width % 2 !== 0 || height % 2 !== 0 || width * height > 4096 * 2160 || (fit !== "crop" && fit !== "pad")) throw invalidInput("The output canvas is not valid.", "Use Crop or Pad with even dimensions from 64 to 4096 pixels and at most 8847360 pixels.");
  return { width, height, fit };
}

const snapshot = (state: SequenceSnapshot): SequenceSnapshot => ({ clips: copy(state.clips), canvas: state.canvas ? { ...state.canvas } : null, overlays: (state.overlays ?? []).map(clip => ({ ...clip })), music: (state.music ?? []).map(clip => ({ ...clip })) });

/** Stored clip-array history is upgraded once into the same clip/canvas snapshot shape. */
export function normalizeSequenceHistory(raw: unknown): SequenceHistory {
  if (!raw || typeof raw !== "object" || !("revision" in raw) || typeof raw.revision !== "number" || !integer(raw.revision) || raw.revision < 0 || !("past" in raw) || !Array.isArray(raw.past) || !("future" in raw) || !Array.isArray(raw.future)) throw invalidInput("The sequence history is not valid.", "Reload the edit.");
  const readSnapshot = (value: unknown): SequenceSnapshot => {
    const row = Array.isArray(value) ? { clips: value, canvas: null } : value;
    if (!row || typeof row !== "object" || !("clips" in row) || !Array.isArray(row.clips)) throw invalidInput("The sequence history is not valid.", "Reload the edit.");
    const clips = row.clips as SequenceClip[];
    validateSequenceClips(clips);
    const overlays = "overlays" in row && Array.isArray(row.overlays) ? row.overlays as OverlayClip[] : [];
    const music = "music" in row && Array.isArray(row.music) ? row.music as MusicClip[] : [];
    validateTracks(overlays, music);
    return { clips: copy(clips), canvas: parseDeliveryCanvas("canvas" in row ? row.canvas : null), overlays: overlays.map(clip => ({ ...clip })), music: music.map(clip => ({ ...clip })) };
  };
  const applications = "applications" in raw ? raw.applications : undefined;
  if (applications !== undefined && (!Array.isArray(applications) || applications.some(id => typeof id !== "string"))) throw invalidInput("The sequence history is not valid.", "Reload the edit.");
  return { ...readSnapshot(raw), revision: raw.revision, past: raw.past.map(readSnapshot), future: raw.future.map(readSnapshot), ...(applications ? { applications: applications as string[] } : {}) };
}

export function validateSequenceClips(clips: SequenceClip[]): void {
  if (!Array.isArray(clips)) throw invalidInput("The sequence is not valid.", "Reload the edit.");
  const ids = new Set<string>();
  let previousMs: number | null = null;
  for (const [index, clip] of clips.entries()) {
    if (!clip || typeof clip.id !== "string" || !clip.id || ids.has(clip.id)) throw invalidInput("The clip id is not valid.", "Reload the edit.");
    ids.add(clip.id);
    for (const id of [clip.shotId, clip.assetId, clip.generationId]) if (id !== null && (typeof id !== "string" || !id)) throw invalidInput("The clip is not valid.", "Reload the edit.");
    if (typeof clip.title !== "string" || !clip.title.trim()) throw invalidInput("The clip needs a name.", "Name the clip.");
    if (clip.followShot !== undefined && typeof clip.followShot !== "boolean") throw invalidInput("The clip selection is not valid.", "Reload the edit.");
    if (clip.media !== undefined && clip.media !== "still") throw invalidInput("The clip is not valid.", "Reload the edit.");
    const end = clip.trimOutMs ?? clip.sourceDurationMs;
    if (!integer(clip.sourceDurationMs) || clip.sourceDurationMs < 1 || !integer(clip.trimInMs) || clip.trimInMs < 0 || !integer(end) || end > clip.sourceDurationMs || end <= clip.trimInMs) {
      throw invalidInput("The trim is outside this clip.", "Keep In and Out inside the source, with Out after In.");
    }
    if (clip.generationId && !clip.assetId) throw invalidInput("The selected take has no media.", "Choose a finished take.");
    validateClipEffects(clip, index, previousMs);
    previousMs = outputMs(clip.trimInMs, clip.trimOutMs, clip.sourceDurationMs, clip.speed);
  }
}

export function sequenceView(projectId: string, history: SequenceHistory): Sequence {
  return { projectId, revision: history.revision, ...snapshot(history), canUndo: history.past.length > 0, canRedo: history.future.length > 0 };
}

/** Dense single-track edits ripple: ranges/order change; source media and authored shots do not. */
export function applySequenceEdit(history: SequenceHistory, expectedRevision: number, edit: SequenceEdit): SequenceHistory {
  if (!edit || typeof edit !== "object" || !["add", "remove", "duplicate", "split", "move", "trim", "replace", "canvas", "effects", "overlayAdd", "overlayUpdate", "overlayRemove", "musicAdd", "musicUpdate", "musicRemove", "undo", "redo"].includes(edit.action)) throw invalidInput("The sequence action is not valid.", "Choose an edit action.");
  if (!integer(expectedRevision) || expectedRevision < 0) throw invalidInput("The sequence revision is not valid.", "Reload the edit.");
  if (history.revision !== expectedRevision) throw conflict("The edit changed in another window.", "Reload the sequence before saving this change.");
  if (edit.action === "undo" || edit.action === "redo") {
    const stack = edit.action === "undo" ? history.past : history.future;
    const restored = stack.at(-1);
    if (!restored) throw invalidInput(edit.action === "undo" ? "There is no edit to undo." : "There is no edit to redo.", "");
    return { ...history, revision: history.revision + 1, ...snapshot(restored), past: edit.action === "undo" ? history.past.slice(0, -1) : [...history.past, snapshot(history)], future: edit.action === "undo" ? [...history.future, snapshot(history)] : history.future.slice(0, -1) };
  }
  const clips = copy(history.clips);
  const canvas = edit.action === "canvas" ? parseDeliveryCanvas(edit.canvas) : history.canvas;
  let overlays = (history.overlays ?? EMPTY_TRACKS.overlays).map(clip => ({ ...clip }));
  let music = (history.music ?? EMPTY_TRACKS.music).map(clip => ({ ...clip }));
  if (edit.action === "canvas") {
    if (JSON.stringify(canvas) === JSON.stringify(history.canvas)) return history;
  } else if (edit.action === "overlayAdd") overlays = [...overlays, { ...edit.overlay }];
  else if (edit.action === "overlayUpdate" || edit.action === "overlayRemove") {
    const at = overlays.findIndex(clip => clip.id === edit.overlayId);
    if (at < 0) throw notFound("The overlay");
    if (edit.action === "overlayRemove") overlays.splice(at, 1);
    else overlays[at] = { ...overlays[at]!, ...trackPatch(edit.patch, ["title", "trimInMs", "trimOutMs", "startMs", "x", "y", "scale", "opacity", "volume"]) };
  } else if (edit.action === "musicAdd") music = [...music, { ...edit.music }];
  else if (edit.action === "musicUpdate" || edit.action === "musicRemove") {
    const at = music.findIndex(clip => clip.id === edit.musicId);
    if (at < 0) throw notFound("The sound clip");
    if (edit.action === "musicRemove") music.splice(at, 1);
    else music[at] = { ...music[at]!, ...trackPatch(edit.patch, ["title", "trimInMs", "trimOutMs", "startMs", "volume"]) };
  } else if (edit.action === "add") {
    const at = edit.at ?? clips.length;
    if (!integer(at) || at < 0 || at > clips.length) throw invalidInput("That position is not valid.", "Choose a place in the sequence.");
    clips.splice(at, 0, { ...edit.clip });
  } else {
    const index = clips.findIndex(clip => clip.id === edit.clipId);
    const clip = clips[index];
    if (!clip) throw notFound("The sequence clip");
    if (edit.action === "effects") clips[index] = mergeClipEffects(clip, edit.effects);
    else if (edit.action === "remove") clips.splice(index, 1);
    else if (edit.action === "duplicate") clips.splice(index + 1, 0, { ...clip, id: edit.newId, followShot: false });
    else if (edit.action === "split") {
      const end = clip.trimOutMs ?? clip.sourceDurationMs;
      if (!integer(edit.atMs) || edit.atMs <= clip.trimInMs || edit.atMs >= end) throw invalidInput("Split inside the selected clip.", "Move the playhead away from the clip edges.");
      clips.splice(index, 1, { ...clip, trimOutMs: edit.atMs, followShot: false }, { ...clip, id: edit.newId, trimInMs: edit.atMs, followShot: false });
    } else if (edit.action === "move") {
      if (!integer(edit.toIndex) || edit.toIndex < 0 || edit.toIndex >= clips.length) throw invalidInput("That position is not valid.", "Choose a place in the sequence.");
      clips.splice(index, 1); clips.splice(edit.toIndex, 0, clip);
    } else if (edit.action === "trim") clips[index] = { ...clip, legacyTrim: undefined, trimInMs: edit.trimInMs, trimOutMs: edit.trimOutMs };
    else if (edit.action === "replace") {
      // A new take may be shorter (an improved clip cut sooner). A trim it no longer reaches opens to the take's own edges.
      const out = clip.trimOutMs !== null && clip.trimOutMs > edit.sourceDurationMs ? null : clip.trimOutMs;
      const trimInMs = clip.trimInMs >= (out ?? edit.sourceDurationMs) ? 0 : clip.trimInMs;
      clips[index] = { ...clip, assetId: edit.assetId, generationId: edit.generationId, sourceDurationMs: edit.sourceDurationMs, trimInMs, trimOutMs: out, followShot: false };
    }
  }
  const settled = edit.action === "effects" || edit.action.startsWith("overlay") || edit.action.startsWith("music") || edit.action === "canvas" ? clips : settleClipEffects(clips);
  validateSequenceClips(settled);
  validateTracks(overlays, music);
  if (JSON.stringify(settled) === JSON.stringify(history.clips) && JSON.stringify(canvas) === JSON.stringify(history.canvas) && JSON.stringify(overlays) === JSON.stringify(history.overlays ?? []) && JSON.stringify(music) === JSON.stringify(history.music ?? [])) return history;
  return { ...history, revision: history.revision + 1, clips: settled, canvas, overlays, music, past: [...history.past, snapshot(history)], future: [] };
}

function trackPatch(patch: Record<string, unknown>, allowed: string[]): Record<string, unknown> {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) throw invalidInput("The change is not valid.", "Reload the edit.");
  for (const key of Object.keys(patch)) if (!allowed.includes(key)) throw invalidInput("That setting cannot change.", "Reload the edit.");
  return patch;
}

/** Overlay and sound clips must be owned videos whose length still matches the stored source length. */
export function validateTrackLinks(ownerId: string, tracks: { overlays: OverlayClip[]; music: MusicClip[] }, asset: (id: string) => import("../types.js").Asset | null, historical: Array<{ assetId: string }> = []): void {
  const known = new Set(historical.map(clip => clip.assetId));
  const check = (clip: { assetId: string; sourceDurationMs: number }, kinds: ReadonlyArray<string>) => {
    const found = asset(clip.assetId);
    if (!found) { if (known.has(clip.assetId)) return; throw invalidInput("This clip is missing.", "Choose another clip."); }
    if (found.ownerId !== ownerId || !kinds.includes(found.kind)) throw invalidInput("The clip does not belong to this edit.", kinds.includes("audio") ? "Choose an owned clip or sound." : "Choose an owned video.");
    if (found.durationSec && Math.round(found.durationSec * 1000) !== clip.sourceDurationMs) throw invalidInput("The clip duration changed.", "Add it again.");
  };
  // The sound track takes an owned clip or an uploaded sound; an overlay takes a video, or a photo marked as one.
  for (const clip of tracks.overlays) check(clip, clip.media === "still" ? ["image"] : ["video"]);
  for (const clip of tracks.music) check(clip, ["video", "audio"]);
}
export { validateOverlay, validateMusic };

/** Validate stored lineage using records supplied by a repository's atomic write. */
export function validateSequenceLinks(ownerId: string, projectId: string, clips: SequenceClip[], records: {
  asset: (id: string) => import("../types.js").Asset | null;
  generation: (id: string) => import("../types.js").Generation | null;
  shot: (id: string) => import("../types.js").Shot | null;
}, historical: SequenceClip[] = []): void {
  const knownAssets = new Set(historical.map(clip => clip.assetId));
  const knownGenerations = new Set(historical.map(clip => clip.generationId));
  const knownShots = new Set(historical.map(clip => clip.shotId));
  for (const clip of clips) {
    if (clip.shotId) {
      const shot = records.shot(clip.shotId);
      if (shot ? shot.projectId !== projectId : !knownShots.has(clip.shotId)) throw invalidInput("The shot does not belong to this edit.", "Choose a shot from this project.");
    }
    if (!clip.assetId && !clip.shotId) throw invalidInput("The clip has no media.", "Choose a Library clip.");
    if (clip.assetId) {
      const asset = records.asset(clip.assetId);
      const provenance = clip.generationId ? records.generation(clip.generationId) : null;
      const ownedMissingOutput = provenance?.ownerId === ownerId && provenance.outputAssetId === clip.assetId;
      if (!asset && !knownAssets.has(clip.assetId) && !ownedMissingOutput) throw invalidInput("This clip is missing.", "Choose another clip.");
      if (asset && (asset.ownerId !== ownerId || asset.kind !== (clip.media === "still" ? "image" : "video"))) throw invalidInput("The clip does not belong to this edit.", "Choose an owned video or photo.");
      if (clip.media === "still" && clip.sourceDurationMs !== STILL_SOURCE_MS) throw invalidInput("The photo's length is not valid.", "Add the photo again.");
      if (clip.media !== "still" && asset?.durationSec && Math.round(asset.durationSec * 1000) !== clip.sourceDurationMs) throw invalidInput("The clip duration changed.", "Reload the source before trimming.");
      if (clip.media !== "still" && asset && !asset.durationSec && !knownAssets.has(clip.assetId)) throw invalidInput("The clip duration is missing.", "Import the clip again.");
    }
    if (clip.generationId) {
      const generation = records.generation(clip.generationId);
      if (generation ? generation.ownerId !== ownerId || generation.outputAssetId !== clip.assetId : !knownGenerations.has(clip.generationId)) throw invalidInput("That take is not valid for this clip.", "Choose a finished owned take.");
    }
  }
}

/** Selecting an authored take updates only its still-linked legacy uses; independent edits stay frozen. */
export function refreshSequenceTake(history: SequenceHistory, shotId: string, previousGenerationId: string | null, take: { generationId: string; assetId: string; sourceDurationMs: number }): SequenceHistory {
  let changed = false;
  const clips = history.clips.map(clip => {
    if (clip.shotId !== shotId || clip.followShot === false || (clip.generationId !== previousGenerationId && clip.assetId !== null)) return clip;
    const next = { ...clip, ...take };
    try { validateSequenceClips([next]); } catch { return clip; }
    changed = true; return next;
  });
  return changed ? { ...history, revision: history.revision + 1, clips: copy(clips), past: [...history.past, snapshot(history)], future: [] } : history;
}

/** The names Riff gives a shot itself: its number when it was made, "Shot 3", and "Shot 3 copy" for a copy of that one. */
const OWN_NAME = /^Shot \d+(?: copy)*$/;

/**
 * What a shot, or a clip of it, is called now. A name Riff gave follows the shot's place in the film, as the Planner numbers it: shots
 * are added, moved and copied after it is saved. One somebody typed stays, and so does any whose shot is gone.
 */
export function shotName(name: string, shot: { index: number } | null | undefined): string {
  return shot && OWN_NAME.test(name) ? `Shot ${shot.index + 1}` : name;
}

/** Backwards mapping retains the original range when it needs an explicit review. */
export function sequenceClipForShot(shot: import("../types.js").Shot, generation: import("../types.js").Generation | null, asset: import("../types.js").Asset | null): SequenceClip {
  const video = generation?.kind === "video" ? generation : null;
  const duration = Math.max(1, Math.round((video && asset?.kind === "video" ? asset.durationSec ?? shot.durationSec : shot.durationSec) * 1000));
  const out = shot.trimOutMs === null ? null : Math.min(duration, Math.max(1, shot.trimOutMs));
  const start = Math.min(Math.max(0, shot.trimInMs), (out ?? duration) - 1);
  const adjusted = start !== shot.trimInMs || out !== shot.trimOutMs;
  return { id: shot.id, shotId: shot.id, assetId: video?.outputAssetId ?? null, generationId: video?.outputAssetId ? video.id : null, title: shot.title || "Clip", followShot: true,
    sourceDurationMs: duration, trimInMs: start, trimOutMs: out, ...(adjusted ? { legacyTrim: { trimInMs: shot.trimInMs, trimOutMs: shot.trimOutMs } } : {}) };
}

/**
 * Where a shot's clips go among those of the other shots, so they play where the shot is in `film`: after the nearest shot before it
 * that is on the timeline (the last piece of a split one), else before the nearest one after it, else last.
 */
function placeInFilm(clips: readonly SequenceClip[], shotId: string | null, film: readonly string[]): number {
  const place = film.indexOf(shotId ?? ""), there = (id: string) => clips.some((row) => row.shotId === id);
  const before = film.slice(0, Math.max(0, place)).findLast(there), after = film.slice(place + 1).find(there);
  return before !== undefined ? clips.findLastIndex((row) => row.shotId === before) + 1 : after !== undefined ? clips.findIndex((row) => row.shotId === after) : clips.length;
}

/**
 * New authored shots receive one default use; history prevents a removed use from reappearing. `film` is every shot of the film in
 * order, this one with them: the film's last shot goes last, any other where it is in the film (`placeInFilm`). Clips that are there
 * stay where they are.
 */
export function appendAuthoredClip(history: SequenceHistory, clip: SequenceClip, film: readonly string[]): SequenceHistory {
  if ([...history.clips, ...history.past.flatMap(state => state.clips), ...history.future.flatMap(state => state.clips)].some(row => row.shotId === clip.shotId)) return history;
  const at = clip.shotId === film.at(-1) ? history.clips.length : placeInFilm(history.clips, clip.shotId, film);
  return applySequenceEdit(history, history.revision, { action: "add", clip, at });
}

/**
 * A shot moved in the film takes its clips on the timeline with it, as one change to undo. `before` and `after` are the film's shots in
 * order, before the move and after it. Only a timeline that still played in the film's order follows it: one somebody put in an order
 * of their own stays as it is. Clips of no shot in the film (uploads, photos) stay beside their neighbours, and one put between two
 * pieces of the shot goes with them.
 */
export function moveAuthoredClips(history: SequenceHistory, shotId: string, before: readonly string[], after: readonly string[]): SequenceHistory {
  const playsAs = (film: readonly string[]) => history.clips.map((row) => film.indexOf(row.shotId ?? "")).filter((place) => place >= 0).every((place, i, all) => i === 0 || all[i - 1]! <= place);
  const from = history.clips.findIndex((row) => row.shotId === shotId), to = history.clips.findLastIndex((row) => row.shotId === shotId) + 1;
  if (from < 0 || !playsAs(before) || playsAs(after)) return history;
  const rest = [...history.clips.slice(0, from), ...history.clips.slice(to)], at = placeInFilm(rest, shotId, after);
  const clips = settleClipEffects(copy([...rest.slice(0, at), ...history.clips.slice(from, to), ...rest.slice(at)]));
  validateSequenceClips(clips);
  return { ...history, revision: history.revision + 1, clips, past: [...history.past, snapshot(history)], future: [] };
}

/** Terminal callbacks are applied once even if completion is replayed after an undo/restart. */
export function completeSequenceTake(history: SequenceHistory, applicationId: string, clipId: string, previousGenerationId: string | null, take: { generationId: string; assetId: string; sourceDurationMs: number }): SequenceHistory {
  if (history.applications?.includes(applicationId)) return history;
  if (!applicationId) throw invalidInput("The take application is not valid.", "Reload the edit.");
  const marked = { ...history, applications: [...history.applications ?? [], applicationId] };
  const clip = history.clips.find(clip => clip.id === clipId);
  if (clip && clip.generationId === previousGenerationId) {
    try { return applySequenceEdit(marked, history.revision, { action: "replace", clipId, ...take }); }
    catch (error) { if (!isRiffError(error, "invalid_input")) throw error; /* Shorter takes remain available without changing the trim. */ }
  }
  return { ...marked, revision: history.revision + 1 };
}

const DEFAULT_CANVAS: Record<string, [number, number]> = { "16:9": [1920, 1080], "9:16": [1080, 1920], "1:1": [1080, 1080], "4:5": [1080, 1350], "4:3": [1440, 1080], "3:4": [1080, 1440], "21:9": [2520, 1080] };

/** The delivery canvas a project's chosen format implies, used until a person sets one in the Editor. */
export function defaultCanvasFor(aspectRatio: string): DeliveryCanvas | null {
  const size = DEFAULT_CANVAS[aspectRatio];
  return size ? { width: size[0], height: size[1], fit: "pad" } : null;
}
