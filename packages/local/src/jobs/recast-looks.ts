import type { ReferenceUse, Repository } from "@riff/core";

/** Each cast member's saved look words, in cast order: Riff adds them after the direction, and they count as Riff's words. */
export async function recastCastLooks(repository: Repository, references: readonly ReferenceUse[]): Promise<string[]> {
  const looks: string[] = [];
  for (const use of references) {
    if (use.source.type === "avatar") {
      const av = await repository.getAvatar(use.source.id);
      if (av?.look.trim()) looks.push(av.look.trim());
    } else if (use.source.type === "reference") {
      const row = await repository.getReference(use.source.id);
      const text = (row?.notes || row?.name || "").trim();
      if (text) looks.push(text);
    }
  }
  return looks;
}
