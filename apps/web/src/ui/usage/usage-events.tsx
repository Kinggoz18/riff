"use client";

import { ACCOUNT_ROUTES } from "@riff/core";
import { usePathname } from "next/navigation";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

export type UsageTotal = { microUsd: number; estimated: boolean; running: boolean; count?: number };
const UsageContext = createContext<UsageTotal | null>(null);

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
  // The sign-in page and a public page seen by a visitor are shown before anyone is signed in, so they have no usage to follow.
  const pathname = usePathname() ?? "";
  const accountPage = ACCOUNT_ROUTES.some((route) => pathname === route || pathname.startsWith(`${route}/`));
  useEffect(() => {
    if (accountPage || !signedIn) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let reading = false;
    let revision = 0;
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
      if (!stopped && next) { revision++; accept(next); }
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
  return <UsageContext.Provider value={total}>{children}</UsageContext.Provider>;
}

export function useUsageTotal(): UsageTotal | null {
  return useContext(UsageContext);
}
