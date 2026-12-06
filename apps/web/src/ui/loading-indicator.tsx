"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { useUsageTotal } from "@/ui/usage/usage-events";
import { LOADING, loadingActive, subscribeLoading } from "@/ui/loading";

/**
 * Thin hot progress bar for route changes and in-flight paid work.
 * Off when `LOADING.animated` is false in `ui/loading.ts`.
 */
export function LoadingIndicator() {
  const pathname = usePathname();
  const search = useSearchParams();
  const [bus, setBus] = useState(false);
  const running = useUsageTotal()?.running === true;
  const [routePulse, setRoutePulse] = useState(false);
  const first = useRef(true);
  const pulseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  function pulse() {
    setRoutePulse(true);
    if (pulseTimer.current) clearTimeout(pulseTimer.current);
    pulseTimer.current = setTimeout(() => {
      setRoutePulse(false);
      pulseTimer.current = null;
    }, 450);
  }

  useEffect(() => subscribeLoading(() => setBus(loadingActive())), []);

  useEffect(() => {
    if (!LOADING.animated) return;
    if (first.current) {
      first.current = false;
      return;
    }
    pulse();
    return () => {
      if (pulseTimer.current) clearTimeout(pulseTimer.current);
    };
  }, [pathname, search]);

  useEffect(() => {
    if (!LOADING.animated) return;
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank" || a.hasAttribute("download")) return;
      const href = a.getAttribute("href");
      if (!href || !href.startsWith("/") || href.startsWith("//")) return;
      const url = new URL(href, window.location.href);
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      pulse();
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  if (!LOADING.animated) return null;
  const on = bus || running || routePulse;
  if (!on) return null;

  return (
    <section aria-label="Work progress"><div className="loading-bar" role="progressbar" aria-label="Loading" aria-busy="true">
      <div className="loading-bar-fill" />
    </div></section>
  );
}
