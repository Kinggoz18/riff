import { useEffect, useRef } from "react";

/** How long a section is given to open around the settings before they are left where they are. */
const OPENS_WITHIN_MS = 1200;

/**
 * Scrolls a group of settings into view each time something is picked on the picture or the timeline (`at` changes). The
 * inspector and the section round the group may still be opening then, a phone's above all, so it waits until the group is laid out.
 */
export function useBroughtIntoView(group: () => HTMLElement | null | undefined, at: number | null | undefined) {
  const find = useRef(group);
  find.current = group;
  useEffect(() => {
    if (!at) return;
    const since = performance.now();
    let frame = 0;
    const look = () => {
      const node = find.current();
      if (node?.getClientRects().length) node.scrollIntoView({ block: "center", behavior: "smooth" });
      else if (performance.now() - since < OPENS_WITHIN_MS) frame = requestAnimationFrame(look);
    };
    frame = requestAnimationFrame(look);
    return () => cancelAnimationFrame(frame);
  }, [at]);
}
