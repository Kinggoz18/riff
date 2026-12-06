import type { CastItem } from "@riff/core";

/** People Riff can picture: those without a photo get a cast picture before their shots are pictured. A product is always the person's own photo. */
export function needsPicture(item: CastItem): boolean {
  return (item.kind === "person" || item.kind === "creature") && !item.references.length && !item.missing;
}
