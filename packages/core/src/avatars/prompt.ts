import { stylePack, stylePhrase } from "../styles/packs.js";
import type { Avatar, Id } from "../types.js";
import { formatTraitPhrases } from "./traits.js";

export type ImageRefPlan = { assetId: Id; label: string; strength: number };

export const AVATAR_SHEET_LABEL = "Sheet";
export const GENERATED_VIEW_LABELS = [AVATAR_SHEET_LABEL] as const;

export const AVATAR_SHEET_LAYOUT = {
  sourceId: "builtin-layout:sheet",
  cover: "/art/avatar-sheet.webp",
} as const;

const SHEET_FRAME =
  "Create one character sheet on a plain white background. Left: head-and-shoulders close-up, facing camera, whole head in frame. Right: full-body standing, front view, facing camera with the face and chest toward the viewer, feet together, arms at sides, even studio light. Both panels show the front of the person, never the back or side. Match the layout of the layout reference. Paint the person from the face reference onto that layout. Keep likeness. Do not copy the grey dummy material.";

/**
 * The same sheet as an avatar's, for a person with no face photo (a planned or layout character): the frame and the layout
 * reference keep every sheet the same shape, and the look line says who. No face reference, so no likeness lines.
 */
const CAST_FRAME =
  "Create one character sheet on a plain white background. Left: head-and-shoulders close-up, facing camera, whole head in frame. Right: full-body standing, front view, facing camera with the face and chest toward the viewer, feet together, arms at sides, even studio light. Both panels show the front of the person, never the back or side. Match the layout of the layout reference. Do not copy the grey dummy material.";

/**
 * The same two views of a being that does not stand like a person: its own body, in the pose its kind holds. It goes with no
 * layout reference, because that layout is a standing human figure and a model fits the being to it.
 */
const BEING_FRAME =
  "Create one character sheet on a plain white background. Left: close-up of its head, three-quarter view, whole head in frame. Right: its whole body seen from the side, all of it in frame, in the pose its kind naturally holds (swimming, floating, flying, or on its own legs), even studio light. Both panels show the same being, with exactly the body that is described. It is not a person in a costume: no human arms, legs, hands, feet, posture or clothes unless the description names them.";

/** What every still asks for besides its picture: no writing of any kind. */
export const NO_TEXT_LINE = "No text, captions, speech bubbles, labels or signs with words anywhere in the picture.";

/** The sheet for a cast member without a photo: the avatar frame, or a being's own (`being`), then their look. */
export function castBakePrompt(look: string, being = false): string {
  // A look may still open on "person", the word for someone it could not place.
  const line = look.trim().replace(/[.\s]+$/, "").replace(being ? /^person,\s*/i : /^$/, "");
  return [being ? BEING_FRAME : CAST_FRAME, ...(line ? [`${being ? "The being" : "The person"}: ${line}.`] : []), NO_TEXT_LINE].join(" ").slice(0, 4000);
}

const LEGACY_ANGLES: Record<string, string> = {
  Front: "front view, neutral expression, plain background",
  "Three-quarter": "three-quarter view, neutral expression, plain background",
  Side: "side view, neutral expression, plain background",
  Back: "back view, neutral expression, plain background",
};

function isPhotoLabel(label: string): boolean {
  return /^photo\s+\d+$/i.test(label.trim());
}

export function isBakedAvatarView(label: string): boolean {
  return Boolean(label.trim()) && !isPhotoLabel(label);
}

export function isBuiltinLayoutId(id: string | null | undefined): boolean {
  return Boolean(id && (id === AVATAR_SHEET_LAYOUT.sourceId || id.startsWith("builtin-layout:")));
}

export function avatarLookText(avatar: Pick<Avatar, "look" | "stylePackId" | "traits">): string {
  const style = stylePack(avatar.stylePackId ?? null)?.label ?? "";
  const traits = formatTraitPhrases(avatar.traits ?? {});
  const compiled = [style, traits].filter(Boolean).join(". ");
  if (compiled) return compiled.slice(0, 4000);
  return avatar.look.trim().slice(0, 4000);
}

/** Locked master prompt for the baked sheet. Traits and style are data, not free text. */
export function avatarBakePrompt(avatar: Pick<Avatar, "look" | "stylePackId" | "traits">): string {
  const style = stylePhrase(avatar.stylePackId ?? null);
  const traits = formatTraitPhrases(avatar.traits ?? {});
  const parts = [SHEET_FRAME];
  if (style) parts.push(`Art style: ${style}.`);
  if (traits) parts.push(`${traits}.`);
  else if (avatar.look.trim()) parts.push(`${avatar.look.trim().replace(/\.+$/, "")}.`);
  return parts.join(" ").slice(0, 4000);
}

/** `{look}. {angle}` for leftover generated views. Photo labels are unused. */
export function avatarPrompt(avatar: Pick<Avatar, "look" | "stylePackId" | "traits">, label: string): string {
  if (label === AVATAR_SHEET_LABEL || !LEGACY_ANGLES[label]) return avatarBakePrompt(avatar);
  const look = avatarLookText(avatar);
  const angle = LEGACY_ANGLES[label];
  if (!look) return angle;
  return `${look}. ${angle}`;
}

export function avatarSheetPrompt(avatar: Pick<Avatar, "look" | "stylePackId" | "traits">, labels: string[]): string {
  if (labels.length === 1 && labels[0] === AVATAR_SHEET_LABEL) return avatarBakePrompt(avatar);
  return avatarBakePrompt(avatar);
}

/** `{look}.` then the user prompt. Kept for tests; later jobs do not prefix look text. */
export function prefixLook(look: string, prompt: string): string {
  const head = look.trim().replace(/\.+$/, "");
  const body = prompt.trim();
  if (!head) return body;
  if (!body) return `${head}.`;
  return `${head}. ${body}`;
}

export function prefixLooks(looks: string[], prompt: string): string {
  const heads = looks.map((row) => row.trim().replace(/\.+$/, "")).filter(Boolean);
  if (heads.length === 0) return prompt.trim();
  return prefixLook(heads.join(". "), prompt);
}

/**
 * Locked: baked views with an asset, position order, sliced to `cap`.
 * Unlocked: the cover (position 0) only.
 * Uploaded source photos are never expanded.
 */
export function expandAvatar(avatar: Pick<Avatar, "locked" | "views">, strength: number, cap: number): ImageRefPlan[] {
  const limit = Number.isFinite(cap) ? Math.max(0, Math.floor(cap)) : 0;
  const views = [...avatar.views].filter((v) => v.assetId && isBakedAvatarView(v.label)).sort((a, b) => a.position - b.position);
  const picked = avatar.locked ? views : views.filter((v) => v.position === 0).slice(0, 1);
  return picked.slice(0, limit).map((v) => ({ assetId: v.assetId, label: v.label, strength }));
}

/** Pack missing view labels into as few `n`-sized jobs as the live schema allows. */
export function packViewJobs(labels: string[], nMax: number): string[][] {
  const size = Math.max(1, Math.floor(nMax));
  const out: string[][] = [];
  for (let i = 0; i < labels.length; i += size) out.push(labels.slice(i, i + size));
  return out;
}
