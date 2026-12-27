import { parseSceneScore, parseScore, scoreObject } from "../qa/parse.js";
import { changedIn } from "../planner/changed.js";
import { facesChecked, saysFaces } from "../planner/faces.js";
import type { ShotSpec } from "./spec.js";

/** Spec fields the critic can check. Each failure maps to one edit of the spec's words. */
export const ADHERENCE_FIELDS = ["shotType", "cast", "camera", "endState", "rules", "product"] as const;
export type AdherenceField = (typeof ADHERENCE_FIELDS)[number];
export type FieldVerdict = boolean | null;

export interface Critique {
  /** null when the take had no cast pictures to compare with. */
  identity: number | null;
  /** null when the take had no style pictures to compare with. */
  style: number | null;
  motion: number;
  /** true passed, false failed, null not applicable (no cast, no rules, nothing asked). */
  adherence: Record<AdherenceField, FieldVerdict>;
  /** 0-100, or null when unchecked or unreadable. */
  realism: number | null;
}

export const CRITIC_SYSTEM =
  'Return JSON only: {"identity":0,"style":0,"motion":0,"adherence":{"shotType":true,"cast":true,"camera":true,"endState":true,"rules":true,"product":true},"realism":0}. identity, style, motion and realism are integers from 0 to 100. identity compares the frames to the character images. style compares the frames to the style images. motion is how steady and readable the motion looks. realism is how much the frames look like real footage: skin texture, hands, physics, background and flicker. adherence says whether the frames did what the shot asked: shotType is the shot size, cast is each named person present and matching, camera is the camera motion, endState is the stated ending reached, rules is every listed rule kept, product is the product in the frames the same as the product picture (shape, colours, buttons, markings and size). Use null for a field that does not apply. No other keys.';

/** Added to the critic's instructions when the take has no cast or style pictures. */
export const NO_PICTURES_LINE = "No character or style images are attached: set identity and style to null, and judge motion, realism and adherence from the take alone.";

/** Added when the whole take is attached as a video instead of frames. */
export const WHOLE_CLIP_LINE = "The take is attached as a video: judge it across its whole length, including how people and the camera move, not single frames.";

/** Who is meant to look different from the character images, so a form somebody has taken is not scored as a stranger. */
const looksLines = (spec: Partial<ShotSpec>): string[] => [
  ...changedIn(spec).map(({ label, look }) => `identity of ${label}: they are meant to look different from the character images here (${look}). Compare only the face, and take what is left as right.`),
  ...(spec.subjects ?? []).filter((row) => row.turns).map((row) => `identity of ${row.label}: their looks are meant to change during the take, as the actions say${typeof row.turns === "string" ? ` (by its end: ${row.turns})` : ""}. Compare only the face.`),
];

/** The checklist the model is asked about, as plain lines for the prompt. Only fields the shot actually set. */
export function criticChecklist(spec: Partial<ShotSpec>, rules: readonly string[] = [], product?: string): string {
  const lines: string[] = [];
  if (product) lines.push(`product: ${product}, exactly as in its picture`);
  // A shot cut between angles has no one size, move or last view: its camera is its cutting, and its actions are what is asked.
  if (spec.angles?.length) {
    if (spec.subjects?.length) lines.push(`cast: ${spec.subjects.map((s) => s.label).join(", ")}`, ...looksLines(spec));
    lines.push(`camera: ${spec.angles.length > 1 ? `the clip cuts between ${spec.angles.length} angles, in this order` : "one angle"}: ${spec.angles.map((angle, i) => `${i + 1}. ${[angle.size?.replace("-", " "), angle.camera, angle.action].filter(Boolean).join(", ")}`).join(" ")} One left out or in another order is no fault while the action still reads; set false only when most of it is missing`);
    const faces = facesChecked(spec.angles);
    if (faces) lines.push(faces);
    if (rules.length) lines.push(`rules: ${rules.join("; ")}`);
    return `The shot asked for:\n${lines.join("\n")}\nSet shotType and endState to null.`;
  }
  if (spec.shotType) lines.push(`shotType: ${spec.shotType.replace("-", " ")}`);
  if (spec.subjects?.length) lines.push(`cast: ${spec.subjects.map((s) => s.label).join(", ")}`, ...looksLines(spec));
  if (spec.camera?.motion && !spec.camera.open) lines.push(`camera: ${spec.camera.motion}`);
  const end = spec.beats?.at(-1);
  if (end) lines.push(`endState: ${end}`);
  if (rules.length) lines.push(`rules: ${rules.join("; ")}`);
  return lines.length ? `The shot asked for:\n${lines.join("\n")}` : "The shot set no checks.";
}

/** What a checklist asks about, so an answer to anything else counts for nothing: a model fills in every field it is shown, and a film with no product was told that its product was wrong. */
export function askedFields(spec: Partial<ShotSpec>, rules: readonly string[] = [], product?: string): AdherenceField[] {
  const cut = Boolean(spec.angles?.length);
  const asked: Record<AdherenceField, boolean> = { shotType: !cut && Boolean(spec.shotType), cast: Boolean(spec.subjects?.length), camera: cut || Boolean(spec.camera?.motion && !spec.camera.open), endState: !cut && Boolean(spec.beats?.at(-1)), rules: rules.length > 0, product: Boolean(product) };
  return ADHERENCE_FIELDS.filter((field) => asked[field]);
}

const verdict = (v: unknown): FieldVerdict => (v === true || v === false ? v : null);
const int = (v: unknown): number | null => { const n = typeof v === "string" && /^\s*\d{1,3}(?:\.\d+)?\s*(?:\/\s*100|%)?\s*$/.test(v) ? parseFloat(v) : v; return typeof n === "number" && Number.isFinite(n) && Math.round(n) >= 0 && Math.round(n) <= 100 ? Math.round(n) : null; };

/** The same object the scores were read from, so the fields and the scores never come from two different parts of a reply. */
function body(text: string): unknown {
  return scoreObject(text, ["identity", "style", "motion", "adherence"]);
}

/** An older three-key reply still reads: adherence and realism come back as not applicable. Unreadable stays an error. */
export function parseCritique(text: string, opts: { pictures?: boolean; asked?: readonly AdherenceField[] } = {}): Critique | { error: "unreadable" } {
  const base = opts.pictures === false ? parseSceneScore(text) : parseScore(text);
  if ("error" in base) return base;
  const raw = body(text) as { adherence?: Record<string, unknown>; realism?: unknown } | null;
  const a = raw?.adherence && typeof raw.adherence === "object" ? raw.adherence : {};
  return {
    ...base,
    adherence: Object.fromEntries(ADHERENCE_FIELDS.map((f) => [f, opts.asked && !opts.asked.includes(f) ? null : verdict((a as Record<string, unknown>)[f])])) as Critique["adherence"],
    realism: int(raw?.realism),
  };
}

export function failedFields(c: Pick<Critique, "adherence">): AdherenceField[] {
  return ADHERENCE_FIELDS.filter((f) => c.adherence[f] === false);
}

/** What a reshoot adds when the product came out wrong. */
export const PRODUCT_EDIT = "Keep the product exactly as in its picture: same shape, colours, buttons and markings, at its real size.";

/** The one clause a failed field adds. Replaces, never stacks: a clause from an earlier reshoot is swapped out. */
export function fieldEdit(field: AdherenceField, spec: Partial<ShotSpec>, rules: readonly string[] = []): string | null {
  if (spec.angles?.length && (field === "shotType" || field === "camera" || field === "endState")) return field !== "camera" ? null : spec.angles.length > 1 ? "Cut between the angles in the order they are listed." : "Keep to the one view, with no cut in it.";
  switch (field) {
    case "shotType": return spec.shotType ? `${spec.shotType.replace("-", " ").replace(/^./, (c) => c.toUpperCase())} shot, framed exactly so.` : null;
    // Told to keep somebody in sight, a shot that is filmed from behind them turns them round.
    case "cast": return spec.subjects?.length ? `Keep ${spec.subjects.map((s) => s.label).join(" and ")} ${saysFaces(spec.angles) ? "easy to know by hair, build and clothes" : "clearly visible"}.` : null;
    case "camera": return spec.camera?.motion && spec.camera.motion !== "static" ? `Camera: ${spec.camera.motion}, steady.` : spec.camera ? "Camera stays still." : null;
    case "endState": { const e = spec.beats?.at(-1); return e ? `It ends with: ${e.replace(/[.\s]+$/, "")}.` : null; }
    case "rules": return rules.length ? `${rules.map((r) => r.replace(/[.\s]+$/, "")).join(". ")}.` : null;
    case "product": return PRODUCT_EDIT;
  }
}

/**
 * Edits for the failed fields, appended once each. A clause from an earlier reshoot is recognised by its exact text and
 * replaced, never stacked. The prompt is returned unchanged when the result would pass the cap; the user's words are never cut.
 */
export function applyFieldEdits(prompt: string, failed: readonly AdherenceField[], spec: Partial<ShotSpec>, opts: { cap: number; rules?: readonly string[] }): string {
  let out = prompt.trimEnd();
  for (const f of ADHERENCE_FIELDS) {
    const clause = fieldEdit(f, spec, opts.rules);
    if (clause && out.includes(` ${clause}`)) out = out.split(` ${clause}`).join("");
  }
  const add = failed.flatMap((f) => { const e = fieldEdit(f, spec, opts.rules); return e ? [e] : []; });
  const next = [out.trimEnd(), ...add].join(" ").trim();
  return next.length <= opts.cap ? next : prompt;
}

/** The plain why-line for failed fields, or null when none failed. */
export function adherenceWhy(failed: readonly AdherenceField[]): string | null {
  if (!failed.length) return null;
  const names: Record<AdherenceField, string> = { shotType: "the shot size", cast: "who is in it", camera: "the camera move", endState: "how it ends", rules: "a rule", product: "the product" };
  return `Missed ${failed.map((f) => names[f]).join(" and ")}.`;
}
