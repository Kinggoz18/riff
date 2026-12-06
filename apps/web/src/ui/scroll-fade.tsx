"use client";

import { useCallback, useEffect, useRef, useState, type HTMLAttributes, type ReactNode } from "react";

/**
 * Region that fills its parent and scrolls inside itself. A soft fade at the bottom (and top) edge shows
 * only while more content lies in that direction. The shell page is never made taller by it.
 */
export function ScrollFade({ children, className, tone = "bg", ...rest }: { children: ReactNode; className?: string; tone?: "bg" | "surface" } & HTMLAttributes<HTMLDivElement>) {
  const ref = useRef<HTMLDivElement>(null);
  const [edge, setEdge] = useState({ above: false, below: false });
  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const above = el.scrollTop > 2;
    const below = el.scrollHeight - el.clientHeight - el.scrollTop > 2;
    setEdge(current => (current.above === above && current.below === below ? current : { above, below }));
  }, []);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(el);
    for (const child of Array.from(el.children)) observer?.observe(child);
    const mutations = typeof MutationObserver === "undefined" ? null : new MutationObserver(measure);
    mutations?.observe(el, { childList: true, subtree: true });
    return () => { observer?.disconnect(); mutations?.disconnect(); };
  }, [measure]);
  return (
    <div className={["scroll-fade", className].filter(Boolean).join(" ")} data-tone={tone}>
      <div ref={ref} className="scroll-fade-body" onScroll={measure} {...rest}>{children}</div>
      <span className="scroll-fade-edge scroll-fade-top" data-on={edge.above} aria-hidden="true" />
      <span className="scroll-fade-edge scroll-fade-bottom" data-on={edge.below} aria-hidden="true" />
    </div>
  );
}
