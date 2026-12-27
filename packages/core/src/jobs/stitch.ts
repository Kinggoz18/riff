import { parseFinish } from "../editor/finish.js";
import { parseDeliveryCanvas, type DeliveryCanvas } from "../editor/sequence.js";
import { assertStorageKey } from "../storage.js";
import { invalidInput } from "../errors.js";
import { parseClipEffects, validateMusic, validateOverlay, type ClipEffects, type MusicClip, type OverlayClip } from "../editor/effects.js";
import { hashJson, type IncrementalHash } from "../hash.js";
import type { Json } from "../json.js";

export type StitchQuality = "draft" | "final";

export type StitchFrozenOverlay = OverlayClip & { storageKey: string };
export type StitchFrozenMusic = MusicClip & { storageKey: string };

export type StitchFrozenClip = ClipEffects & {
  clipId?: string;
  generationId?: string | null;
  storageKey?: string;
  sourceDurationMs?: number;
  shotId: string;
  assetId: string;
  inMs: number;
  outMs: number | null;
  /** Set when this clip continues straight from the one before it, which ends on this clip's first frame. */
  joinIn?: "continue";
  /** A photo: made into video of `sourceDurationMs` before it joins the cut. */
  still?: true;
};

/**
 * Marks clips that continue straight on from the clip before them: the next shot in the project, a continue cut whose take
 * started from the previous shot's last frame, and no trim on either side of the join. Those joins drop the repeated
 * frame and soften the sound. Imported clips and shots made from text never start from a last frame, so they join as before.
 */
export function markContinueJoins(clips: StitchFrozenClip[], shots: ReadonlyArray<{ id: string; index: number; cut: "continue" | "hard"; startFrom: string }>): StitchFrozenClip[] {
  const byId = new Map(shots.map((shot) => [shot.id, shot]));
  return clips.map((clip, i) => {
    const { joinIn: _old, ...rest } = clip;
    const prev = i > 0 ? clips[i - 1] : undefined;
    const shot = byId.get(clip.shotId), before = prev ? byId.get(prev.shotId) : undefined;
    const joins = shot && before && shot.cut === "continue" && shot.startFrom === "previous" && shot.index === before.index + 1 && prev!.outMs === null && clip.inMs === 0 && !clip.transitionIn && (clip.speed ?? 1) === 1 && (prev!.speed ?? 1) === 1;
    return joins ? { ...rest, joinIn: "continue" as const } : rest;
  });
}

export type StitchPayload = {
  projectId: string;
  shotIds: string[];
  quality: StitchQuality;
  faststart: boolean;
  /** Clip bytes and trims at enqueue. Later shot edits do not change this job. */
  clips?: StitchFrozenClip[];
  sequenceRevision?: number;
  canvas?: DeliveryCanvas | null;
  /** Second video track and sound track, frozen with the media they play. */
  overlays?: StitchFrozenOverlay[];
  music?: StitchFrozenMusic[];
  /** Finishing steps for the export. Absent means none, so earlier jobs and exports stay as they were. */
  finish?: import("../editor/finish.js").FinishOptions;
  /** A Planner cut's mix: its room tone, the loudness it is delivered at, and what its sound is checked against. Absent on Editor exports. */
  mix?: StitchMix;
  /** Join at the clips' own frame rate where they share one: every cut the Planner makes. Absent joins at the app's. */
  ownRate?: true;
};

export type StitchMix = {
  /** The level of the room-tone bed made locally under the whole cut (linear, 0 to 1). Absent for none. */
  roomTone?: number;
  /** The loudness the cut is delivered at, in LUFS. */
  loudness?: number;
  /** What the finished cut's sound is checked against. */
  check?: import("../qa/sound.js").SoundExpect;
  /** Spoken lines of clips that carry their own sound, by clip: captions are placed on the speech measured in each. */
  spoken?: Array<{ clip: number; lines: string[]; /** Where in the clip as it is cut each line has its turn, in ms, for a shot cut between angles (`lineTurns`). */ turns?: Array<[number, number]>; /** False when captions are off: the speech is still measured, for the first word. */ caption?: boolean }>;
};

function parseMix(raw: unknown): StitchMix | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const row = raw as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
  const check = row.check && typeof row.check === "object" && !Array.isArray(row.check) ? (row.check as Record<string, unknown>) : null;
  const spoken = Array.isArray(row.spoken) ? row.spoken.flatMap((item) => {
    const r = item as { clip?: unknown; lines?: unknown; turns?: unknown; caption?: unknown } | null;
    if (!r || typeof r.clip !== "number" || !Number.isInteger(r.clip) || r.clip < 0 || !Array.isArray(r.lines)) return [];
    // A line and its turn stay together, whatever is left out.
    const turnAt = (i: number) => { const turn = Array.isArray(r.turns) ? (r.turns[i] as unknown) : null; return Array.isArray(turn) && num(turn[0]) !== undefined && num(turn[1]) !== undefined && turn[1] > turn[0] ? ([Math.max(0, Math.round(turn[0])), Math.round(turn[1])] as [number, number]) : null; };
    const said = r.lines.flatMap((line, i) => (typeof line === "string" && line.trim() ? [{ line: line.slice(0, 600), turn: turnAt(i) }] : []));
    if (!said.length) return [];
    return [{ ...(r.caption === false ? { caption: false } : {}), clip: r.clip, lines: said.map((one) => one.line), ...(said.every((one) => one.turn) ? { turns: said.map((one) => one.turn!) } : {}) }];
  }) : [];
  const roomTone = num(row.roomTone), loudness = num(row.loudness);
  const mix: StitchMix = {
    ...(roomTone !== undefined && roomTone > 0 && roomTone <= 0.1 ? { roomTone } : {}),
    ...(loudness !== undefined && loudness <= -5 && loudness >= -40 ? { loudness } : {}),
    ...(check && num(check.target) !== undefined ? { check: { target: num(check.target)!, hook: check.hook === true, firstVoiceMs: num(check.firstVoiceMs) ?? null, unvoiced: Math.max(0, Math.round(num(check.unvoiced) ?? 0)), unsynced: Math.max(0, Math.round(num(check.unsynced) ?? 0)), silentByChoice: check.silentByChoice === true } } : {}),
    ...(spoken.length ? { spoken } : {}),
  };
  return Object.keys(mix).length ? mix : undefined;
}

/** A continue join that moves more than this (0 to 100) is listed on Render as a jump. */
export const JOIN_JUMP_LIMIT = 12;

export type StitchResult = {
  assetId: string;
  artifactSha256: string;
  /** Each continue join, measured after joining: the shot it continues into and how far the picture jumps. */
  joins?: Array<{ shotId: string; fromShotId: string; jump: number }>;
  /** One plain line when finishing kept something as it was ("Kept the original picture: the grade softened it."). */
  finishNote?: string;
  /** A Planner cut's sound, measured after joining, and what is wrong with it (empty when nothing is). */
  sound?: { silenceShare: number; longestSilenceSec: number; lufs: number | null; problems: Array<{ id: string; problem: string }> };
};

export type StitchCheckpoint = {
  phase?: string;
  tmpKey?: string;
};

export function emptyStitchPayload(): StitchPayload {
  return { projectId: "", shotIds: [], quality: "draft", faststart: true };
}

function parseFrozenClips(raw: unknown): StitchFrozenClip[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const clips: StitchFrozenClip[] = [];
  for (const row of raw) {
    if (!row || typeof row !== "object" || Array.isArray(row)) continue;
    const rec = row as Record<string, unknown>;
    const shotId = typeof rec.shotId === "string" ? rec.shotId : "";
    const assetId = typeof rec.assetId === "string" ? rec.assetId : "";
    if (!shotId || !assetId) continue;
    const inMs = typeof rec.inMs === "number" && Number.isFinite(rec.inMs) ? Math.max(0, Math.round(rec.inMs)) : 0;
    const outMs =
      rec.outMs === null
        ? null
        : typeof rec.outMs === "number" && Number.isFinite(rec.outMs)
          ? Math.max(0, Math.round(rec.outMs))
          : null;
    const storageKey = typeof rec.storageKey === "string" ? rec.storageKey : undefined;
    if (storageKey) assertStorageKey(storageKey);
    const clipId = typeof rec.clipId === "string" && rec.clipId ? rec.clipId : undefined;
    if (clipId && (!Number.isSafeInteger(rec.inMs) || Number(rec.inMs) < 0 || !(rec.outMs === null || Number.isSafeInteger(rec.outMs) && Number(rec.outMs) > Number(rec.inMs)))) throw invalidInput("The frozen clip range is not valid.", "Review the source trim before exporting.");
    const sourceDurationMs = typeof rec.sourceDurationMs === "number" && Number.isSafeInteger(rec.sourceDurationMs) && rec.sourceDurationMs > 0 ? rec.sourceDurationMs : undefined;
    if (clipId && (outMs !== null && outMs <= inMs || sourceDurationMs !== undefined && (inMs >= sourceDurationMs || (outMs ?? sourceDurationMs) > sourceDurationMs))) throw invalidInput("The frozen clip range is not valid.", "Review the source trim before exporting.");
    const effects = parseClipEffects(rec);
    if (rec.still === true && sourceDurationMs === undefined) throw invalidInput("The photo's length is not valid.", "Export the edit again.");
    clips.push({ shotId, assetId, inMs, outMs, ...effects, ...(rec.still === true ? { still: true as const } : {}), ...(rec.joinIn === "continue" ? { joinIn: "continue" as const } : {}), ...(clipId ? { clipId } : {}), ...(storageKey ? { storageKey } : {}), ...(sourceDurationMs ? { sourceDurationMs } : {}), ...(rec.generationId === null || typeof rec.generationId === "string" ? { generationId: rec.generationId as string | null } : {}) });
  }
  return clips.length > 0 ? clips : undefined;
}

function parseFrozenTracks<T extends { assetId: string; storageKey: string }>(raw: unknown, validate: (row: T) => void): T[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) throw invalidInput("The frozen tracks are not valid.", "Reload the edit before exporting.");
  const rows = raw.map(row => {
    const clip = row as T;
    validate(clip);
    if (typeof clip.storageKey !== "string") throw invalidInput("The frozen tracks are not valid.", "Reload the edit before exporting.");
    assertStorageKey(clip.storageKey);
    return { ...clip };
  });
  return rows.length ? rows : undefined;
}

export function assertStitchPayload(raw: unknown): StitchPayload {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw invalidInput("The stitch job is not valid.", "Try again.");
  const row = raw as Record<string, unknown>;
  const projectId = typeof row.projectId === "string" ? row.projectId : "";
  if (!projectId) throw invalidInput("The stitch job is not valid.", "Try again.");
  const shotIds = Array.isArray(row.shotIds) ? row.shotIds.filter((id): id is string => typeof id === "string" && id.length > 0) : [];
  const quality: StitchQuality = row.quality === "final" ? "final" : "draft";
  const clips = parseFrozenClips(row.clips);
  if (row.sequenceRevision !== undefined) {
    if (!Number.isSafeInteger(row.sequenceRevision) || Number(row.sequenceRevision) < 0 || !clips || clips.length !== shotIds.length || clips.some((clip, index) => !clip.clipId || !clip.storageKey || !clip.sourceDurationMs || clip.shotId !== shotIds[index]) || new Set(clips.map(clip => clip.clipId)).size !== clips.length) throw invalidInput("The frozen sequence is not valid.", "Reload the edit before exporting.");
  }
  const overlays = parseFrozenTracks<StitchFrozenOverlay>(row.overlays, validateOverlay);
  const music = parseFrozenTracks<StitchFrozenMusic>(row.music, validateMusic);
  return { ...(row.ownRate === true ? { ownRate: true as const } : {}), ...(overlays ? { overlays } : {}), ...(music ? { music } : {}), ...(row.canvas !== undefined ? { canvas: parseDeliveryCanvas(row.canvas) } : {}), projectId, shotIds, quality, faststart: row.faststart !== false, ...(parseFinish(row.finish) ? { finish: parseFinish(row.finish)! } : {}), ...(parseMix(row.mix) ? { mix: parseMix(row.mix)! } : {}), ...(clips ? { clips } : {}), ...(typeof row.sequenceRevision === "number" && Number.isSafeInteger(row.sequenceRevision) && row.sequenceRevision >= 0 ? { sequenceRevision: row.sequenceRevision } : {}) };
}

export type StitchTrim = { inMs: number; outMs: number | null };

/** One key per cut made: the same clips, words on them, sounds, finish and mix reuse a finished export; changing any of them makes a new one. */
export function stitchIdempotencyKey(
  payload: StitchPayload,
  assetIds: string[],
  hash: IncrementalHash,
  trims: StitchTrim[] = [],
): string {
  const digest = hashJson(
    { ...(payload.ownRate ? { ownRate: true } : {}), ...(payload.canvas ? { canvas: payload.canvas } : {}), projectId: payload.projectId, quality: payload.quality, shotIds: payload.shotIds, assetIds, trims, ...(payload.clips?.some((clip) => clip.texts?.length) ? { texts: payload.clips.map((clip) => clip.texts ?? []) } : {}), ...(payload.sequenceRevision !== undefined ? { sequenceRevision: payload.sequenceRevision, clips: payload.clips } : {}), ...(payload.overlays ? { overlays: payload.overlays } : {}), ...(payload.music ? { music: payload.music } : {}), ...(payload.finish ? { finish: payload.finish } : {}), ...(payload.mix ? { mix: payload.mix } : {}) } as unknown as Json,
    hash,
  );
  return `stitch:${payload.projectId}:${payload.quality}:${digest}`.slice(0, 200);
}
