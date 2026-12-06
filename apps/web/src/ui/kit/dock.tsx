import type { ReactNode } from "react";

export const TIMELINE_HEIGHT = { min: 160, initial: 240, max: 480 } as const;

/** `wrap`: what the dock holds goes onto a second row when the canvas is too narrow for one, so nothing is cut off behind a pane. */
export function Dock({ variant, children, className = "", height, wrap = false }: { variant: "composer" | "render" | "takes" | "timeline"; children: ReactNode; className?: string; height?: number; wrap?: boolean }) {
  const style = variant === "timeline" && height !== undefined ? { height } : wrap ? { height: "auto", minHeight: 64, flexWrap: "wrap" as const, rowGap: 4, paddingBlock: 8 } : undefined;
  return <div className={`kit-dock kit-dock-${variant} ${className}`} data-pane="dock" data-dock-wrap={wrap ? "" : undefined} style={style}>{children}</div>;
}
