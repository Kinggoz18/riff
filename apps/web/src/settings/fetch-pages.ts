import { getJson } from "./api";

/** Walk cursor pages until the list ends. Used by pickers that need the full set. */
export async function fetchAllPages<T>(path: string): Promise<{ ok: true; items: T[] } | { ok: false; message: string; hint: string }> {
  const items: T[] = [];
  let cursor: string | undefined;
  for (;;) {
    const url = new URL(path, "http://local");
    url.searchParams.set("limit", "200");
    if (cursor) url.searchParams.set("cursor", cursor);
    const qs = url.searchParams.toString();
    const got = await getJson<{ items: T[]; nextCursor: string | null }>(`${url.pathname}${qs ? `?${qs}` : ""}`);
    if (!got.ok) return { ok: false, message: got.message, hint: got.hint };
    items.push(...got.data.items);
    if (!got.data.nextCursor) return { ok: true, items };
    cursor = got.data.nextCursor;
  }
}
