import { orderReferenceSlots } from "../provider/face.js";
import { expandAvatar } from "../avatars/prompt.js";
import type { Avatar, Reference, ReferenceKind, ReferenceRole, ReferenceUse } from "../types.js";

export const REFERENCE_ROLE_LABELS: Record<ReferenceRole, string> = {
  identity: "Character",
  style: "Style",
  outfit: "Outfit",
  object: "Product",
  scene: "Scene",
  motion: "Pose",
  colour: "Colour",
};

export const REFERENCE_KIND_LABELS: Record<ReferenceKind, string> = {
  character: "Character",
  location: "Location",
  style: "Style",
  object: "Object",
};

export function defaultRoleForKind(kind: ReferenceKind): ReferenceRole {
  if (kind === "style") return "style";
  if (kind === "location") return "scene";
  if (kind === "object") return "object";
  return "identity";
}

export type Lookup = {
  getReference(id: string): Pick<Reference, "assetIds"> & { name?: string } | null;
  getAvatar(id: string): Pick<Avatar, "locked" | "views"> & { name?: string } | null;
  getAsset(id: string): { url: string } | null;
};

export const VIDEO_REFERENCE_FALLBACK_CAP = 4;

export function referenceCap(max: number | null | undefined, fallback: number): number {
  return typeof max === "number" && Number.isFinite(max) && max >= 0 ? Math.floor(max) : fallback;
}

export type ImageSlot = { url: string; role: ReferenceRole; strength: number; character?: string; characterSource?: string };

/** Cover or front first, sliced to `cap`. URLs are already presigned (or fake stand-ins). */
export function providerImageSlots(uses: ReferenceUse[], lookup: Lookup, cap: number): ImageSlot[] {
  const limit = Number.isFinite(cap) ? Math.max(0, Math.floor(cap)) : 0;
  const slots: ImageSlot[] = [];
  if (limit === 0) return slots;
  for (const use of [...uses].sort((a, b) => (a.role === "identity" ? 0 : a.role === "style" || a.role === "colour" ? 1 : 2) - (b.role === "identity" ? 0 : b.role === "style" || b.role === "colour" ? 1 : 2))) {
    const ids =
      use.source.type === "asset"
        ? [use.source.id]
        : use.source.type === "reference"
          ? (lookup.getReference(use.source.id)?.assetIds ?? [])
          : use.source.type === "avatar"
            ? expandAvatar(lookup.getAvatar(use.source.id) ?? { locked: true, views: [] }, use.strength, limit - slots.length).map(
                (plan) => plan.assetId,
              )
            : [];
    for (const id of ids) {
      const asset = lookup.getAsset(id);
      if (!asset?.url) continue;
      const character = use.character ?? (use.source.type === "avatar" ? lookup.getAvatar(use.source.id)?.name : use.source.type === "reference" ? lookup.getReference(use.source.id)?.name : undefined);
      slots.push({ url: asset.url, role: use.role, strength: use.strength, ...(use.role === "identity" && character ? { character } : {}), ...(use.role === "identity" && (use.characterSource || use.source.type !== "asset") ? { characterSource: use.characterSource ?? `${use.source.type}:${use.source.id}` } : {}) });
      if (slots.length >= limit) return orderReferenceSlots(slots);
    }
  }
  return orderReferenceSlots(slots);
}

export function providerImages(uses: ReferenceUse[], lookup: Lookup, cap: number): string[] {
  return providerImageSlots(uses, lookup, cap).map((row) => row.url);
}

export type ReferenceSnapshot = { identityMap?: import("../persons/map.js").IdentityMap; modelId?: string; references: ReferenceUse[]; legend: string; prompt: string; splitStyle?: boolean };
