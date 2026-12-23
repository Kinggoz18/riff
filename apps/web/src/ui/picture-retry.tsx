"use client";

import { useEffect } from "react";

/** The waits before a picture is asked for again (ms). */
const WAITS_MS = [1_500, 4_000, 10_000, 20_000];

/** What a picture that is not here shows in its place: a small picture icon, in the page itself so it needs no connection. */
const NOT_HERE = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180" fill="none" stroke="#8a8a98" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><rect x="136" y="70" width="48" height="40" rx="6"/><circle cx="149" cy="83" r="4"/><path d="m137 104 13-12 9 8 9-10 16 15"/></svg>')}`;

/**
 * Stands in for a picture of the person's own (`/api/media/`) that did not arrive, and asks for it again. The browser never
 * does: one dropped connection to the storage left a broken picture on a finished take until the page was reloaded. The server
 * is asked once whether it has the file, and one that is gone is not asked for again. What shows the picture hears of the
 * failure (its own `onError`) only when there is nothing more to try.
 */
export function PictureRetry() {
  useEffect(() => {
    const passing = new WeakSet<Event>();
    const timers = new Set<ReturnType<typeof setTimeout>>();
    let live = true;
    const wait = (ms: number) => new Promise<void>((done) => { const timer = setTimeout(() => { timers.delete(timer); done(); }, ms); timers.add(timer); });
    const media = (img: HTMLImageElement) => {
      const url = new URL(img.currentSrc || img.src, location.href);
      return url.origin === location.origin && url.pathname.startsWith("/api/media/") ? url : null;
    };
    const arrives = (src: string) => new Promise<boolean>((done) => { const probe = new Image(); probe.onload = () => done(true); probe.onerror = () => done(false); probe.src = src; });
    const again = async (img: HTMLImageElement, url: URL) => {
      img.src = NOT_HERE;
      img.dataset.notHere = "";
      // Something else may be shown in the same place by now: then this one is no longer wanted.
      const wanted = () => live && img.isConnected && img.src === NOT_HERE;
      // A move to the storage's own link is not followed: it already says the file is there. No answer at all is worth another try.
      let there = await fetch(url, { method: "HEAD", redirect: "manual", cache: "no-store" }).then((res) => res.ok || res.type === "opaqueredirect" || res.status >= 500, () => true);
      for (let i = 0; there && i < WAITS_MS.length; i++) {
        await wait(WAITS_MS[i]!);
        if (!wanted()) { there = false; break; }
        url.searchParams.set("again", String(i + 1));
        if (!await arrives(url.href)) continue;
        if (wanted()) { delete img.dataset.notHere; img.src = url.href; }
        return;
      }
      if (!wanted()) { delete img.dataset.notHere; return; }
      const event = new Event("error");
      passing.add(event);
      img.dispatchEvent(event);
    };
    const failed = (event: Event) => {
      const img = event.target;
      if (passing.has(event) || !(img instanceof HTMLImageElement)) return;
      const url = media(img);
      if (!url) return;
      event.stopImmediatePropagation();
      void again(img, url);
    };
    document.addEventListener("error", failed, true);
    // One that failed before this was listening.
    for (const img of document.images) { const url = img.complete && !img.naturalWidth && img.getAttribute("src") ? media(img) : null; if (url) void again(img, url); }
    return () => { live = false; document.removeEventListener("error", failed, true); timers.forEach(clearTimeout); };
  }, []);
  return null;
}
