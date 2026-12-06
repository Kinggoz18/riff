import { invalidInput, type PageRequest } from "@riff/core";

/** Parse `limit` and `cursor` from a request URL. Defaults stay in core (50 / max 200). */
export function pageFromUrl(url: URL): PageRequest | undefined {
  const limitRaw = url.searchParams.get("limit");
  const cursor = url.searchParams.get("cursor") ?? undefined;
  if (limitRaw === null && cursor === undefined) return undefined;
  let limit: number | undefined;
  if (limitRaw !== null) {
    const n = Number(limitRaw);
    if (!Number.isInteger(n)) throw invalidInput("Page size must be a whole number of at least 1.", "Use a limit between 1 and 200.");
    limit = n;
  }
  return { limit, cursor };
}
