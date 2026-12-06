"use client";

import { useEffect, useState } from "react";
import { LATEST_LIBRARY, layoutPackData, setLayoutPackData, type LayoutPackData } from "@riff/core";

let pending: Promise<boolean> | null = null;

/** Fetches the layout library's pack data once per page from the app's public folder. False when there is none or it failed. */
export function loadLayoutPacksInBrowser(): Promise<boolean> {
  if (!LATEST_LIBRARY.data) return Promise.resolve(false);
  if (layoutPackData()) return Promise.resolve(true);
  pending ??= fetch(`/layout/${LATEST_LIBRARY.data}`)
    .then((r) => {
      if (!r.ok || !r.body) return Promise.reject(new Error(String(r.status)));
      // The file is gzipped on disk and served as is; the browser unzips it here.
      const body = LATEST_LIBRARY.data!.endsWith(".gz") ? r.body.pipeThrough(new DecompressionStream("gzip")) : r.body;
      return new Response(body).json() as Promise<LayoutPackData>;
    })
    .then((data) => { setLayoutPackData(data, LATEST_LIBRARY.version); return true; })
    .catch(() => { pending = null; return false; });
  return pending;
}

/** "loading" until the pack meshes and clips are in, then "ready" ("missing" draws the built-in shapes instead). */
export function useLayoutPacks(): "loading" | "ready" | "missing" {
  const [state, setState] = useState<"loading" | "ready" | "missing">(() => (!LATEST_LIBRARY.data ? "missing" : layoutPackData() ? "ready" : "loading"));
  useEffect(() => {
    if (state !== "loading") return;
    let live = true;
    void loadLayoutPacksInBrowser().then((ok) => { if (live) setState(ok ? "ready" : "missing"); });
    return () => { live = false; };
  }, [state]);
  return state;
}
