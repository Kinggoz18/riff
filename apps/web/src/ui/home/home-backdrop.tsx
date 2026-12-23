"use client";

import type { HomeBackdropId } from "@riff/core";
import { useEffect, useRef } from "react";
import { loadBackdrop } from "./backdrop/scenes";

/** How long after the last keystroke in the composer the background moves again. */
const TYPING_MS = 1500;

/**
 * Home's moving background, one of `HOME_BACKDROPS`. Each answers the pointer in its own way, and a finger, more gently, while it
 * touches. The page draws its CSS gradient first; once the page has loaded and gone idle, the code of the one shown downloads and the
 * canvas fades in over the gradient, so first paint, LCP and typing are not touched. It is fitted to the words it sits behind, and
 * again whenever they or the screen change. It pauses while a dialog is open over Home and while the person types in the composer, and
 * settles to a still frame when the page has had no input for a while (`IDLE_MS` in the runner). Without WebGL it is a still CSS
 * picture of the same thing (`.home-backdrop[data-still]`).
 */
export function HomeBackdrop({ scene }: { scene: HomeBackdropId }) {
  const box = useRef<HTMLDivElement>(null);
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current, frame = box.current;
    if (!canvas || !frame) return;
    let live = true, idle = 0, timer = 0, typing = 0;
    let running: import("./backdrop/runner").Running | null = null;
    const cleanups: Array<() => void> = [];
    const fallback = () => { running?.stop(); running = null; frame.dataset.still = ""; };
    const begin = () => {
      void Promise.all([loadBackdrop(scene), import("./backdrop/runner")]).then(([backdrop, { run }]) => {
        if (!live) return;
        running = run(canvas, backdrop, document.querySelector(".home-start > section"));
        if (!running) { fallback(); return; }
        const current = running;
        frame.dataset.ready = "";
        canvas.addEventListener("webglcontextlost", fallback, { once: true });
        // A dialog over Home (the kit's dialogs are native <dialog> elements) hides the background, so it rests while one is open.
        const dialogs = () => current.hold("dialog", Boolean(document.querySelector("dialog[open]")));
        // Dialogs are portaled straight into <body>, so its own children and `open` attributes are all that need watching.
        const added = new MutationObserver(dialogs);
        added.observe(document.body, { childList: true });
        const opened = new MutationObserver(dialogs);
        opened.observe(document.body, { subtree: true, attributeFilter: ["open"] });
        const watch = { disconnect: () => { added.disconnect(); opened.disconnect(); } };
        dialogs();
        // Typing in the composer: it rests until the person stops for a moment.
        const typed = (event: Event) => {
          if (!(event.target as Element | null)?.closest?.(".home-composer")) return;
          current.hold("typing", true);
          window.clearTimeout(typing);
          typing = window.setTimeout(() => current.hold("typing", false), TYPING_MS);
        };
        document.addEventListener("input", typed, true);
        cleanups.push(() => { watch.disconnect(); document.removeEventListener("input", typed, true); canvas.removeEventListener("webglcontextlost", fallback); });
      }).catch(() => {});
    };
    const later = () => {
      if (typeof window.requestIdleCallback === "function") idle = window.requestIdleCallback(begin, { timeout: 3000 });
      else timer = window.setTimeout(begin, 1200);
    };
    if (document.readyState === "complete") later(); else window.addEventListener("load", later, { once: true });
    return () => {
      live = false;
      window.removeEventListener("load", later);
      if (idle && typeof window.cancelIdleCallback === "function") window.cancelIdleCallback(idle);
      window.clearTimeout(timer);
      window.clearTimeout(typing);
      for (const cleanup of cleanups) cleanup();
      running?.stop();
    };
  }, [scene]);
  return <div ref={box} className="home-backdrop" data-scene={scene} aria-hidden="true"><canvas ref={ref} /></div>;
}
