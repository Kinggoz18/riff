export const ASSET_FILTERS = [
  ["all", "All"], ["video", "Video"], ["stills", "Stills"],
  ["audio", "Audio"], ["references", "References"], ["cast", "Cast"], ["trash", "Trash"],
] as const;

export type AssetFilter = typeof ASSET_FILTERS[number][0];
export type AssetQuery = { filter?: string; id?: string; q?: string; new?: string; step?: string; kind?: string; project?: string; show?: string };

export function assetFilter(raw: unknown): AssetFilter {
  return ASSET_FILTERS.find(([id]) => id === raw)?.[0] ?? "all";
}

export function assetsHref(filter: AssetFilter, params: Omit<AssetQuery, "filter" | "kind"> = {}) {
  const query = new URLSearchParams({ filter });
  for (const [key, value] of Object.entries(params)) if (typeof value === "string" && value) query.set(key, value);
  return `/library?${query}`;
}
