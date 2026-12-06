/** Optional realism phrases: lens, light and texture. Appended after the camera move and before the style pack. */
export const LOOK_PRESETS: readonly { id: string; label: string; phrase: string }[] = [
  { id: "natural-film", label: "Natural film", phrase: "35mm lens, available light, natural skin texture, slight film grain" },
  { id: "soft-portrait", label: "Soft portrait", phrase: "85mm lens, soft window light, shallow depth of field, natural skin texture" },
  { id: "street-doc", label: "Street documentary", phrase: "24mm lens, practical light, handheld feel, visible film grain" },
  { id: "clean-digital", label: "Clean digital", phrase: "50mm lens, even daylight, sharp detail, true colour" },
];

const BY_ID = new Map(LOOK_PRESETS.map((row) => [row.id, row]));

export function isLookPresetId(id: string | null | undefined): boolean {
  return Boolean(id && BY_ID.has(id));
}

export function lookPhrase(id: string | null | undefined): string | null {
  return id ? BY_ID.get(id)?.phrase ?? null : null;
}
