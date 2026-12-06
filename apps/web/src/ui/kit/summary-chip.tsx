"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { ChevronIcon } from "../nav-icons";

export function SummaryChip({ summary, label, children, onOpen, align = "start" }: { summary: string; label: string; children?: ReactNode; onOpen?: () => void; /** "end" opens the panel toward the left, for a chip at the right edge. */ align?: "start" | "end" }) {
  const id = useId();
  const details = useRef<HTMLDetailsElement>(null);
  // The inline popover closes on a click outside it, like the menus.
  useEffect(() => {
    if (onOpen) return;
    const onDown = (event: MouseEvent) => { const node = details.current; if (node?.open && !node.contains(event.target as Node)) node.open = false; };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [onOpen]);
  // The header clips what hangs below it, so a chip there places its open panel against the window, under the chip.
  const place = () => {
    const node = details.current;
    const panel = node?.querySelector<HTMLElement>(".kit-chip-popover");
    if (!node || !panel) return;
    if (!node.open || !node.closest(".kit-canvas-header") || getComputedStyle(panel).position === "fixed") { panel.style.cssText = ""; return; }
    const box = node.getBoundingClientRect();
    panel.style.cssText = `position:fixed;bottom:auto;top:${Math.round(box.bottom + 8)}px;${align === "end" ? `left:auto;right:${Math.max(8, Math.round(window.innerWidth - box.right))}px` : `left:${Math.max(8, Math.round(box.left))}px`}`;
  };
  // The name starts with what the chip is for and contains what it shows, so voice control can reach it by either.
  if (onOpen) return <button type="button" className="kit-plan-chip" aria-label={`${label}, ${summary}`} aria-haspopup="dialog" onClick={onOpen}>{summary}<ChevronIcon /></button>;
  return <details ref={details} onToggle={place} className={align === "end" ? "kit-summary-chip kit-summary-chip-end" : "kit-summary-chip"} onKeyDown={event => { if (event.key === "Escape") { event.currentTarget.open = false; event.stopPropagation(); } }}><summary aria-controls={id} aria-label={`${label}, ${summary}`}>{summary}<ChevronIcon /></summary><div className="kit-chip-popover" id={id}>{children}</div></details>;
}
