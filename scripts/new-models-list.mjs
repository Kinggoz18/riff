// The part of scripts/new-models.mjs that touches neither the network nor the disk: what it says of what the lists hold.
import { MODEL_LISTS, newOnList } from "../packages/core/src/provider/new-models-list.ts";

export { MODEL_LISTS as LISTS };

/**
 * What each list holds that the last look did not. `pages`: the list pages by provider, null for one that could not be read.
 * `seen`: the ids of the last look by provider. `pinned`: the models Riff already lists (`provider:id`), which are never news.
 */
export function look(pages, seen, pinned) {
  const next = { ...seen }, lines = [];
  let failed = false;
  for (const [provider, list] of Object.entries(MODEL_LISTS)) {
    const before = seen[provider];
    const has = new Set(pinned.filter((pick) => pick.startsWith(`${provider}:`)).map((pick) => pick.slice(provider.length + 1)));
    const found = newOnList(provider, pages[provider], new Set(before ?? []), has);
    if (!found) {
      failed = true;
      lines.push(`${list.name}: the list could not be read, so nothing is said of it.`);
      continue;
    }
    // Remembered for good, so a model that leaves the list and comes back is not news twice.
    next[provider] = [...new Set([...(before ?? []), ...found.ids])].sort();
    if (!before) { lines.push(`${list.name}: first look, ${found.ids.length} models remembered.`); continue; }
    lines.push(found.fresh.length ? `${list.name}: ${found.fresh.length} new` : `${list.name}: nothing new.`, ...found.fresh.map(({ model, endpoints }) => `  ${model}${endpoints.some((id) => id !== model) ? ` (${endpoints.filter((id) => id !== model).map((id) => id.slice(model.length + 1)).join(", ")})` : ""}`));
  }
  return { seen: next, lines, failed };
}
