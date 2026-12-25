// The part of scripts/new-models.mjs that touches neither the network nor the disk.

/** Each provider's public list, and how the ids of its models are read from the page. */
export const LISTS = {
  fal: { name: "Fal", url: "https://fal.ai/sitemap.xml", ids: (page) => found(page, /<loc>https:\/\/fal\.ai\/models\/([^<\s]+)<\/loc>/g).filter((id) => !/\/(?:mcp|api|playground|examples)$/.test(id)) },
  replicate: { name: "Replicate", url: "https://replicate.com/collections/official", ids: (page) => found(page, /href="\/([a-z0-9_.-]+\/[a-z0-9_.-]+)"/gi).filter((id) => !/^(?:collections|docs|blog|account|explore|about|terms|privacy)\//.test(id)) },
};

/** Work Riff does not do: 3D models, and training a model. */
const NOT_FOR_RIFF = /(?:^|\/|-)(?:3d|lora|loras|trainer|training|train)(?:$|\/|-)/i;
const TASK = /\/(?:(?:text|image|reference|video|audio|draft|speech)-to-[a-z0-9-]+|edit|edit-[a-z]+|extend-[a-z]+)$/;

function found(page, pattern) {
  return [...new Set([...page.matchAll(pattern)].map((hit) => hit[1]))].sort();
}

/** One line for each model, with the endpoints a provider splits it into beside it. */
function byModel(ids) {
  const models = new Map();
  for (const id of ids) {
    const task = TASK.exec(id)?.[0].slice(1), model = id.replace(TASK, "");
    models.set(model, [...(models.get(model) ?? []), ...(task ? [task] : [])]);
  }
  return [...models].map(([model, tasks]) => (tasks.length ? `${model} (${tasks.join(", ")})` : model));
}

/**
 * What each list holds that the last look did not. `pages`: the list pages by provider, null for one that could not be read.
 * `seen`: the ids of the last look by provider. `pinned`: the models Riff already lists (`provider:id`), which are never news.
 */
export function look(pages, seen, pinned) {
  const next = { ...seen }, lines = [];
  let failed = false;
  for (const [provider, list] of Object.entries(LISTS)) {
    const ids = pages[provider] ? list.ids(pages[provider]) : [], before = seen[provider];
    // A page that lost half its models is a page that changed, not a shop that closed.
    if (!ids.length || (before && ids.length < before.length / 2)) {
      failed = true;
      lines.push(`${list.name}: the list could not be read, so nothing is said of it.`);
      continue;
    }
    // Remembered for good, so a model that leaves the list and comes back is not news twice.
    next[provider] = [...new Set([...(before ?? []), ...ids])].sort();
    if (!before) { lines.push(`${list.name}: first look, ${ids.length} models remembered.`); continue; }
    const old = new Set(before), fresh = byModel(ids.filter((id) => !old.has(id) && !NOT_FOR_RIFF.test(id) && !pinned.includes(`${provider}:${id}`)));
    lines.push(fresh.length ? `${list.name}: ${fresh.length} new` : `${list.name}: nothing new.`, ...fresh.map((line) => `  ${line}`));
  }
  return { seen: next, lines, failed };
}
