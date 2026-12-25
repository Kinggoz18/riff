import type { ActiveProvider } from "../deployment.js";

/**
 * What Fal and Replicate have added since the last look, read from each provider's own public list. It touches neither the network
 * nor the disk, and imports nothing that runs: `scripts/new-models.mjs` loads this file as it is, without a build.
 */

/** Each provider's public list, and how the ids of its models are read from the page. */
export const MODEL_LISTS: Record<ActiveProvider, { name: string; url: string; ids: (page: string) => string[] }> = {
  fal: { name: "Fal", url: "https://fal.ai/sitemap.xml", ids: (page) => found(page, /<loc>https:\/\/fal\.ai\/models\/([A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+)<\/loc>/g).filter((id) => !/\/(?:mcp|api|playground|examples)$/.test(id)) },
  replicate: { name: "Replicate", url: "https://replicate.com/collections/official", ids: (page) => found(page, /href="\/([a-z0-9_.-]+\/[a-z0-9_.-]+)"/gi).filter((id) => !/^(?:collections|docs|blog|account|explore|about|terms|privacy)\//.test(id)) },
};

/** Work Riff does not do: 3D models, and training a model. */
const NOT_FOR_RIFF = /(?:^|\/|-)(?:3d|lora|loras|trainer|training|train)(?:$|\/|-)/i;
const TASK = /\/(?:(?:text|image|reference|video|audio|draft|speech)-to-[a-z0-9-]+|edit|edit-[a-z]+|extend-[a-z]+)$/;

function found(page: string, pattern: RegExp): string[] {
  return [...new Set([...page.matchAll(pattern)].map((hit) => hit[1] ?? ""))].sort();
}

/** One model, with the endpoints its provider splits it into. */
export type NewListedModel = { model: string; endpoints: string[] };

/** The ids of a list as models: `…/text-to-video` and `…/image-to-video` are one. */
export function groupedModels(ids: readonly string[]): NewListedModel[] {
  const models = new Map<string, string[]>();
  for (const id of ids) { const model = id.replace(TASK, ""); models.set(model, [...(models.get(model) ?? []), id]); }
  return [...models].map(([model, endpoints]) => ({ model, endpoints }));
}

/**
 * What one provider's list holds that `known` does not. Null when the page could not be read, or came back with less than half of
 * what is known: that is a page that changed, not a shop that closed. `pinned`: the ids Riff already lists, which are never news.
 */
export function newOnList(provider: ActiveProvider, page: string | null, known: ReadonlySet<string>, pinned: ReadonlySet<string>): { ids: string[]; fresh: NewListedModel[] } | null {
  const ids = page ? MODEL_LISTS[provider].ids(page) : [];
  if (!ids.length || ids.length < known.size / 2) return null;
  return { ids, fresh: known.size ? groupedModels(ids.filter((id) => !known.has(id) && !NOT_FOR_RIFF.test(id) && !pinned.has(id))) : [] };
}
