"use client";

import { useCallback, useRef, useState } from "react";

/**
 * One action at a time on a screen, said while it runs: `busy` names the running action (a key you choose), so its button can
 * read "Saving…" and every other button can wait. `run` ignores a second press while one is running.
 */
export function useBusy<K extends string = string>() {
  const [busy, setBusy] = useState<K | null>(null);
  const running = useRef(false);
  const run = useCallback(async <T,>(key: K, action: () => Promise<T>): Promise<T | undefined> => {
    if (running.current) return undefined;
    running.current = true; setBusy(key);
    try { return await action(); } finally { running.current = false; setBusy(null); }
  }, []);
  return { busy, run };
}
