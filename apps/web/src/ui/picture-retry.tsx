"use client";

import { useEffect } from "react";

/** The waits before a picture is asked for again (ms). */
const WAITS_MS = [1_500, 4_000, 10_000, 20_000];

/**
 * Asks again for a picture of the person's own (`/api/media/`) that did not arrive. The browser never does: one dropped
 * connection to the storage left a broken picture on a finished take until the page was reloaded. The server is asked first
 * whether it has the file, so one that is gone says so at once. While it waits the picture is hidden, not broken, and what
 * shows it (its own `onError`) hears of the failure only when there is nothing more to try.
 */
export function PictureRetry() {
  useEffect(() => {
    const tries = new WeakMap<HTMLImageElement, { src: string; count: number }>();
    const passing = new WeakSet<Event>();
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const media = (img: HTMLImageElement) => {
      const url = new URL(img.currentSrc || img.src, location.href);
      return url.origin === location.origin && url.pathname.startsWith("/api/media/") ? url : null;
    };
    const again = async (img: HTMLImageElement, url: URL) => {
      url.searchParams.delete("again");
      const src = url.href, before = tries.get(img), count = before?.src === src ? before.count : 0, shown = img.src;
      const giveUp = () => { delete img.dataset.waiting; const event = new Event("error"); passing.add(event); img.dispatchEvent(event); };
      if (count >= WAITS_MS.length) { giveUp(); return; }
      tries.set(img, { src, count: count + 1 });
      img.dataset.waiting = "";
      // A move to the storage's own link is not followed: it already says the file is there. No answer at all is worth another try.
      const there = await fetch(src, { method: "HEAD", redirect: "manual", cache: "no-store" }).then((res) => res.ok || res.type === "opaqueredirect" || res.status >= 500, () => true);
      if (!img.isConnected || img.src !== shown) { delete img.dataset.waiting; return; }
      if (!there) { giveUp(); return; }
      const timer = setTimeout(() => {
        timers.delete(timer);
        if (!img.isConnected || img.src !== shown) { delete img.dataset.waiting; return; }
        url.searchParams.set("again", String(count + 1));
        img.src = url.href;
      }, WAITS_MS[count]);
      timers.add(timer);
    };
    const failed = (event: Event) => {
      const img = event.target;
      if (passing.has(event) || !(img instanceof HTMLImageElement)) return;
      const url = media(img);
      if (!url) return;
      event.stopImmediatePropagation();
      void again(img, url);
    };
    const loaded = (event: Event) => { if (event.target instanceof HTMLImageElement) { delete event.target.dataset.waiting; tries.delete(event.target); } };
    document.addEventListener("error", failed, true);
    document.addEventListener("load", loaded, true);
    // One that failed before this was listening.
    for (const img of document.images) { const url = img.complete && !img.naturalWidth && img.getAttribute("src") ? media(img) : null; if (url) void again(img, url); }
    return () => { document.removeEventListener("error", failed, true); document.removeEventListener("load", loaded, true); timers.forEach(clearTimeout); };
  }, []);
  return null;
}
