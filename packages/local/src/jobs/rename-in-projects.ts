import type { Repository, Shot } from "@riff/core";

/** A name as whole words, in the letters it is written in: "Baby" the person is not the "baby" of a sentence. */
function swapper(from: string, to: string): (text: string) => string {
  const name = new RegExp(`(?<![\\p{L}\\p{N}_])${from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}_])`, "gu");
  return (text) => text.replace(name, () => to);
}

/** Fields that hold an id or a choice from a list, never words. */
const NOT_WORDS = /(?:^id|Ids?|^kind|^type|^role|^pin|By|^by|Source)$/;

function inWords<T>(value: T, swap: (text: string) => string): T {
  if (typeof value === "string") return swap(value) as T;
  if (Array.isArray(value)) return value.map((row) => inWords(row, swap)) as T;
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([key, row]) => [key, NOT_WORDS.test(key) ? row : inWords(row, swap)])) as T;
}

/** Names Riff gives a place in the cast, not the asset's own. */
const ROLE_NAME = /^(?:The product|Character [A-Z]+)$/;

/**
 * An asset's new name in every project whose cast holds it. The cast keeps the name its words are matched by, so a project left
 * with the old one no longer knew the person by the new name: they went into the prompt as a bare name, with no picture. The
 * project's shots and script change with it, or the words already written would lose them the same way. Finished takes keep
 * the words they were made from. Returns the projects changed.
 */
export async function renameInProjects(opts: { repository: Pick<Repository, "listProjects" | "getProject" | "saveProject" | "listShots" | "updateShot">; ownerId: string; sourceId: string; name: string; now: string }): Promise<string[]> {
  const changed: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await opts.repository.listProjects(opts.ownerId, { limit: 50, ...(cursor ? { cursor } : {}) });
    cursor = page.nextCursor ?? undefined;
    for (const project of page.items) {
      const memory = project.world.memory;
      const old = memory?.cast.filter((item) => item.sourceId === opts.sourceId && item.name !== opts.name && !ROLE_NAME.test(item.name)).map((item) => item.name) ?? [];
      if (!memory || !old.length) continue;
      const swap = [...new Set(old)].map((name) => swapper(name, opts.name)).reduce((all, one) => (text) => one(all(text)), (text: string) => text);
      const cast = memory.cast.map((item) => (item.sourceId === opts.sourceId && old.includes(item.name)
        ? { ...inWords(item, swap), name: opts.name, references: item.references.map((use) => (use.character ? { ...use, character: opts.name } : use)) } : item));
      const world = inWords({ ...project.world, memory: undefined }, swap);
      await opts.repository.saveProject({ ...project, updatedAt: opts.now, world: { ...world, memory: { ...memory, revision: memory.revision + 1, cast } } });
      let at: string | undefined;
      const shots: Shot[] = [];
      do { const rows = await opts.repository.listShots(project.id, { limit: 100, ...(at ? { cursor: at } : {}) }); shots.push(...rows.items); at = rows.nextCursor ?? undefined; } while (at);
      for (const shot of shots) {
        const next = { prompt: swap(shot.prompt), references: inWords(shot.references, swap), ...(shot.spec ? { spec: inWords(shot.spec, swap) } : {}) };
        if (JSON.stringify(next) !== JSON.stringify({ prompt: shot.prompt, references: shot.references, ...(shot.spec ? { spec: shot.spec } : {}) })) await opts.repository.updateShot(shot.id, { ...next, updatedAt: opts.now });
      }
      changed.push(project.id);
    }
  } while (cursor);
  return changed;
}
