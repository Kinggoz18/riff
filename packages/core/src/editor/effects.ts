import { invalidInput } from "../errors.js";

/** Pan and zoom inside the picture before it is fitted to the canvas. x and y place the crop window (0 left/top, 1 right/bottom). */
export type ClipCrop = { zoom: number; x: number; y: number };
/**
 * The faces text can be set in. Each is drawn in the preview with the app's own web font and in an export with a font file
 * made from it (`packages/local/assets/fonts`), so both look the same on any machine.
 */
export const TEXT_FONTS = {
  sans: { label: "Riff Sans", family: "Riff Text Sans", file: "saira-extrabold.ttf", css: "\"Saira\", sans-serif", weight: 800 },
  display: { label: "Display", family: "Riff Text Display", file: "chakra-petch-semibold.ttf", css: "\"Chakra Petch\", sans-serif", weight: 600 },
  mono: { label: "Mono", family: "Riff Text Mono", file: "jetbrains-mono-medium.ttf", css: "\"JetBrains Mono\", monospace", weight: 500 },
} as const;
export type TextFont = keyof typeof TEXT_FONTS;
/** How text stands off the picture: an outline all round, a soft shadow, a dark box behind it, or as it is. */
export const TEXT_STYLES = ["outline", "shadow", "box", "plain"] as const;
export type TextStyle = (typeof TEXT_STYLES)[number];
/**
 * Text shown over a clip. Times are on the clip's own output timeline, after speed. x and y place the centre of the text.
 * `font` and `style` are left out for the first face (Riff Sans) and an outline, as text was before they could be chosen.
 */
export type ClipText = { id: string; text: string; startMs: number; endMs: number; x: number; y: number; size: number; color: string; font?: TextFont; style?: TextStyle };
export type TransitionKind = "fade" | "dissolve" | "wipeleft" | "slideup";
/** How a clip comes in from the one before it. Overlaps the two clips, so the edit gets shorter by this much. */
export type ClipTransition = { kind: TransitionKind; durationMs: number };
/** How this clip sits in a canvas whose shape differs from its own: bars around it, or filled and cropped. Absent follows the canvas. */
export type ClipFit = "pad" | "crop";

export type ClipEffects = { speed?: number; volume?: number; crop?: ClipCrop | null; fit?: ClipFit; background?: string; texts?: ClipText[]; transitionIn?: ClipTransition | null; finish?: "natural" };

/** A picture-in-picture clip on the second video track. */
export type OverlayClip = {
  id: string;
  assetId: string;
  title: string;
  sourceDurationMs: number;
  trimInMs: number;
  trimOutMs: number | null;
  /** Where it starts on the edit, in output ms. */
  startMs: number;
  /** Centre of the overlay as a share of the canvas (0 to 1). */
  x: number;
  y: number;
  /** Width as a share of the canvas width. */
  scale: number;
  opacity: number;
  volume: number;
  /** A photo laid over the edit (a logo, a cutout, a picture in a picture): it holds for its trim, its transparency kept. */
  media?: "still";
};
/** Sound taken from a video's audio and placed on the edit. */
export type MusicClip = {
  id: string;
  assetId: string;
  title: string;
  sourceDurationMs: number;
  trimInMs: number;
  trimOutMs: number | null;
  startMs: number;
  volume: number;
  /** Planner sound: a spoken line, the music under the cut, or a shot's ambience and effects. Absent on Editor sound clips. */
  role?: "voice" | "music" | "effects";
  /** Music and effects: lowered while a voice speaks. */
  duck?: boolean;
  /** A voice made by a speech model: it gets the short voice chain (a band, gentle compression, a little room). Never set for a clip's own sound. */
  chain?: boolean;
  /** Where speech was measured inside the voice, in milliseconds from its start: captions follow it. */
  speech?: Array<[number, number]>;
};

export const SPEED_MIN = 0.25;
export const SPEED_MAX = 4;
export const VOLUME_MAX = 2;
export const TRANSITION_KINDS: readonly TransitionKind[] = ["fade", "dissolve", "wipeleft", "slideup"];
export const TRANSITION_MIN_MS = 200;
export const TRANSITION_MAX_MS = 2000;
export const MAX_TEXTS = 40;
export const MAX_OVERLAYS = 6;
export const MAX_MUSIC = 6;
export const TEXT_MAX_CHARS = 80;

const int = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value);
const num = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const unit = (value: unknown): value is number => num(value) && value >= 0 && value <= 1;
const bad = (what: string, hint: string) => invalidInput(`${what} is not valid.`, hint);

/** Output length of a clip range after speed. */
export function outputMs(trimInMs: number, trimOutMs: number | null, sourceDurationMs: number, speed = 1): number {
  return Math.round(((trimOutMs ?? sourceDurationMs) - trimInMs) / (speed || 1));
}

export function parseSpeed(value: unknown): number {
  if (!num(value) || value < SPEED_MIN || value > SPEED_MAX) throw bad("The speed", "Use a speed from 0.25x to 4x.");
  return Math.round(value * 100) / 100;
}
export function parseVolume(value: unknown): number {
  if (!num(value) || value < 0 || value > VOLUME_MAX) throw bad("The volume", "Use a volume from 0% to 200%.");
  return Math.round(value * 100) / 100;
}
export function parseCrop(value: unknown): ClipCrop | null {
  if (value === null) return null;
  if (!value || typeof value !== "object") throw bad("The crop", "Use a zoom from 1x to 4x.");
  const row = value as Record<string, unknown>;
  if (!num(row.zoom) || row.zoom < 1 || row.zoom > 4 || !unit(row.x) || !unit(row.y)) throw bad("The crop", "Use a zoom from 1x to 4x and keep the position inside the picture.");
  if (row.zoom === 1) return null;
  const round = (n: number) => Math.round(n * 1000) / 1000;
  return { zoom: round(row.zoom), x: round(row.x as number), y: round(row.y as number) };
}
export function parseTexts(value: unknown): ClipText[] {
  if (!Array.isArray(value) || value.length > MAX_TEXTS) throw bad("The text list", `Use up to ${MAX_TEXTS} text lines on a clip.`);
  const ids = new Set<string>();
  return value.map(raw => {
    const row = (raw ?? {}) as Record<string, unknown>;
    const text = typeof row.text === "string" ? row.text.replace(/\s+/g, " ").trim() : "";
    if (typeof row.id !== "string" || !row.id || ids.has(row.id)) throw bad("The text line", "Reload the edit.");
    ids.add(row.id);
    if (!text || text.length > TEXT_MAX_CHARS) throw bad("The text", `Write 1 to ${TEXT_MAX_CHARS} characters.`);
    if (!int(row.startMs) || !int(row.endMs) || row.startMs < 0 || row.endMs <= row.startMs) throw bad("The text timing", "End after the start.");
    if (!unit(row.x) || !unit(row.y)) throw bad("The text position", "Keep the text inside the picture.");
    if (!num(row.size) || row.size < 0.02 || row.size > 0.3) throw bad("The text size", "Use a size from small to large.");
    if (typeof row.color !== "string" || !/^#[0-9a-fA-F]{6}$/.test(row.color)) throw bad("The text colour", "Use a six digit hex colour.");
    if (row.font !== undefined && !(typeof row.font === "string" && row.font in TEXT_FONTS)) throw bad("The text font", "Choose one of the fonts listed.");
    if (row.style !== undefined && !(TEXT_STYLES as readonly unknown[]).includes(row.style)) throw bad("The text style", "Choose one of the styles listed.");
    return { id: row.id, text, startMs: row.startMs, endMs: row.endMs, x: row.x as number, y: row.y as number, size: Math.round(row.size * 1000) / 1000, color: row.color.toLowerCase(),
      ...(row.font && row.font !== "sans" ? { font: row.font as TextFont } : {}), ...(row.style && row.style !== "outline" ? { style: row.style as TextStyle } : {}) };
  });
}
export function parseTransition(value: unknown): ClipTransition | null {
  if (value === null) return null;
  const row = (value ?? {}) as Record<string, unknown>;
  if (!TRANSITION_KINDS.includes(row.kind as TransitionKind) || !int(row.durationMs) || row.durationMs < TRANSITION_MIN_MS || row.durationMs > TRANSITION_MAX_MS) {
    throw bad("The transition", `Use fade, dissolve, wipe or slide for ${TRANSITION_MIN_MS} to ${TRANSITION_MAX_MS} ms.`);
  }
  return { kind: row.kind as TransitionKind, durationMs: row.durationMs };
}

/** Defaults are stored as absent so an untouched clip stays byte-identical. */
export function parseClipEffects(raw: unknown): ClipEffects {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw bad("The clip effects", "Reload the edit.");
  const row = raw as Record<string, unknown>;
  const out: ClipEffects = {};
  if ("speed" in row && row.speed !== undefined) { const speed = parseSpeed(row.speed); if (speed !== 1) out.speed = speed; }
  if ("volume" in row && row.volume !== undefined) { const volume = parseVolume(row.volume); if (volume !== 1) out.volume = volume; }
  if ("crop" in row && row.crop !== undefined) { const crop = parseCrop(row.crop); if (crop) out.crop = crop; }
  if ("fit" in row && row.fit !== undefined && row.fit !== null) { if (row.fit !== "pad" && row.fit !== "crop") throw bad("The fit", "Choose Pad with bars or Crop to fill."); out.fit = row.fit; }
  if ("background" in row && row.background !== undefined && row.background !== null) { if (typeof row.background !== "string" || !/^#[0-9a-f]{6}$/i.test(row.background)) throw bad("The background colour", "Use a colour like #000000."); if (row.background.toLowerCase() !== "#000000") out.background = row.background.toLowerCase(); }
  if ("texts" in row && row.texts !== undefined) { const texts = parseTexts(row.texts); if (texts.length) out.texts = texts; }
  if ("transitionIn" in row && row.transitionIn !== undefined) { const transition = parseTransition(row.transitionIn); if (transition) out.transitionIn = transition; }
  if (row.finish === "natural") out.finish = row.finish;
  else if (row.finish !== undefined && row.finish !== null && row.finish !== "off") throw bad("The clip finish", "Choose Off or Natural.");
  return out;
}

export const EFFECT_KEYS = ["speed", "volume", "crop", "fit", "background", "texts", "transitionIn", "finish"] as const;

/** Merge a patch onto a clip: a present key replaces it, null (or the default value) clears it. */
export function mergeClipEffects<T extends ClipEffects>(clip: T, patch: Record<string, unknown>): T {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) throw bad("The clip effects", "Reload the edit.");
  const next: Record<string, unknown> = { ...clip };
  for (const key of Object.keys(patch)) {
    if (!(EFFECT_KEYS as readonly string[]).includes(key)) throw bad("The clip effects", "Reload the edit.");
    const parsed = patch[key] === null ? {} : parseClipEffects({ [key]: patch[key] });
    if (key in parsed) next[key] = (parsed as Record<string, unknown>)[key];
    else delete next[key];
  }
  return next as T;
}

/** Checks stored effects on a clip, including that text fits inside the clip's output length. */
export function validateClipEffects(clip: ClipEffects & { trimInMs: number; trimOutMs: number | null; sourceDurationMs: number }, index: number, previousMs: number | null): void {
  const stored = parseClipEffects(clip);
  if (JSON.stringify(stored) !== JSON.stringify(Object.fromEntries(EFFECT_KEYS.filter(key => clip[key] !== undefined).map(key => [key, clip[key]])))) throw bad("The clip effects", "Reload the edit.");
  const length = outputMs(clip.trimInMs, clip.trimOutMs, clip.sourceDurationMs, clip.speed);
  for (const text of clip.texts ?? []) if (text.endMs > length) throw invalidInput("Text runs past the end of the clip.", "End the text before the clip ends.");
  if (clip.transitionIn) {
    if (index === 0 || previousMs === null) throw invalidInput("The first clip has nothing to blend from.", "Add the transition to a later clip.");
    if (clip.transitionIn.durationMs * 2 > Math.min(previousMs, length)) throw invalidInput("The transition is longer than the clips allow.", "Use a shorter transition or longer clips.");
  }
}

/**
 * After any edit that changes clip order or length, transitions that no longer fit are dropped and text that now
 * runs past the end is pulled in, so a trim or split never leaves an edit that cannot be saved.
 */
export function settleClipEffects<T extends ClipEffects & { trimInMs: number; trimOutMs: number | null; sourceDurationMs: number }>(clips: T[]): T[] {
  let previous: number | null = null;
  return clips.map((clip, index) => {
    const length = outputMs(clip.trimInMs, clip.trimOutMs, clip.sourceDurationMs, clip.speed);
    let next = clip;
    if (clip.texts?.length) {
      const texts = clip.texts.filter(text => text.startMs < length).map(text => (text.endMs > length ? { ...text, endMs: length } : text));
      if (texts.length !== clip.texts.length || texts.some((text, i) => text.endMs !== clip.texts![i]!.endMs)) {
        next = { ...next };
        if (texts.length) next.texts = texts; else delete next.texts;
      }
    }
    if (next.transitionIn && (index === 0 || previous === null || next.transitionIn.durationMs * 2 > Math.min(previous, length))) {
      next = { ...next };
      delete next.transitionIn;
    }
    previous = length;
    return next;
  });
}

export function validateOverlay(clip: OverlayClip): void {
  if (!clip || typeof clip.id !== "string" || !clip.id || typeof clip.assetId !== "string" || !clip.assetId) throw bad("The overlay", "Reload the edit.");
  if (typeof clip.title !== "string" || !clip.title.trim()) throw invalidInput("The overlay needs a name.", "Name the clip.");
  const end = clip.trimOutMs ?? clip.sourceDurationMs;
  if (!int(clip.sourceDurationMs) || clip.sourceDurationMs < 1 || !int(clip.trimInMs) || clip.trimInMs < 0 || !int(end) || end > clip.sourceDurationMs || end <= clip.trimInMs) throw invalidInput("The overlay trim is outside its clip.", "Keep In and Out inside the source.");
  if (!int(clip.startMs) || clip.startMs < 0) throw bad("The overlay start", "Start at or after the beginning.");
  if (!unit(clip.x) || !unit(clip.y) || !num(clip.scale) || clip.scale < 0.1 || clip.scale > 1 || !unit(clip.opacity) || clip.opacity < 0.05) throw bad("The overlay position", "Keep the overlay inside the picture, between 10% and 100% wide.");
  if (clip.media !== undefined && clip.media !== "still") throw bad("The overlay", "Reload the edit.");
  parseVolume(clip.volume);
}
export function validateMusic(clip: MusicClip): void {
  if (!clip || typeof clip.id !== "string" || !clip.id || typeof clip.assetId !== "string" || !clip.assetId) throw bad("The sound clip", "Reload the edit.");
  if (typeof clip.title !== "string" || !clip.title.trim()) throw invalidInput("The sound clip needs a name.", "Name the clip.");
  const end = clip.trimOutMs ?? clip.sourceDurationMs;
  if (!int(clip.sourceDurationMs) || clip.sourceDurationMs < 1 || !int(clip.trimInMs) || clip.trimInMs < 0 || !int(end) || end > clip.sourceDurationMs || end <= clip.trimInMs) throw invalidInput("The sound trim is outside its clip.", "Keep In and Out inside the source.");
  if (!int(clip.startMs) || clip.startMs < 0) throw bad("The sound start", "Start at or after the beginning.");
  parseVolume(clip.volume);
}
export function validateTracks(overlays: OverlayClip[], music: MusicClip[]): void {
  if (!Array.isArray(overlays) || !Array.isArray(music) || overlays.length > MAX_OVERLAYS || music.length > MAX_MUSIC) throw invalidInput("There are too many clips on the extra tracks.", `Keep up to ${MAX_OVERLAYS} overlays and ${MAX_MUSIC} sound clips.`);
  const ids = new Set<string>();
  for (const clip of overlays) { validateOverlay(clip); if (ids.has(clip.id)) throw bad("The overlay id", "Reload the edit."); ids.add(clip.id); }
  for (const clip of music) { validateMusic(clip); if (ids.has(clip.id)) throw bad("The sound clip id", "Reload the edit."); ids.add(clip.id); }
}
