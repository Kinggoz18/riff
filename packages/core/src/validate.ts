import { isAssetPart } from "./asset-place.js";
import { PROMPT_CEILING } from "./jobs/limits.js";
import { conflict, invalidInput } from "./errors.js";
import { assertJson } from "./json.js";
import { assertStorageKey } from "./storage.js";
import type { Asset, Avatar, Generation, Project, Reference, ReferenceKind, ReferenceRole, ReferenceUse, Shot, ShotCut, User } from "./types.js";

/** Shared input checks so every Repository implementation rejects the same records with the same copy. */

const nonEmpty = (s: string) => s.trim().length > 0;

export function validateUser(u: User): void {
  if (!nonEmpty(u.id) || !nonEmpty(u.name)) throw invalidInput("A user needs an id and a name.", "Set both, then save again.");
}

export function validateProject(p: Project): void {
  if (!nonEmpty(p.title)) throw invalidInput("The project needs a name.", "Type a name, then save.");
  if (p.title.length > 120) throw invalidInput("The project name is too long.", "Use 120 characters or fewer.");
}

export function validateReferenceUses(uses: readonly ReferenceUse[]): void {
  for (const u of uses) {
    if (!(u.strength >= 0 && u.strength <= 1)) throw invalidInput("Reference strength must be between 0 and 100.", "Drag the strength slider back into range.");
  }
}

const CUTS = new Set<ShotCut>(["continue", "hard"]);

export function validateShot(s: Shot): void {
  if (!(s.durationSec > 0)) throw invalidInput("A shot needs a length above zero.", "Pick a length the model supports.");
  // A shot may hold a whole scene; each take is fitted to its model's own limit when it is sent, so only the store ceiling applies here.
  if (s.prompt.length > PROMPT_CEILING) throw invalidInput("The prompt is too long.", `Use ${PROMPT_CEILING.toLocaleString("en")} characters or fewer.`);
  if (s.startFrom === "image" && s.startImageAssetId === null) throw invalidInput("Pick a start image.", "Add an image or start from blank.");
  if (!CUTS.has(s.cut)) throw invalidInput("That cut is not valid.", "Pick continue or hard cut.");
  if (s.mood.length > 200) throw invalidInput("The mood is too long.", "Use 200 characters or fewer.");
  if (s.lighting.length > 200) throw invalidInput("The lighting is too long.", "Use 200 characters or fewer.");
  if ((s.framing ?? "").length > 40) throw invalidInput("The shot type is too long.", "Choose a shot type from the list.");
  if (!Number.isInteger(s.trimInMs) || s.trimInMs < 0) {
    throw invalidInput("The out point is before the in point.", "Drag the out handle past the in handle.");
  }
  if (s.trimOutMs !== null && (!Number.isInteger(s.trimOutMs) || s.trimOutMs <= s.trimInMs)) {
    throw invalidInput("The out point is before the in point.", "Drag the out handle past the in handle.");
  }
  validateReferenceUses(s.references);
}

export function validateAsset(a: Asset): void {
  if (a.name !== undefined && (!a.name.trim() || a.name.length > 80)) throw invalidInput("Use a media name of 1 to 80 characters.", "");
  if (!Number.isInteger(a.bytes) || a.bytes < 0 || !nonEmpty(a.contentType)) throw invalidInput("The file record is incomplete.", "Upload the file again.");
  assertStorageKey(a.storageKey);
  if (a.posterKey !== null) assertStorageKey(a.posterKey);
  if (a.place && (!nonEmpty(a.place.projectId) || (a.place.shotId !== null && !nonEmpty(a.place.shotId)) || !isAssetPart(a.place.part))) throw invalidInput("The file record is incomplete.", "Upload the file again.");
}

export function validateReference(r: Reference): void {
  if (!nonEmpty(r.name) || r.name.length > 80) throw invalidInput("The reference needs a name.", "Type a name, then save.");
  if (r.notes.length > 2000) throw invalidInput("The notes are too long.", "Use 2000 characters or fewer.");
}

export function assertLibraryImages(kind: ReferenceKind, count: number): void {
  if (kind === "style") {
    if (count < 3 || count > 7) throw invalidInput("A style pack needs 3 to 7 images.", "Add or remove images.");
    return;
  }
  if (count < 1) throw invalidInput("Add at least one image.", "");
  if (count > 12) throw invalidInput("Use 12 images or fewer.", "");
}

const SOURCE_TYPES = new Set(["reference", "asset", "avatar"]);
const REF_ROLES = new Set<ReferenceRole>(["identity", "style", "outfit", "object", "scene", "motion", "colour"]);
const GEN_KINDS = new Set(["video", "image"]);

export function parseReferenceUse(value: unknown): ReferenceUse | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const rec = value as Record<string, unknown>;
  const sourceRaw = rec.source;
  if (!sourceRaw || typeof sourceRaw !== "object" || Array.isArray(sourceRaw)) return null;
  const source = sourceRaw as Record<string, unknown>;
  if (typeof source.type !== "string" || !SOURCE_TYPES.has(source.type)) return null;
  if (typeof source.id !== "string" || !source.id.trim()) return null;
  if (typeof rec.role !== "string" || !REF_ROLES.has(rec.role as ReferenceRole)) return null;
  if (typeof rec.strength !== "number" || !Number.isFinite(rec.strength) || rec.strength < 0 || rec.strength > 1) return null;
  return {
    source: { type: source.type as ReferenceUse["source"]["type"], id: source.id.trim() },
    role: rec.role as ReferenceRole,
    strength: rec.strength,
    ...(typeof rec.characterSource === "string" && rec.characterSource.trim() ? { characterSource: rec.characterSource.trim() } : {}),
    ...(typeof rec.character === "string" && rec.character.trim() ? { character: rec.character.trim() } : {}),
  };
}

/**
 * Avatars already carry their look, so nothing may restyle them: no style picture, style pack or start frame.
 * Settings, objects and other people can go with them; each model gets as many as it takes (see `fitReferenceSlots`).
 */
export function assertReferenceCombination(uses: readonly ReferenceUse[], extra?: { style?: unknown; start?: unknown }): void {
  if (!uses.some(use => use.source.type === "avatar")) return;
  if (uses.some(use => use.role === "style" || use.role === "colour" || (use.source.type === "avatar" && use.role !== "identity")) || extra?.style || extra?.start) {
    throw invalidInput("Avatars keep their own look.", "Remove the style and start frame, or remove the avatars.");
  }
}

export function parseReferenceUses(raw: unknown): ReferenceUse[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw invalidInput("References must be a list.", "Remove the extra value and try again.");
  const out: ReferenceUse[] = [];
  for (const item of raw) {
    const use = parseReferenceUse(item);
    if (!use) throw invalidInput("That reference is not valid.", "Remove it and attach it again.");
    out.push(use);
  }
  validateReferenceUses(out);
  return out;
}

export function validateAvatar(row: Avatar): void {
  if (!nonEmpty(row.id) || !nonEmpty(row.ownerId)) throw invalidInput("The avatar record is incomplete.", "Try again.");
  if (!nonEmpty(row.name) || row.name.length > 80) throw invalidInput("The avatar needs a name.", "Type a name, then save.");
  if (!nonEmpty(row.look)) throw invalidInput("Describe the locked look.", "");
  if (row.look.length > 4000) throw invalidInput("The look is too long.", "Use 4000 characters or fewer.");
  if (row.traits) {
    for (const [key, value] of Object.entries(row.traits)) {
      if (!nonEmpty(key) || typeof value !== "string" || !value.trim()) throw invalidInput("That look choice is not valid.", "Pick another.");
    }
  }
  const seen = new Set<number>();
  for (const view of row.views) {
    if (!nonEmpty(view.id) || !nonEmpty(view.label) || !nonEmpty(view.assetId) || !Number.isInteger(view.position) || view.position < 0) {
      throw invalidInput("That view is not valid.", "Remove it and add it again.");
    }
    if (seen.has(view.position)) throw conflict("That view already exists.", "Use a different position.");
    seen.add(view.position);
  }
}

export function validateGeneration(row: Generation): void {
  if (!nonEmpty(row.id) || !nonEmpty(row.ownerId)) throw invalidInput("The generation record is incomplete.", "Try again.");
  if (!GEN_KINDS.has(row.kind)) throw invalidInput("That generation kind is not valid.", "Use video or image.");
  if (row.seed !== null && !Number.isInteger(row.seed)) throw invalidInput("The seed must be a whole number.", "Clear the seed or pick an integer.");
  assertJson(row.params, "Generation params");
  validateReferenceUses(row.references);
}
