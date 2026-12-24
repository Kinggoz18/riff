import { LOOK_PRESETS, lookPhrase } from "../looks/presets.js";
import { CAMERA_PRESETS, cameraPhrase } from "../cameras/presets.js";
import { invalidInput, RiffError } from "../errors.js";

export const STYLE_PACKS: readonly { id: string; label: string; phrase: string; cover: string }[] = [
  { id: "cel", cover: "/styles/cel.webp", label: "Cel", phrase: "clean ink lines, flat color, cel look" },
  { id: "anime", cover: "/styles/anime.webp", label: "Anime", phrase: "modern anime, crisp line art, two-tone shading, soft glow" },
  { id: "watercolor", cover: "/styles/watercolor.webp", label: "Watercolor", phrase: "soft watercolor washes on paper" },
  { id: "clay", cover: "/styles/clay.webp", label: "Clay", phrase: "clay figures, soft studio light" },
  { id: "comic", cover: "/styles/comic.webp", label: "Comic", phrase: "printed comic, bold ink shapes, flat color" },
  { id: "pixel", cover: "/styles/pixel.webp", label: "Pixel", phrase: "chunky pixels, limited color" },
  { id: "painterly", cover: "/styles/painterly.webp", label: "Painterly", phrase: "visible brush strokes, painterly light" },
  { id: "caricature", cover: "/styles/caricature.webp", label: "Caricature", phrase: "exaggerated caricature, bold features, clean shapes" },
  { id: "realistic-3d", cover: "/styles/realistic-3d.webp", label: "Realistic 3D", phrase: "realistic 3d render, studio light, fine surface detail" },
  { id: "realistic", cover: "/styles/realistic.webp", label: "Realistic", phrase: "photoreal, natural light, real skin and fabric" },
];

const PHRASE_BY_ID = new Map(STYLE_PACKS.map((row) => [row.id, row.phrase]));
const PACK_BY_ID = new Map(STYLE_PACKS.map((row) => [row.id, row]));

function assertStylePacks(): void {
  const ids = new Set<string>();
  for (const row of STYLE_PACKS) {
    if (!row.id.trim() || !row.label.trim() || !row.phrase.trim() || ids.has(row.id)) {
      throw new RiffError("internal", "A style pack is not valid.", "Fix the preset file and restart.");
    }
    ids.add(row.id);
  }
}
assertStylePacks();

export function isStylePackId(id: string | null | undefined): boolean {
  return Boolean(id && PACK_BY_ID.has(id));
}

export function stylePack(id: string | null): { id: string; label: string; phrase: string; cover: string } | null {
  if (!id) return null;
  return PACK_BY_ID.get(id) ?? null;
}

export function stylePhrase(id: string | null): string | null {
  if (!id) return null;
  return PHRASE_BY_ID.get(id) ?? null;
}

/** The longest style phrase a custom pack's notes give. */
export const STYLE_NOTE_MAX = 200;

export function packPhraseFromNotes(notes: string | null | undefined): string | null {
  const phrase = (notes ?? "").trim().slice(0, STYLE_NOTE_MAX);
  return phrase ? phrase : null;
}

function stripSuffix(prompt: string, phrase: string): string {
  const old = `. ${phrase}`;
  if (prompt.endsWith(old)) return prompt.slice(0, -old.length);
  // A base that already ends a sentence is joined with a space, not a second full stop.
  const spaced = ` ${phrase}`;
  return prompt.endsWith(spaced) && /[.!?]$/.test(prompt.slice(0, -spaced.length)) ? prompt.slice(0, -spaced.length).replace(/[.!?]+$/, "") : prompt;
}

function stripStyleSuffixes(prompt: string, extraStyle: string | null): string {
  const styles = extraStyle ? [extraStyle, ...STYLE_PACKS.map((row) => row.phrase)] : STYLE_PACKS.map((row) => row.phrase);
  for (const phrase of styles) {
    const next = stripSuffix(prompt, phrase);
    if (next !== prompt) return next;
  }
  return prompt;
}

function stripCameraSuffixes(prompt: string): string {
  for (const row of CAMERA_PRESETS) {
    const next = stripSuffix(prompt, row.phrase);
    if (next !== prompt) return next;
  }
  return prompt;
}

const LENS_PART = /^\d{2,3}mm lens$/i;
const HANDHELD_PART = /\bhandheld\b/i;

/** A look's phrase with some of its parts left out, as `lookFor` may send it. */
function lookVariant(phrase: string, opts: { lens: boolean; handheld: boolean }): string {
  return phrase.split(", ").filter((part) => (opts.lens || !LENS_PART.test(part)) && (opts.handheld || !HANDHELD_PART.test(part))).join(", ");
}

/**
 * The look's phrase for these words. Its lens goes when the words already name one (a shot planned on an 85mm lens was also
 * told "35mm lens"), and its handheld feel goes when the camera holds still. The rest of the look stays.
 */
function lookFor(lookId: string | null, base: string, cameraId: string | null): string | null {
  const phrase = lookPhrase(lookId);
  if (!phrase) return null;
  const lens = !/\b\d{2,3}\s?mm\b/i.test(base);
  const handheld = cameraId !== "static" && !/\b(?:camera holds still|locked[- ]off|static camera|tripod)\b/i.test(base);
  return lookVariant(phrase, { lens, handheld }) || null;
}

function stripLookSuffixes(prompt: string): string {
  for (const row of LOOK_PRESETS) {
    const variants = new Set([row.phrase, lookVariant(row.phrase, { lens: false, handheld: true }), lookVariant(row.phrase, { lens: true, handheld: false }), lookVariant(row.phrase, { lens: false, handheld: false })]);
    for (const phrase of variants) {
      if (!phrase) continue;
      const next = stripSuffix(prompt, phrase);
      if (next !== prompt) return next;
    }
  }
  return prompt;
}

function joinPhrase(base: string, phrase: string | null): string {
  if (!phrase) return base;
  return /[.!?]$/.test(base) ? `${base} ${phrase}` : `${base}. ${phrase}`;
}

/** Append a style phrase. Throws when the result would exceed the cap. */
export function applyStyle(prompt: string, phrase: string | null, cap = 1000): string {
  const trimmed = phrase?.trim() ? phrase.trim() : null;
  const base = stripStyleSuffixes(prompt, trimmed);
  const next = joinPhrase(base, trimmed);
  if (next.length <= cap) return next;
  throw invalidInput("The prompt is too long for this Style.", "Shorten it and try again.");
}

/**
 * User text, then camera, then style. Throws when Camera or Style cannot fit.
 * Never truncates the user's text and never drops a chosen look.
 */
export function applyLook(prompt: string, cameraId: string | null, styleText: string | null, cap = 1000, lookId: string | null = null): string {
  const trimmed = styleText?.trim() ? styleText.trim() : null;
  const base = stripCameraSuffixes(stripLookSuffixes(stripStyleSuffixes(prompt, trimmed)));
  const look = lookFor(lookId, base, cameraId);
  const camera = cameraPhrase(cameraId);
  const all = joinPhrase(joinPhrase(joinPhrase(base, camera), look), trimmed);
  if (all.length <= cap) return all;
  throw invalidInput("The prompt is too long for Camera, Look and Style.", "Shorten it and try again.");
}
