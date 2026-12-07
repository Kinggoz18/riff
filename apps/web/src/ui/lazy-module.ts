"use client";

import { useEffect, useState } from "react";

/**
 * A part of a screen that most visits never open, kept out of the page's first download. `use(wanted)` starts the download the
 * first time the part is wanted and returns the module once it is here; until then it returns null, so the screen shows what it
 * shows today without the part. Once loaded, every later screen gets it at once, with no Suspense fallback in between.
 */
export function lazyModule<T>(load: () => Promise<T>) {
  let loaded: T | null = null;
  let loading: Promise<T> | null = null;
  const get = (): Promise<T> => (loading ??= load().then(
    (module) => (loaded = module),
    (err: unknown) => {
      // A failed download (a dropped connection) is tried again the next time the part is wanted.
      loading = null;
      throw err;
    },
  ));
  function use(wanted: boolean): T | null {
    const [module, setModule] = useState<T | null>(loaded);
    useEffect(() => {
      if (!wanted || module) return;
      let live = true;
      get().then((got) => { if (live) setModule(got); }, () => {});
      return () => { live = false; };
    }, [wanted, module]);
    return module ?? (wanted ? loaded : null);
  }
  return { load: get, use };
}

/**
 * Starts a part's download once the page has loaded and gone quiet, so the first click on it does not wait for the network.
 * The page's own first download stays without it.
 */
export function useIdlePreload(part: { load: () => Promise<unknown> }, delayMs = 2000) {
  useEffect(() => {
    let idle: number | null = null;
    const timer = setTimeout(() => {
      const run = () => { part.load().catch(() => {}); };
      if (typeof window.requestIdleCallback === "function") idle = window.requestIdleCallback(run, { timeout: 4000 });
      else run();
    }, delayMs);
    return () => {
      clearTimeout(timer);
      if (idle !== null && typeof window.cancelIdleCallback === "function") window.cancelIdleCallback(idle);
    };
  }, [part, delayMs]);
}
