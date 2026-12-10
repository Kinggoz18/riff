"use client";

import { ACCOUNT_ROUTES } from "@riff/core";
import { usePathname } from "next/navigation";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";

export type UsageTotal = { microUsd: number; estimated: boolean; running: boolean; count?: number };
const UsageContext = createContext<UsageTotal | null>(null);
/** How many changes to the ledger the usage stream has reported since the app opened (`useLedgerChange`). */
const LedgerContext = createContext(0);

function readEvent(raw: string): UsageTotal | null {
  try {
    const next = JSON.parse(raw) as UsageTotal;
    return typeof next?.microUsd === "number" && typeof next.estimated === "boolean" && typeof next.running === "boolean" ? next : null;
  } catch {
    return null;
  }
}

/** The root layout keeps one connection across page and shell remounts. */
export function UsageEventsProvider({ children, signedIn = true }: { children: ReactNode; signedIn?: boolean }) {
  const [total, setTotal] = useState<UsageTotal | null>(null);
  const [ledger, setLedger] = useState(0);
  // The sign-in page and a public page seen by a visitor are shown before anyone is signed in, so they have no usage to follow.
  const pathname = usePathname() ?? "";
  const accountPage = ACCOUNT_ROUTES.some((route) => pathname === route || pathname.startsWith(`${route}/`));
  useEffect(() => {
    if (accountPage || !signedIn) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let reading = false;
    let revision = 0;
    let opened = false;
    let running = false;
    const abort = new AbortController();
    const events = new EventSource("/api/usage/events");
    const accept = (next: UsageTotal) => {
      running = next.running;
      setTotal(previous => previous?.microUsd === next.microUsd && previous.estimated === next.estimated && previous.running === next.running && previous.count === next.count ? previous : next);
      clearTimeout(timer);
      if (next.running) timer = setTimeout(() => { void refresh(); }, 1000);
    };
    const refresh = async () => {
      if (stopped || reading) return;
      reading = true;
      const startedAt = revision;
      try {
        const response = await fetch("/api/usage/total", { cache: "no-store", signal: abort.signal });
        const next = response.ok ? readEvent(await response.text()) : null;
        if (!stopped && startedAt === revision && next) accept(next);
      } catch {
        // The event stream reconnects; active work also keeps its bounded poll.
      } finally {
        reading = false;
        if (!stopped && running) {
          clearTimeout(timer);
          timer = setTimeout(() => { void refresh(); }, 1000);
        }
      }
    };
    events.onmessage = (event) => {
      const next = readEvent(event.data);
      if (stopped || !next) return;
      revision++; accept(next);
      // The stream's first message is the total as it opened; each later one follows a change to the ledger (a cost recorded
      // or settled). A reconnect's first message counts too: something may have changed while it was away.
      if (opened) setLedger(value => value + 1);
      opened = true;
    };
    events.onerror = () => { void refresh(); };
    // The server could not read the ledger: keep the last number and retry shortly.
    events.addEventListener("usage-error", () => {
      if (stopped) return;
      clearTimeout(timer);
      timer = setTimeout(() => { void refresh(); }, 5000);
    });
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      clearTimeout(timer);
      abort.abort();
      events.close();
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [accountPage, signedIn]);
  return <UsageContext.Provider value={total}><LedgerContext.Provider value={ledger}>{children}</LedgerContext.Provider></UsageContext.Provider>;
}

export function useUsageTotal(): UsageTotal | null {
  return useContext(UsageContext);
}

/**
 * Runs `onChange` after each change to the ledger that the usage stream reports while the screen is open: a cost recorded,
 * or one that settles from its estimate to the actual amount. A screen that shows its own "spent so far" reads it again
 * then, as the header does, instead of waiting for its own jobs to change. Changes that arrive while a read runs wait for
 * it and are read once more after it, so a burst of costs never stacks reads.
 */
export function useLedgerChange(onChange: () => unknown): void {
  const ledger = useContext(LedgerContext);
  const seen = useRef(ledger);
  const latest = useRef(onChange);
  const reading = useRef({ running: false, again: false, alive: true });
  useEffect(() => { latest.current = onChange; });
  useEffect(() => {
    const state = reading.current;
    state.alive = true;
    return () => { state.alive = false; };
  }, []);
  useEffect(() => {
    if (ledger === seen.current) return;
    seen.current = ledger;
    const state = reading.current;
    if (state.running) { state.again = true; return; }
    state.running = true;
    void (async () => {
      do {
        state.again = false;
        try { await latest.current(); } catch { /* The screen's own read shows its errors; the next change reads again. */ }
      } while (state.again && state.alive);
      state.running = false;
    })();
  }, [ledger]);
}
